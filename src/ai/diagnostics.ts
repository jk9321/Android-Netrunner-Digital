import type { GameAction, GameState, SideCode } from '../core';
import type { TwoTurnLine } from './corp/lines';
import type { SearchRow } from './turnPlanner';
import type { RunnerSlot } from './plannerIntake';
import { installTop, pricing, withPricing } from './pricing';

/**
 * Diagnostics sink (AI-STATS-IN-SRC). Measurement scripts and tests install one sink in the pricing
 * context. Every counter and hook of the AI is written into it. With no sink installed, which is default play, each site costs one undefined check.
 *
 * No decision may read the sink. Code under src/ai only writes to it, through tally, note and inReply here.
 * tests/codeHealth.test.ts checks that no other file reads the sink. Scripts and tests read what they installed.
 */
export interface Diagnostics {
  /** corp/placement.ts scoreInTwoPick and corp/rezMoney.ts lineFloor: two-turn agenda lines begun, stepped, dropped, finished. */
  scoreInTwo: { begun: number; steps: number; dropped: number; finished: number; floorRefused: number; unholdable: number; rolloutDecisions: number; rolloutTaken: number; placerBegun: number; placerPlayed: number };
  /**
   * corp/core.ts playoutLine (A1): Q4/Q5 asked at the planner's playout steps (the deciding Corp's scoreInTwo counters
   * leave these out), the steps a held line played instead of the order's pick, the asset lines begun from the pick, the scores first, the uses played
   * right after a click-only asset's rez (rezzedUse).
   */
  playoutLine: { q4Asks: number; q4Takes: number; q5Asks: number; q5Steps: number; assetSteps: number; assetFromPick: number; scoreFirst: number; rezzedUse: number };
  /** The two-turn agenda lines begun, in order. */
  scoreInTwoLines: { turn: number; agendaId: string; form: TwoTurnLine['form'] }[];
  /** corp/placement.ts assetCover: asked, and why it gave no line. */
  assetCover: { asked: number; scoringShort: number; iced: number; clicks: number; noIce: number; rezMoney: number; begun: number };
  /** incomeLine.ts: money operations priced. */
  /** incomeLine.ts moneyPick: money steps asked (ops); Q6 skipped because the look-ahead's pick is a support play (supportKept). */
  money: { ops: number; supportKept: number };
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
   * turnPlanner.ts / corpAI.ts: decisions, added candidates and their wins; F136 passIn / passPicked: the pass put in a
   * dead purge's intake place, and picked; `capped`: Corp look-ahead decisions the work cap stopped; `runnerCapped`: the Runner's (R-270); `supportEnabled`/`supportEnabledTaken`: the Corp's RD1 re-decides opened and their fresh pick taken, `runnerRedecide`/`runnerRedecideTaken`: the Runner's (plan.runnerRedecide).
   */
  /** turnPlanner.ts: Runner slots behind K filled (runner/intake.ts runnerIntake, plan.runnerIntake), and their lines picked, by kind. */
  runnerSlot: Record<RunnerSlot, number>;
  runnerSlotWins: Record<RunnerSlot, number>;
  planner: { decisions: number; agendaSlot: number; agendaSlotWins: number; buildSlot: number; buildSlotWins: number; supportSlot: number; supportSlotWins: number; remoteSlot: number; remoteSlotWins: number; supportEnabled: number; supportEnabledTaken: number; runnerRedecide: number; runnerRedecideTaken: number; supportOutOfPick: number; passIn: number; passPicked: number; capped: number; runnerCapped: number };
  /** A Runner reply is being sampled (runnerReply.ts; scripts/value-owners/log.ts tags values inside it). Set with inReply. */
  replying: boolean;
  /** Hooks, called with what the site saw. */
  onReplySamples?: (values: number[]) => void;
  onCandidates?: (side: SideCode, values: number[], actions: GameAction[]) => void;
  /** corp/core.ts decideIn (measurement, scripts/support-gate/count.ts): which step took a counted Corp's main-phase decision (winNow, scoreNow, heldLater, lineStep, linePick, money, lookahead, order). */
  onDecided?: (step: string) => void;
  /** turnPlanner.ts planTurn (measurement, scripts/support-gate/count.ts): a step played from plan memory, where it came from in the remembered line (the rule continuation's pick, or the held two-turn line's step) and whether the order marked a support play at it. */
  onMemoryStep?: (from: 'rule' | 'line', supportOffered: boolean) => void;
  /** corp/core.ts decideIn (measurement, scripts/support-gate/count.ts): the order the deciding Corp read at a main-phase decision, with each entry's line and filing. */
  onOrder?: (state: GameState, ranked: readonly { action: GameAction; line?: number; behind?: boolean }[]) => void;
  /** A look-ahead decision's work (turnPlanner.ts decisionWork's unit), whether the work cap stopped it, its side (the Runner's since R-270), and its own ms. */
  onWork?: (work: number, capped: boolean, side: SideCode, ms: number) => void;
  /** turnPlanner.ts playLine (plan.runnerTwoRuns, measurement): a Runner look-ahead line ran on `again` after its run on `first`. */
  onRunAgain?: (first: string, again: string) => void;
  /** corp/core.ts playoutLine (A1, measurement): a playout step where the line played `played` instead of the order's `pick`. */
  onPlayoutLine?: (pick: GameAction | null, played: GameAction, why: string) => void;
  /** Spec-search S1 (measurement only): every Corp decision's continuations (scripts/search-audit.ts, lossLog.ts). */
  onSearch?: (row: SearchRow) => void;
  /** plan.hiddenDraws (S6, measurement): a Corp decision, how many of its candidate lines drew from R&D, and the pick. */
  onDraws?: (state: GameState, drawLines: number, lines: number, pick: GameAction | null) => void;
  /**
   * scripts/oracle-reach.ts: each oracle answer (oracle.ts oracleSteal), keyed by the Corp decision it was given in (its
   * noted HQ set), with the board, the server and the odds told.
   */
  onOracleTold?: (decision: object, state: GameState, serverId: string, told: number) => void;
  /** Valuation V-A (scripts/value-owners): an owner or a copy priced `value` at `site`, asked with `args` (valueModel.ts logValue). */
  onValue?: (quantity: string, site: string, state: GameState | undefined, value: number, args: readonly unknown[]) => void;
}

