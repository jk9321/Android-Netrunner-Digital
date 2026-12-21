import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { centralStake, rdAgendaOdds } from '../src/ai/corp/pools';
import { pointGain } from '../src/ai/valueModel';

/**
 * Central ice (spec-central-ice.md variant (6), bars/central-ice-bare.md): the Corp's own remote ice pick goes to
 * a central with no ice first. States are Jeff's games replayed to the move; the pick is the move the AI Corp made there.
 */
const report = (n: number) => JSON.parse(readFileSync(new URL(`./fixtures/human-games/report-${n}.json`, import.meta.url), 'utf8'));
const at = (n: number, move: number): { s: GameState; pick: GameAction } => {
  const r = report(n);
  let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  for (const m of (r.moves as GameAction[]).slice(0, move)) s = executeAction(s, m);
  return { s, pick: r.moves[move] };
};

// Audit Step 0b (spec-step0-small-fixes.md; review-central-ice S2): R&D's stake reads the Corp's one R&D pool (rezModel
// rdAgendaOdds: odds and those agendas' mean points), not the count from one pool and the points from the deck-wide one
describe("central ice: R&D's stake by the Corp's own list", () => {
  it("#51 #23: R&D's stake is rdAgendaOdds' odds times the pointGain of its points, whatever R&D's order (10.2.2a)", () => {
    const { s, pick } = at(51, 23);
    const leaving = (pick as { cardInstanceId: string }).cardInstanceId;
    const rd = rdAgendaOdds(s);
    expect(rd.odds).toBeGreaterThan(0);
    expect(centralStake(s, leaving).rd).toBeCloseTo(rd.odds * pointGain(s.runner.score, rd.points), 9);
    const flipped = structuredClone(s);
    flipped.corp.rd.reverse();
    expect(centralStake(flipped, leaving)).toEqual(centralStake(s, leaving));
  });
});
