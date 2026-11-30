import type { GameState, SideCode } from '../../src/core';
import { inDecision as decisionFrame } from '../../src/ai/handValues';
import { asSide, withPricing } from '../../src/ai/pricing';
import { getLegalActions, type GameAction } from '../../src/core';
import { runAction } from '../../src/ai/runner/run';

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
 * Untangle U1c (brief u1c-reply-reads-walk.md rev 1, M4): the in-run decision of runner/run.ts runAction, the walk's
 * refusal fallback in every Runner (tracker F142; it was the fenced path's, R-140, which no caller takes since U1c). A pin
 * of that policy asks it here, on the board as given, in the decision's frame, as runner/core.ts decide does after a refusal.
 */
export function fallbackRunAction(state: GameState): GameAction {
  const legal = getLegalActions(state, 'runner');
  return inDecision(state, 'runner', () => runAction(state, legal) ?? legal[0]);
}
