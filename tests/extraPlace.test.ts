import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import type { ScoredAction } from '../src/ai/agent';
import { newDiagnostics } from '../src/ai/diagnostics';
import { agentDecision, withPricing } from '../src/ai/pricing';
import { extraPlace } from '../src/ai/runner/extraPlace';
import { PLANNER, planTurn } from '../src/ai/turnPlanner';
import { type GameAction, type GameState, cardDef, getLegalActions } from '../src/core';
import { giveCard, newGame, startRunnerTurn } from './helpers';

/**
 * Behind its first K plays the deciding Runner's look-ahead plays out one more: the best-ranked play of a kind (breaker,
 * other program, hardware, resource, event that is not mainly money) none of the K has (runner/extraPlace.ts). It is played
 * out last, never costs one of the K its place, and isn't asked where one of the K wins the game.
 */
const CAP = PLANNER.workCap.runner;
const RITUAL = '35026';
afterEach(() => {
  PLANNER.workCap.runner = CAP;
});

/** The Runner's turn with one grip card of each kind, and a money event. */
function board(clicks = 4): { s: GameState; row: Record<string, ScoredAction> } {
  const s = newGame(7);
  startRunnerTurn(s);
  s.runner.clicks = clicks;
  s.runner.grip = [];
  s.runner.credits = 15;
  const codes = { breaker: '30005', program: '30008', hardware: '30013', resource: '26095', event: '30029', money: '30030', draw: RITUAL };
  const ids = Object.entries(codes).map(([kind, code]) => [kind, giveCard(s, 'runner', code)]);
  const legal = getLegalActions(s, 'runner');
  const row: Record<string, ScoredAction> = Object.fromEntries(ids.map(([kind, id]) => [kind, { action: legal.find(a => 'cardInstanceId' in a && a.cardInstanceId === id)!, score: 1 }]));
  row.credit = { action: { type: 'GAIN_CREDIT', player: 'runner' }, score: 1 };
  return { s, row };
}

describe('the place behind the first plays', () => {
  it("goes to the ranking's best play of a kind the first plays don't have", () => {
    const { s, row } = board(2);
    expect(extraPlace(s, [row.credit], [row.hardware, row.breaker])).toBe(row.hardware);
    expect(extraPlace(s, [row.hardware], [row.hardware, row.breaker, row.program])).toBe(row.breaker);
    expect(extraPlace(s, [row.breaker], [row.breaker, row.program])).toBe(row.program);
    expect(extraPlace(s, [row.program, row.resource], [row.resource, row.event])).toBe(row.event);
    expect(extraPlace(s, [], [row.credit, row.money, row.resource])).toBe(row.resource);
    expect(extraPlace(s, [row.hardware], [row.credit, row.money, row.hardware])).toBeUndefined();
  });

  it("is the first-click draw's on the turn's first click, and a kind's after it", () => {
    const first = board(4);
    expect(extraPlace(first.s, [first.row.credit], [first.row.hardware, first.row.draw])).toBe(first.row.draw);
    const later = board(3);
    expect(extraPlace(later.s, [later.row.credit], [later.row.hardware, later.row.draw])).toBe(later.row.hardware);
  });
});

/** The plays played out on `s` and their values, the decision's work, and whether the cap stopped it; `last` is ranked behind all others. */
function playedOut(s: GameState, last: GameAction[], root: 'corp' | 'runner' = 'runner') {
  const agent = createAgent('runner', 'normal') as unknown as { rankMainActions(s: GameState): ScoredAction[]; rollout(): Parameters<typeof planTurn>[3] };
  const out: { plays: GameAction[]; values: number[]; work: number; capped: boolean } = { plays: [], values: [], work: 0, capped: false };
  const d = newDiagnostics();
  d.onCandidates = (side, values, plays) => {
    if (side === 'runner') Object.assign(out, { plays: plays.slice(0, values.length), values });
  };
  d.onWork = (work, capped) => Object.assign(out, { work, capped });
  agentDecision(root, () =>
    withPricing({ diagnostics: d }, () => {
      const plain = agent.rankMainActions(s).filter(r => ['GAIN_CREDIT', 'DRAW_CARD', 'INITIATE_RUN'].includes(r.action.type) && r.score > -Infinity);
      const low = Math.min(...plain.map(r => r.score));
      planTurn(s, 'runner', [...plain, ...last.map((action, i) => ({ action, score: low - 1 - i }))], agent.rollout());
    })
  );
  return out;
}

describe('the place behind the first plays, in the look-ahead', () => {
  it('is played out last, and the first plays keep their places and values', () => {
    const { s, row } = board(2);
    const without = playedOut(s, []);
    const got = playedOut(s, [row.hardware.action, row.breaker.action]);
    expect(without.plays).toHaveLength(PLANNER.candidates);
    expect(got.plays).toEqual([...without.plays, row.hardware.action]);
    expect(got.values.slice(0, PLANNER.candidates)).toEqual(without.values);
    expect(Number.isFinite(got.values[PLANNER.candidates])).toBe(true);
  });

  it('a Runner turn imagined inside a Corp decision has none', () => {
    const { s, row } = board(2);
    expect(playedOut(s, [row.hardware.action], 'corp')).toEqual(playedOut(s, [], 'corp'));
  });

  it('stopped by the work cap, or never begun for it, it alone is left out, and the decision is not a capped one', () => {
    // A new board each time: one already read costs less work
    const look = (extra: boolean) => {
      const { s, row } = board();
      return playedOut(s, extra ? [row.hardware.action] : []);
    };
    const without = look(false);
    expect(look(true).work).toBeGreaterThan(without.work + 1);
    for (const cap of [without.work, without.work + 1]) {
      PLANNER.workCap.runner = cap;
      const got = look(true);
      expect({ plays: got.plays, values: got.values, capped: got.capped }).toEqual({ plays: without.plays, values: without.values, capped: false });
    }
  });
});

describe('the place behind the first plays, on boards of recorded games', () => {
  const boards = JSON.parse(readFileSync(new URL('./fixtures/extra-place.json', import.meta.url), 'utf8')) as Record<string, GameState>;
  /** The pick, and how many plays the look-ahead played out. */
  const pick = (name: string) => {
    const s = structuredClone(boards[name]);
    const d = newDiagnostics();
    let played = 0;
    d.onCandidates = (side, values) => {
      if (side === 'runner') played = values.length;
    };
    const action = withPricing({ diagnostics: d }, () => createAgent('runner', 'normal').chooseAction(s));
    return { action, played };
  };

  it("57100511/96: “Knickknack” O'Brian goes down before the run at the remote", { timeout: 30_000 }, () => {
    const { action, played } = pick('57100511/96');
    expect(played).toBe(PLANNER.candidates + 1);
    const card = boards['57100511/96'].runner.grip.find(c => 'cardInstanceId' in action && c.instanceId === action.cardInstanceId);
    expect(action.type).toBe('INSTALL_CARD');
    expect(card && cardDef(card).title).toMatch(/Brian/);
  });

  it('57110602/157: the run that wins the game is not put off for an install', { timeout: 30_000 }, () => {
    const { action, played } = pick('57110602/157');
    expect(action).toMatchObject({ type: 'INITIATE_RUN', targetServerId: 'archives' });
    expect(played).toBe(PLANNER.candidates);
  });
});
