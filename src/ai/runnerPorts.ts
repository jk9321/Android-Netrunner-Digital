import type { GameState } from '../core';
import type { BreachPurse, RunOptions, RunnerMemory } from './runs';
import type { LineStep } from './walk/traversal';
import type { EndBoard } from './runner/walkWorth';

/**
 * The one seam where prompts.ts and the card entries read the Runner's walk readers (runner/read.ts,
 * runner/inRun.ts), as corpPorts.ts is the Corp owners'. The readers reach prompts.ts (the translator's `simulate`), so
 * a direct import would put runner/ in an import cycle (tests/codeHealth.test.ts). runnerAI.ts fills it once as it
 * loads. An unset port throws; no fallback. Every port reads the walk and never answers undefined
 * (tracker R-140).
 *   runWorth    reader 1: a run's worth on one server (runner/read.ts runWorth); also reader 6, Tāo Salonga's swap
 *   bestServer  reader 1: the best of some servers' worth, the bound exact (runner/read.ts bestServer)
 *   runRest     reader 3: what the rest of the run under way is worth from the board an answer leaves,
 *               on the walk
 *   rezLine     the Runner's line through the run under way on the Corp's decision view
 *               (runner/inRun.ts rezLine); no Corp reader since the old Corp's rez model was deleted
 *   accessPurse the live access board's purse, read by the access
 *               decision (prompts.ts -> runs.ts accessAnswer; runner/walkWorth.ts accessPurse)
 */

/** The Runner's line as runner/inRun.ts rezLine gives it (the old Corp's rez model read it): the line, its end board, the rig by the
 * walk's index, the credits kept back for unknown ice ahead, and where it breaches (`breachAs`, or none); or the refusal. */
export type RezLine =
  | { refused: string }
  | { refused?: undefined; line: LineStep[]; end: EndBoard; rig: string[]; kept: number; breachAs?: string; noBreach: boolean };
export interface RunnerPorts {
  runWorth(state: GameState, server: string, options: RunOptions): number;
  bestServer(state: GameState, servers: string[], options: (server: string) => RunOptions): { server: string | null; worth: number };
  /** `lost`: grip cards the board lost by chance before it (prompts.ts walkDamage), priced by the walk's damage mark. */
  runRest(state: GameState, memory: RunnerMemory | undefined, lost?: number): number;
  /** The Runner's line through the run under way, for the Corp's rez model only. */
  rezLine(state: GameState): RezLine;
  /** The purse a live access board holds (runner/walkWorth.ts accessPurse). */
  accessPurse(state: GameState): BreachPurse;
}
const unset = (name: string) => (): never => {
  throw new Error(`runnerPorts.${name} is not registered: src/ai/runnerAI.ts (which fills it from runner/) has not loaded; import src/ai, not one module alone`);
};
export const runnerPorts: RunnerPorts = { runWorth: unset('runWorth'), bestServer: unset('bestServer'), runRest: unset('runRest'), rezLine: unset('rezLine'), accessPurse: unset('accessPurse') };
export const registerRunnerPorts = (ports: RunnerPorts): void => void Object.assign(runnerPorts, ports);
