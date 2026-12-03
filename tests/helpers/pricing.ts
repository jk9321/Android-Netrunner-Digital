import type { GameState, SideCode } from '../../src/core';
import { inDecision as decisionFrame } from '../../src/ai/handValues';
import { asSide, withPricing } from '../../src/ai/pricing';
import { rankRunRows } from '../../src/ai/runner/read';
import type { RunOptions } from '../../src/ai/runs';

/**
 * Runs `fn` the way `side`'s AI prices a decision on `state` (review item 6):
 * its own plan (asSide), and the decision's frame with the hands and the
 * Runner's credits as it starts (src/ai/handValues.ts inDecision, B1b). A test
 * that wants the number the game would see wraps it in this, instead of
 * rebuilding the nesting by hand.
 */
export function inDecision<T>(state: GameState, side: SideCode, fn: () => T): T {
  return asSide(side, () => decisionFrame(state, side, fn));
}

/** inDecision with the hands frozen, as a planner's playout sees them (turnPlanner.ts planTurn). */
export function inPlayout<T>(state: GameState, side: SideCode, fn: () => T): T {
  return inDecision(state, side, () => withPricing({ frozen: true }, fn));
}

/**
 * Untangle U1c commit 2: the ranking's price of a run on `server` (runner/read.ts rankRunRows' worth; rankRuns until
 * cleanup lane 1, 2026-12-03): the walk's best
 * line's worth, or minus infinity where the run is not offered (the walk refuses, or the line gains no more than its
 * click). The pins that read runScore (deleted with the fenced path, tracker R-140) read this: runScore's minus infinity
 * ("no run") is the run the ranking does not offer.
 */
export function runRank(state: GameState, server: string, options: RunOptions = {}): number {
  return rankRunRows(state, [{ server, options }])[0].worth;
}
