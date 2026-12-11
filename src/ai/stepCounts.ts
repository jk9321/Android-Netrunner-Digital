import { IllegalActionError } from '../core/engine/errors';

/**
 * F117's chain counts: widened chains by source and depth, Runner prompts answered on the root
 * (`rootRunner`, must be 0), chains past the budget (`capped`), cards set aside at a chain's end (`aside`, by why), scored
 * answers per prompt (`used`). Counted only with `on` (tests/setup.ts and the scripts); play never reads
 * them. Their own file, not prompts.ts (which re-exports them) or diagnostics.ts (whose exports are the sink's), so the test
 * setup sets `on` without loading the AI before mocks.
 */
export const chainStats = {
  on: false,
  widened: new Map<string, number>(),
  rootRunner: 0,
  capped: new Map<string, number>(),
  aside: new Map<string, number>(),
  used: [] as number[],
};

/**
 * The run term's asks and decided ones, with the counts of settles stopped at the depth cap (`capped`), at a Runner
 * prompt not the encountered ice's (`runnerOther`), and picks letting the Runner in (`inPick`). Counted only with `on`.
 */
export const runTermStats = { on: false, asked: 0, decided: 0, capped: 0, runnerOther: 0, inPick: 0 };
/** `runnerOther` by the prompt (its card and step, or its kind) and the run's phase, for the fire run's report. */
export const runnerOtherKinds = new Map<string, number>();

/**
 * The install chain settle's exact gate (on in the tests and the gate script, off in play): every run term ask whose settle stood an
 * install chain with fewer answers (prompts.ts installChainAnswers) is answered a second time with the settle branching every
 * answer (`full`), on a copy of the chain work, with the counts and the run term's one-step boards put back after, and
 * the two returned answer lists compared. `asks` the asks, `pruned` those compared, `cut` the install answers left out,
 * `diffs` the asks that differ (the prompt's card and step, both lists).
 */
export const installChainAudit = { on: false, asks: 0, pruned: 0, cut: 0, diffs: [] as string[] };

/**
 * R-272b's look-ahead install picks (prompts.ts installPlays): asks that took the short path (`asks`), answers
 * folded into a play scored once (`folded`), and distinct plays the two stages left unscored (`staged`, installStages). Counted only with `on`; play never reads them. A root or real answer never
 * adds to either (tests/r272bInstallPlays.test.ts).
 */
export const installPlayStats = { on: false, asks: 0, folded: 0, staged: 0 };

/**
 * A throw other than the engine's IllegalActionError that an AI catch turns into "no board"
 * (simulate, the planner's steps, the reply samples, the oracle, incomeLine, winNow), so a freeze tripwire's TypeError
 * or an AI bug is never hidden. Recorded only with `on` (tests/setup.ts, which asserts it empty).
 */
export const swallowed = { on: false, failures: [] as string[] };
export function noteSwallowed(e: unknown, where: string): void {
  if (swallowed.on && !(e instanceof IllegalActionError)) swallowed.failures.push(`${where}: ${e instanceof Error ? `${e.name}: ${e.message}` : String(e)}`);
}
