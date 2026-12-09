import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, cardDef, createInitialGameState, executeAction, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { HeuristicCorpAI } from '../src/ai';
import { corpCandidates } from '../src/ai/corp/candidates';
import { iceCount } from '../src/ai/corp/placement';
import { inDecision } from '../src/ai/handValues';
import { rezBudget } from '../src/ai/iceValues';
import { simulate } from '../src/ai/prompts';
import { rezzableAside } from '../src/ai/runs';
import { corpDecisionView } from '../src/ai/turnPlanner';

/**
 * F240 (GitHub issue #94, netrunner-ai/bug-reports/issue-94-f240-step0.md). Jeff's game: HQ's only ice from turn 1 was
 * Bloop ("As an additional cost to rez this ice, derez another piece of harmonic ice"; an additional cost must be paid
 * to rez, CR v26.03 1.16.10), and the Corp had no other harmonic ice, so the engine refused every rez (its
 * CardScript.rezBlocker). The AI counted Bloop as ice it could rez on credits alone: the hold walk's rez sets put HQ's
 * Bloop on line 2 at T1, the ice fallback read HQ as iced at T4, and from T9 the priced rez of Anemone (outside Bloop)
 * read a pass world in which Bloop was rezzed further in, so Anemone was never rezzed. The one read now asked is
 * runs.ts rezzableAside (the engine's rezBlocker at cost 0). A rez "ignoring all costs" waives additional costs
 * (1.16.5c), so free rezzes do not read it. Move numbers index the fixture's moves (the board before that move).
 */

interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-94.json', import.meta.url), 'utf8'));
const ECHO = '33035'; // Echo (Barrier - Harmonic)

function replayTo(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

const title = (c: CardInstance) => cardDef(c).title;
const hqIce = (s: GameState, name: string) => s.corp.hq.find(c => title(c) === name)!;

/** The hold count's reading of an ice install on a central, in the Corp's decision frame (as the order asks it). */
function countAt(s: GameState, ice: CardInstance, server: 'hq' | 'rd') {
  const view = corpDecisionView(s);
  return inDecision(view, 'corp', () => {
    const a = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: ice.instanceId, targetServerId: server } as const;
    return iceCount(view, a, ice, simulate(view, a)!)!;
  });
}

/** The order's install candidates for one card from HQ: the servers they place it on. */
function placedAt(s: GameState, card: CardInstance): string[] {
  const view = corpDecisionView(s);
  return inDecision(view, 'corp', () =>
    corpCandidates(view, getLegalActions(s, 'corp'), { held: null, freeExhausted: false })
      .filter(c => c.action.type === 'INSTALL_CARD' && c.action.cardInstanceId === card.instanceId)
      .map(c => (c.action as { targetServerId?: string }).targetServerId ?? 'new'),
  );
}

/** A copy of `s` with a rezzed harmonic ice (Echo) protecting R&D: Bloop's additional cost can then be paid. */
function withRezzedHarmonic(s: GameState): GameState {
  const b = structuredClone(s);
  const bloop = b.corp.hq.find(c => title(c) === 'Bloop')!;
  b.corp.servers.rd.ice.push({ ...structuredClone(bloop), instanceId: 'inst-f240-echo', cardCode: ECHO, isRezzed: true });
  return b;
}

describe('F240: ice the engine cannot rez is not counted as ice (#94)', () => {
  it('T1 (move 3): Bloop on HQ changes no hold count, so it is not a staked ice install', () => {
    const s = replayTo(3);
    const bloop = hqIce(s, 'Bloop');
    expect(rezzableAside(s, bloop)).toBe(false);
    const count = countAt(s, bloop, 'hq');
    expect(count.improves).toBe(false);
    expect(count.staked).toBe(false);
  });

  it('T1 with a rezzed harmonic ice on R&D: Bloop can be rezzed, and the count reads it again', () => {
    const s = withRezzedHarmonic(replayTo(3));
    const bloop = hqIce(s, 'Bloop');
    expect(rezzableAside(s, bloop)).toBe(true);
    expect(countAt(s, bloop, 'hq').improves).toBe(true);
  });

  it('rez budget: an installed Bloop gets no share alone, a share beside a rezzed harmonic ice', () => {
    const s = replayTo(48); // HQ: Bloop (unrezzed), 16 credits
    const bloop = s.corp.servers.hq.ice[0];
    expect(title(bloop)).toBe('Bloop');
    expect(rezBudget(s).get(bloop.instanceId) ?? 0).toBe(0);
    expect(rezBudget(withRezzedHarmonic(s)).get(bloop.instanceId) ?? 0).toBeGreaterThan(0);
  });

  it('T4 (move 48): the ice fallback reads HQ (only Bloop) as bare: the second Bloop goes to HQ, the larger stake, not R&D', () => {
    const s = replayTo(48);
    expect(s.corp.servers.hq.ice.map(title)).toEqual(['Bloop']);
    expect(placedAt(s, hqIce(s, 'Bloop'))).toEqual(['hq']);
  });

  it.each([
    [151, 'T9'],
    [175, 'T10'],
    [194, 'T11'],
  ])('move %i (%s): with Bloop unrezzable further in, the Corp rezzes Anemone on the HQ approach', at => {
    const s = replayTo(at);
    const run = s.activeRun!;
    const anemone = s.corp.servers.hq.ice[run.icePosition!];
    expect(title(anemone)).toBe('Anemone');
    expect(s.corp.hq.some(c => cardDef(c).type_code === 'agenda')).toBe(true);
    expect(new HeuristicCorpAI().chooseRez(s, [anemone])).toEqual({ type: 'REZ_CARD', player: 'corp', cardInstanceId: anemone.instanceId });
  });
});
