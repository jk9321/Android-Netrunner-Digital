import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { HeuristicRunnerAI } from '../src/ai';
import { runOutcome } from '../src/ai/runner/read';
import { GameAction, GameState, createInitialGameState, executeAction, maxHandSize } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * Issue #120 move 203 (Jeff's Corp, Poétrï v the Runner AI): at 3 core damage (maximum hand size 2), 2 tags, 1 click and
 * 0 credits, with no sentry breaker, the Runner ran remote-6 through a rezzed Jaguarundi (a tag, then core damage while
 * tagged) and took the core damage. The planner's run leaf (runner/read.ts runOutcome) lowered the hand size but not the
 * core damage the board's readers count (evaluate's slot term, the engine's maxHandSize and so the discard step), so the
 * core damage was free in the leaf (rule 5.5.3b: core damage lowers the maximum hand size for the rest of the game).
 */
const boardAt = (move: number): GameState => {
  const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-120.json', import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  for (const m of (report.moves as GameAction[]).slice(0, move)) s = executeAction(s, m);
  return s;
};

describe("a run's core damage is on the planner's leaf (rule 5.5.3b, #120)", () => {
  it('the run leaf carries the core damage, so the hand size follows from it', () => {
    const s = boardAt(203);
    expect(s.runner.coreDamage).toBe(3);
    const out = runOutcome(structuredClone(s), 'remote-6');
    expect(out).not.toBeNull();
    expect(out!.after.runner.coreDamage).toBe(4);
    expect(maxHandSize(out!.after, 'runner')).toBe(out!.after.runner.handSizeLimit);
  }, 60_000);

  it('at 3 core damage and 2 tags the Runner does not run the known Jaguarundi with no sentry breaker (#120 move 203)', () => {
    const a = new HeuristicRunnerAI().chooseAction(boardAt(203));
    expect(a.type === 'INITIATE_RUN' && a.targetServerId).not.toBe('remote-6');
  }, 120_000);
});
