import { type GameAction, type GameState, cardDef } from '../../core';
import { isIcebreaker } from '../../core/engine/ice';
import type { ScoredAction } from '../agent';
import { isEcon } from '../evaluate';
import { type Intake, type Redecide, type RunnerSlot, appendSlots } from '../plannerIntake';

/**
 * The Runner slot a main-phase action fills: an install from the grip by its card's kind (an icebreaker, another
 * program, hardware, a resource; a program installed over trashed ones, runnerAI.ts makeRoomInstalls, counts), or an
 * event from the grip that is not mainly money (evaluate.ts isEcon; a run event counts). Null for anything else,
 * including installs made through a card's ability or from the heap or stack.
 */
export function runnerSlot(state: GameState, action: GameAction): RunnerSlot | null {
  if (action.type !== 'INSTALL_CARD' && action.type !== 'PLAY_OPERATION_OR_EVENT') return null;
  const card = state.runner.grip.find(c => c.instanceId === action.cardInstanceId);
  if (!card) return null;
  const type = cardDef(card).type_code;
  if (action.type === 'PLAY_OPERATION_OR_EVENT') return type === 'event' && !isEcon(card) ? 'event' : null;
  if (type === 'program') return isIcebreaker(card) ? 'breaker' : 'program';
  return type === 'hardware' || type === 'resource' ? type : null;
}

/**
 * The planner's Runner intake (plan.runnerIntake): the first `k` of the ranking, then, for each slot kind with no row in
 * those `k`, that kind's best-ranked row, at most `max` of them in ranking order (turnPlanner.ts PLANNER.runnerSlots). A
 * kind's best row is its first in `open` (a run event's best target, a breaker's best install). `open` is the ranking
 * as the planner filtered it; nothing is written onto its rows.
 */
export function runnerIntake(state: GameState, open: ScoredAction[], k: number, max: number): Intake {
  const picked = open.slice(0, k);
  const covered = new Set(picked.map(r => runnerSlot(state, r.action)));
  const best = new Map<RunnerSlot, ScoredAction>();
  for (const r of open.slice(k)) {
    if (best.size >= max) break;
    const slot = runnerSlot(state, r.action);
    if (slot && !covered.has(slot) && !best.has(slot)) best.set(slot, r);
  }
  return appendSlots(picked, [...best]);
}

/**
 * The Runner's re-decide of a remembered step (plan.runnerRedecide), read by turnPlanner.ts planTurn: every remembered
 * step is decided afresh (the remembered step is the planner-off ranking's top row on the deal its line was made on, so
 * the search at each click weighs it with the rest, R1's slots included), and the fresh pick plays, unless the search was
 * capped (it read fewer lines than the decision that made the line): then the remembered step and its line stand. The
 * Runner records no plays as seen.
 */
export const runnerRedecide = (): Redecide => ({
  open: () => true,
  take: (_best, capped) => !capped,
  seen: () => new Set(),
  tally: { open: 'runnerRedecide', taken: 'runnerRedecideTaken' },
  standsOffered: false,
});
