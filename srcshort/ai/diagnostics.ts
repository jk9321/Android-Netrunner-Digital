import type { GameAction, GameState, SideCode } from '../core';
import type { SearchRow } from './turnPlanner';
import { installTop, pricing, withPricing } from './pricing';

/**
 * Diagnostics sink. Measurement scripts and tests install one sink in the pricing
 * context. Every counter and hook of the AI is written into it. With no sink installed, which is default play, each site costs one undefined check.
 *
 * No decision may read the sink. Code under src/ai only writes to it, through tally, note and inReply here.
 * tests/codeHealth.test.ts checks that no other file reads the sink. Scripts and tests read what they installed.
 */
export interface Diagnostics {
  /**
   * corp/legal.ts keptActions and prompts.ts keptAnswer (the no-self-deck guard): Corp actions taken off the legal list,
   * Corp answers replaced; `real*`: those outside look-ahead (pricing not frozen).
   */
  selfDeck: { actions: number; answers: number; realActions: number; realAnswers: number };
  /** winNow.ts scoreNow searches. */
  scoreNow: { searches: number; found: number; choices: number; nodes: number };
  /** runnerReply.ts: naked agenda remotes in the reply, and how many it ran. */
  reply: { nakedAgendaTurns: number; nakedAgendaRuns: number; hqAgendaTurns: number; hqAgendaRuns: number };
  /** oracle.ts: oracle turns played out, hits, time. */
  oracle: { turns: number; hits: number; ms: number };
  /**
   * turnPlanner.ts: decisions, added candidates and their wins; passIn / passPicked: the pass put in a
   * dead purge's intake place, and picked; `capped`: Corp look-ahead decisions the work cap stopped; `runnerCapped`: the Runner's.
   */
  planner: { decisions: number; agendaSlot: number; agendaSlotWins: number; supportSlot: number; supportSlotWins: number; moneySlot: number; moneySlotWins: number; purgeSlot: number; purgeSlotWins: number; supportEnabled: number; supportEnabledTaken: number; supportOutOfPick: number; passIn: number; passPicked: number; capped: number; runnerCapped: number };
  /** A Runner reply is being sampled (runnerReply.ts; scripts/value-owners/log.ts tags values inside it). Set with inReply. */
  replying: boolean;
  /** Hooks, called with what the site saw. */
  onReplySamples?: (values: number[]) => void;
  onCandidates?: (side: SideCode, values: number[], actions: GameAction[]) => void;
  /** A look-ahead decision's work (turnPlanner.ts decisionWork's unit), whether the work cap stopped it, its side, and its own ms. */
  onWork?: (work: number, capped: boolean, side: SideCode, ms: number) => void;
  /** A search for a steal line (runner/stealLine.ts): the plays found and their server (null: none), its work (decisionWork's unit), whether its cap stopped it. */
  onSteal?: (line: { plays: GameAction[]; target: string } | null, work: number, capped: boolean, ms: number) => void;
  /** Spec search (measurement only): every Corp decision's continuations (scripts/search-audit.ts, lossLog.ts). */
  onSearch?: (row: SearchRow) => void;
  /** plan.hiddenDraws (measurement): a Corp decision, how many of its candidate lines drew from R&D, and the pick. */
  onDraws?: (state: GameState, drawLines: number, lines: number, pick: GameAction | null) => void;
  /**
   * Each oracle answer (oracle.ts oracleSteal), keyed by the Corp decision it was given in (its
   * noted HQ set), with the board, the server and the odds told.
   */
  onOracleTold?: (decision: object, state: GameState, serverId: string, told: number) => void;
  /** Valuation V-A (scripts/value-owners): an owner or a copy priced `value` at `site`, asked with `args` (valueModel.ts logValue). */
  onValue?: (quantity: string, site: string, state: GameState | undefined, value: number, args: readonly unknown[]) => void;
}

/** The counter groups: the fields of Diagnostics that hold numbers by name. */
type CounterGroups = { [K in keyof Diagnostics as Diagnostics[K] extends Record<string, number> ? K : never]: Diagnostics[K] };

export const newDiagnostics = (): Diagnostics => ({
  selfDeck: { actions: 0, answers: 0, realActions: 0, realAnswers: 0 },
  scoreNow: { searches: 0, found: 0, choices: 0, nodes: 0 },
  reply: { nakedAgendaTurns: 0, nakedAgendaRuns: 0, hqAgendaTurns: 0, hqAgendaRuns: 0 },
  oracle: { turns: 0, hits: 0, ms: 0 },
  planner: { decisions: 0, agendaSlot: 0, agendaSlotWins: 0, supportSlot: 0, supportSlotWins: 0, moneySlot: 0, moneySlotWins: 0, purgeSlot: 0, purgeSlotWins: 0, supportEnabled: 0, supportEnabledTaken: 0, supportOutOfPick: 0, passIn: 0, passPicked: 0, capped: 0, runnerCapped: 0 },
  replying: false,
});

/** Adds `by` to one counter, if a sink is installed. */
export function tally<G extends keyof CounterGroups>(group: G, field: keyof CounterGroups[G] & string, by = 1): void {
  const d = pricing().diagnostics;
  if (!d) return;
  const groups: CounterGroups = d;
  const counters: Record<string, number> = groups[group];
  counters[field] += by;
}

/** Calls `fn` with the sink, if one is installed: hooks and lists. `fn` returns nothing, so no decision can read through it. */
export function note(fn: (d: Diagnostics) => void): void {
  const d = pricing().diagnostics;
  if (d) fn(d);
}

/** Marks a Runner reply as being sampled (runnerReply.ts and the scripts that copy it); returns the undo. */
export function inReply(): () => void {
  const d = pricing().diagnostics;
  if (!d) return () => {};
  const outer = d.replying;
  d.replying = true;
  return () => (d.replying = outer);
}

/** Installs `d` (a fresh sink by default) for the rest of the run: a measurement script's setup, outside every pricing scope (installTop throws inside one). Returns the sink. */
export function installDiagnostics(d: Diagnostics = newDiagnostics()): Diagnostics {
  installTop({ diagnostics: d });
  return d;
}

/** Runs `fn` with a fresh sink installed (a test), and takes the sink away afterwards. */
export function withDiagnostics<T>(fn: (d: Diagnostics) => T): T {
  const d = newDiagnostics();
  return withPricing({ diagnostics: d }, () => fn(d));
}
