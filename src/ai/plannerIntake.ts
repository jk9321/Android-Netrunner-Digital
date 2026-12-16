import type { ScoredAction } from './agent';

/** The Runner's slot kinds (runner/intake.ts runnerIntake), in the order they are asked. */
export const RUNNER_SLOTS = ['breaker', 'program', 'hardware', 'resource', 'event'] as const;
export type RunnerSlot = (typeof RUNNER_SLOTS)[number];
/** Which always-in-K slot brought a candidate into the look-ahead: the Corp's (corp/candidates.ts plannerIntake) or the Runner's. */
export type IntakeSlot = 'agenda' | 'build' | 'support' | 'remote' | RunnerSlot;

/** The candidates planTurn plays out, and the slot that brought each one in, if one did. */
export interface Intake {
  picked: ScoredAction[];
  slots: Map<ScoredAction, IntakeSlot>;
}

export const isRunnerSlot = (slot: IntakeSlot): slot is RunnerSlot => (RUNNER_SLOTS as readonly string[]).includes(slot);

/**
 * The one owner of the slots behind K (each side picks its own slots in its own module): each slot's candidate, in the
 * order given, takes the next last place in `picked` unless it is missing or already in, and is recorded with its slot.
 * The planner plays candidates in order and its work cap stops the later ones first, so a slot is cut before the first K.
 * Extends `picked` in place and returns it.
 */
export function appendSlots(picked: ScoredAction[], slots: readonly (readonly [IntakeSlot, ScoredAction | undefined])[]): Intake {
  const by = new Map<ScoredAction, IntakeSlot>();
  for (const [slot, c] of slots) {
    if (!c || picked.includes(c)) continue;
    picked.push(c);
    by.set(c, slot);
  }
  return { picked, slots: by };
}
