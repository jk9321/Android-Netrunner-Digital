import type { CardInstance, GameAction, GameState } from '../core';
import type { RunOptions, RunnerMemory } from './runs';
import type { BreachPurse } from './accessPrices';

/**
 * The one seam where prompts.ts and the card entries read the Runner's walk readers (runner/read.ts,
 * runner/inRun.ts), as corpPorts.ts is the Corp owners'. The readers reach prompts.ts (the translator's `simulate`), so
 * a direct import would put runner/ in an import cycle (tests/codeHealth.test.ts). runnerAI.ts fills it once as it
 * loads. An unset port throws; no fallback. Every port reads the walk and never answers undefined.
 *   runWorth    reader 1: a run's worth on one server (runner/read.ts runWorth); also reader 6, Tāo Salonga's swap
 *   bestServer  reader 1: the best of some servers' worth, the bound exact (runner/read.ts bestServer)
 *   runRest     reader 3: what the rest of the run under way is worth from the board an answer leaves,
 *               on the walk
 *   accessPurse the live access board's purse, read by the access
 *               decision (prompts.ts -> breachWorth.ts accessAnswer; runner/walkWorth.ts accessPurse)
 *   landingAnswers a search's answers that wait for no later turn (landingTurn.ts), read by the generic prompt answer
 *   stopperDenial a rezzed run stopper's trash in the Runner's view (stopperDenial.ts), read by evaluate.ts corpCardValue
 */

export interface RunnerPorts {
  runWorth(state: GameState, server: string, options: RunOptions): number;
  bestServer(state: GameState, servers: string[], options: (server: string) => RunOptions): { server: string | null; worth: number };
  /** `lost`: grip cards the board lost by chance before it (promptOutcome.ts walkDamage), priced by the walk's damage mark. */
  runRest(state: GameState, memory: RunnerMemory | undefined, lost?: number): number;
  /** The purse a live access board holds (runner/walkWorth.ts accessPurse). */
  accessPurse(state: GameState): BreachPurse;
  /** The answers to a search that fetch no program before a turn that uses it (landingTurn.ts), as a filter. */
  landingAnswers(state: GameState, memory: RunnerMemory | undefined): ((a: GameAction) => boolean) | undefined;
  /** The runs a rezzed run stopper denies the Runner, its worth trashed; undefined: the card's own worth stands. */
  stopperDenial(state: GameState, card: CardInstance): number | undefined;
}
const unset = (name: string) => (): never => {
  throw new Error(`runnerPorts.${name} is not registered: src/ai/runnerAI.ts (which fills it from runner/) has not loaded; import src/ai, not one module alone`);
};
export const runnerPorts: RunnerPorts = { runWorth: unset('runWorth'), bestServer: unset('bestServer'), runRest: unset('runRest'), accessPurse: unset('accessPurse'), landingAnswers: unset('landingAnswers'), stopperDenial: unset('stopperDenial') };
export const registerRunnerPorts = (ports: RunnerPorts): void => void Object.assign(runnerPorts, ports);
