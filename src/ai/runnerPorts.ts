import type { GameState } from '../core';
import type { RunOptions, RunnerMemory } from './runs';

/**
 * R-C1 W2 commit 2: the one seam where prompts.ts and the card entries read the Runner's walk readers (runner/read.ts,
 * runner/inRun.ts), as corpPorts.ts is the Corp owners'. The readers reach prompts.ts (the translator's `simulate`), so
 * a direct import would put runner/ in an import cycle (tests/codeHealth.test.ts). runnerAI.ts fills it once as it
 * loads. An unset port throws; no fallback. Each port reads the walk or the fenced path through the caller table
 * (runner/callers.ts walkReads), so the caller here never chooses.
 *   runWorth    reader 1: a run's worth on one server (runner/read.ts runWorth)
 *   bestServer  reader 1: the best of some servers' worth, the bound exact (runner/read.ts bestServer)
 *   entryCost   reader 6: the cost part of reader 1's line (runner/read.ts entryCost); undefined on the fenced path
 *   runRest     reader 3 (Rev 1 S4a, M1): what the rest of the run under way is worth from the board an answer leaves,
 *               on the walk; undefined on the fenced path (the caller keeps today's term)
 */
export interface RunnerPorts {
  runWorth(state: GameState, server: string, options: RunOptions): number;
  bestServer(state: GameState, servers: string[], options: RunOptions): { server: string | null; worth: number };
  /** Reader 6 (Tāo Salonga's swap): what the Runner pays to get into `server`, the best line's spends without its breach. */
  entryCost(state: GameState, server: string, options: RunOptions, stop: number): number | undefined;
  /** `lost`: grip cards the board lost by chance before it (prompts.ts walkDamage), priced by the walk's damage mark. */
  runRest(state: GameState, memory: RunnerMemory | undefined, wary: boolean, lost?: number): number | undefined;
}
const unset = (name: string) => (): never => {
  throw new Error(`runnerPorts.${name} is not registered: src/ai/runnerAI.ts (which fills it from runner/) has not loaded; import src/ai, not one module alone`);
};
export const runnerPorts: RunnerPorts = { runWorth: unset('runWorth'), bestServer: unset('bestServer'), entryCost: unset('entryCost'), runRest: unset('runRest') };
export const registerRunnerPorts = (ports: RunnerPorts): void => void Object.assign(runnerPorts, ports);
