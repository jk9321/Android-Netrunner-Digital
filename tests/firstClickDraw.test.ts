import { afterEach, describe, expect, it } from 'vitest';
import type { GameAction, GameState } from '../src/core';
import { createAgent } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { newDiagnostics } from '../src/ai/diagnostics';
import { agentDecision, withPricing } from '../src/ai/pricing';
import { PLANNER, planTurn } from '../src/ai/turnPlanner';
import type { ScoredAction } from '../src/ai/agent';
import { newGame, startRunnerTurn } from './helpers';

/**
 * Ritual: "Draw 1 card for each [click] you have remaining." On the turn's first click (rule 5.7.1a: the Runner gains its
 * allotted clicks) it gets the one place behind the plays the look-ahead plays out (runner/extraPlace.ts), ahead of an
 * install ranked above it. On later clicks the install has the place, and a Runner turn imagined inside a Corp decision has none.
 */
const RITUAL = '35026';
afterEach(() => {
  CARDS[RITUAL].drawsPerClick = true;
});

/** The Runner's turn with Ritual and `clicks` clicks left, the other cards in the grip a Docklands Pass and money events (Sure Gamble). */
function board(clicks = 4): { s: GameState; id: string } {
  const s = newGame();
  startRunnerTurn(s);
  s.runner.clicks = clicks;
  for (const c of s.runner.grip) c.cardCode = '30030';
  s.runner.grip[0].cardCode = RITUAL;
  s.runner.grip[1].cardCode = '30013';
  return { s, id: s.runner.grip[0].instanceId };
}

/** The plays played out on `s`, their values, the decision's work and whether the cap stopped it, with Ritual ranked last. */
function playedOut(s: GameState, id: string, root: 'corp' | 'runner' = 'runner') {
  const agent = createAgent('runner', 'normal') as unknown as { rankMainActions(s: GameState): ScoredAction[]; rollout(): Parameters<typeof planTurn>[3] };
  const out: { plays: GameAction[]; values: number[]; work: number; capped: boolean } = { plays: [], values: [], work: 0, capped: false };
  const d = newDiagnostics();
  d.onCandidates = (side, values, plays) => {
    if (side === 'runner') Object.assign(out, { plays: plays.slice(0, values.length), values }); // one value for each play played out
  };
  d.onWork = (work, capped) => Object.assign(out, { work, capped });
  agentDecision(root, () =>
    withPricing({ diagnostics: d }, () => {
      const isRitual = (r: ScoredAction) => 'cardInstanceId' in r.action && r.action.cardInstanceId === id;
      const ranked = agent.rankMainActions(s);
      const low = Math.min(...ranked.filter(r => r.score > -Infinity).map(r => r.score));
      const ritual = ranked.find(isRitual)!;
      planTurn(s, 'runner', [...ranked.filter(r => !isRitual(r)), { ...ritual, score: low - 1 }], agent.rollout());
    })
  );
  return { ...out, ritual: out.plays.findIndex(a => 'cardInstanceId' in a && a.cardInstanceId === id) };
}

describe('a card that draws for each click left gets looked at on the first click', () => {
  it('first click: played out last, and the four plays before it keep their places and values', () => {
    const { s, id } = board();
    const got = playedOut(s, id);
    expect(got.plays).toHaveLength(PLANNER.candidates + 1);
    expect(got.ritual).toBe(PLANNER.candidates);
    expect(Number.isFinite(got.values[got.ritual])).toBe(true);
    delete CARDS[RITUAL].drawsPerClick;
    const without = playedOut(s, id);
    expect(without.ritual).toBe(-1);
    expect(got.plays.slice(0, PLANNER.candidates)).toEqual(without.plays.slice(0, PLANNER.candidates));
    expect(got.values.slice(0, PLANNER.candidates)).toEqual(without.values.slice(0, PLANNER.candidates));
  });

  it("second click: the place is the install's", () => {
    const { s, id } = board(3);
    const got = playedOut(s, id);
    expect(got.plays).toHaveLength(PLANNER.candidates + 1);
    expect(got.ritual).toBe(-1);
  });

  it('a Runner turn imagined inside a Corp decision: no place', () => {
    const { s, id } = board();
    const got = playedOut(s, id, 'corp');
    expect(got.plays).toHaveLength(PLANNER.candidates);
    expect(got.ritual).toBe(-1);
  });
});
