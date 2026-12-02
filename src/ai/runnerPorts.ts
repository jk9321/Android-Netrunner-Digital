import type { GameState } from '../core';
import type { BreachPurse, RunOptions, RunnerMemory } from './runs';
import type { LineStep } from './walk/traversal';
import type { EndBoard } from './runner/walkWorth';

/**
 * R-C1 W2 commit 2: the one seam where prompts.ts and the card entries read the Runner's walk readers (runner/read.ts,
 * runner/inRun.ts), as corpPorts.ts is the Corp owners'. The readers reach prompts.ts (the translator's `simulate`), so
 * a direct import would put runner/ in an import cycle (tests/codeHealth.test.ts). runnerAI.ts fills it once as it
 * loads. An unset port throws; no fallback. Every port reads the walk (untangle U1c commit 2 deleted the fenced path,
 * tracker R-140, and with it the ports' undefined).
 *   runWorth    reader 1: a run's worth on one server (runner/read.ts runWorth)
 *   bestServer  reader 1: the best of some servers' worth, the bound exact (runner/read.ts bestServer)
 *   entryCost   reader 6: the cost part of reader 1's line (runner/read.ts entryCost)
 *   runRest     reader 3 (Rev 1 S4a, M1): what the rest of the run under way is worth from the board an answer leaves,
 *               on the walk
 *   rezLine     untangle U7b (brief u7b-rez-reads-walk.md rev 1, R6): the Runner's line through the run under way, read by
 *               the Corp's rez model only (rezModel.ts) on its decision view (runner/inRun.ts rezLine)
 *   accessPurse R-D 2a (brief rd-2a-trash-steal-tax.md rev 1, M1): the live access board's purse, read by the access
 *               decision (prompts.ts -> runs.ts accessAnswer; runner/walkWorth.ts accessPurse)
 */

/** What the Corp's rez model reads of the Runner's line (runner/inRun.ts rezLine): the line, its end board, the rig by the
 * walk's index, the credits kept back for unknown ice ahead, and where it breaches (`breachAs`, or none); or the refusal. */
export type RezLine =
  | { refused: string }
  | { refused?: undefined; line: LineStep[]; end: EndBoard; rig: string[]; kept: number; breachAs?: string; noBreach: boolean };
export interface RunnerPorts {
  runWorth(state: GameState, server: string, options: RunOptions): number;
  bestServer(state: GameState, servers: string[], options: RunOptions): { server: string | null; worth: number };
  /** Reader 6 (Tāo Salonga's swap): what the Runner pays to get into `server`, the best line's spends without its breach. */
  entryCost(state: GameState, server: string, options: RunOptions, stop: number): number;
  /** `lost`: grip cards the board lost by chance before it (prompts.ts walkDamage), priced by the walk's damage mark. */
  runRest(state: GameState, memory: RunnerMemory | undefined, wary: boolean, lost?: number): number;
  /** Untangle U7b: the Runner's line through the run under way, for the Corp's rez model only. */
  rezLine(state: GameState, wary: boolean): RezLine;
  /** R-D 2a: the purse a live access board holds (runner/walkWorth.ts accessPurse). */
  accessPurse(state: GameState): BreachPurse;
}
const unset = (name: string) => (): never => {
  throw new Error(`runnerPorts.${name} is not registered: src/ai/runnerAI.ts (which fills it from runner/) has not loaded; import src/ai, not one module alone`);
};
export const runnerPorts: RunnerPorts = { runWorth: unset('runWorth'), bestServer: unset('bestServer'), entryCost: unset('entryCost'), runRest: unset('runRest'), rezLine: unset('rezLine'), accessPurse: unset('accessPurse') };
export const registerRunnerPorts = (ports: RunnerPorts): void => void Object.assign(runnerPorts, ports);
