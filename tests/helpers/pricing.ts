import type { GameState, SideCode } from '../../src/core';
import { inDecision as decisionFrame } from '../../src/ai/handValues';
import { asSide, withPricing } from '../../src/ai/pricing';
import { callerFor } from '../../src/ai/runner/callers';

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
 * R-C1 W2: `fn` on the Runner's fenced path (tracker R-140): today's run decisions and prompt answers (runner/run.ts,
 * prompts.ts's per-card answers), which a reply sample's later run still takes (runner/callers.ts, the reply row). A
 * Runner agent asked inside inherits the frame. A pin of today's policy is asked here; the walk's own pins are not.
 */
export function onFencedPath<T>(fn: () => T): T {
  return withPricing({ caller: callerFor('reply', false) }, fn);
}