/** The counter groups: the fields of Diagnostics that hold numbers by name. */
type CounterGroups = { [K in keyof Diagnostics as Diagnostics[K] extends Record<string, number> ? K : never]: Diagnostics[K] };

export const newDiagnostics = (): Diagnostics => ({
  scoreInTwo: { begun: 0, steps: 0, dropped: 0, finished: 0, floorRefused: 0, unholdable: 0, rolloutDecisions: 0, rolloutTaken: 0, placerBegun: 0, placerPlayed: 0 },
  playoutLine: { q4Asks: 0, q4Takes: 0, q5Asks: 0, q5Steps: 0, assetSteps: 0, assetFromPick: 0, scoreFirst: 0, rezzedUse: 0 },
  scoreInTwoLines: [],
  assetCover: { asked: 0, scoringShort: 0, iced: 0, clicks: 0, noIce: 0, rezMoney: 0, begun: 0 },
  money: { ops: 0, supportKept: 0 },
  selfDeck: { actions: 0, answers: 0, realActions: 0, realAnswers: 0 },
  scoreNow: { searches: 0, found: 0, choices: 0, nodes: 0 },
  reply: { nakedAgendaTurns: 0, nakedAgendaRuns: 0, hqAgendaTurns: 0, hqAgendaRuns: 0 },
  oracle: { turns: 0, hits: 0, ms: 0 },
  runnerSlot: { breaker: 0, program: 0, hardware: 0, resource: 0, event: 0 },
  runnerSlotWins: { breaker: 0, program: 0, hardware: 0, resource: 0, event: 0 },
  planner: { decisions: 0, agendaSlot: 0, agendaSlotWins: 0, buildSlot: 0, buildSlotWins: 0, supportSlot: 0, supportSlotWins: 0, remoteSlot: 0, remoteSlotWins: 0, supportEnabled: 0, supportEnabledTaken: 0, runnerRedecide: 0, runnerRedecideTaken: 0, supportOutOfPick: 0, passIn: 0, passPicked: 0, capped: 0, runnerCapped: 0 },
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

/** Runs `fn` with no sink installed, so what it tallies or notes is not counted (corp/core.ts playoutLine: its own counters). */
export function unsunk<T>(fn: () => T): T {
  return withPricing({ diagnostics: null }, fn);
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
