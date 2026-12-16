import type { GameAction } from '../core';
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

/** Two actions are the same play: equal field by field (the planner's remembered step against a ranking's rows). */
export const sameAction = (a: GameAction, b: GameAction): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A play as the planner's re-decide tells plays apart: its type and card (a target or server left out). */
export const playKey = (a: GameAction): string => `${a.type}:${(a as { cardInstanceId?: string }).cardInstanceId ?? ''}`;

/**
 * Whether a remembered step of the planner's line is decided afresh, and what the fresh pick does then (turnPlanner.ts
 * planTurn, the one owner of the plan memory; each side passes its own: corp/candidates.ts corpRedecide, the Corp's RD1;
 * runner/intake.ts runnerRedecide). Built on one decision's ranking.
 */
export interface Redecide {
  /** At a remembered step: decide afresh, given the plays `seen` recorded with the line (undefined before the first plan). */
  open(seen: ReadonlySet<string> | undefined): boolean;
  /** After the fresh search: its pick replaces the remembered step (else the step and the rest of its line stand). */
  take(best: GameAction, capped: boolean): boolean;
  /** The plays recorded as seen with a line made on this ranking. */
  seen(): Set<string>;
  /** The side's own tallies (diagnostics.ts planner): a re-decide opened, its fresh pick taken. */
  tally: { open: 'supportEnabled' | 'runnerRedecide'; taken: 'supportEnabledTaken' | 'runnerRedecideTaken' };
  /** onMemoryStep's `supportOffered` when the remembered step stands after a re-decide. */
  standsOffered: boolean;
}
