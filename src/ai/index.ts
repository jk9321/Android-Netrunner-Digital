import { GameState, SideCode } from '../core';
import { Agent } from './agent';
import { HeuristicCorpAI } from './corpAI';
import { HeuristicRunnerAI } from './runnerAI';
import { GameRunner } from './playout';
import { SimpleCorpAI } from './simpleCorp';
import { plan } from './pricing';
import { setOraclePlayout } from './oracle';
import './corpPortOwners'; // the one corpPorts registration

// plan.oracle.safestRemote's play-out (measurement only): the batch Runner (HeuristicRunnerAI, its planner on) against the
// rule-based Corp. Registered here, the AI's entry, so no module in the agents' imports builds an agent at
// load; oracle.ts throws if an oracle switch is on and nothing registered it (tests/loadOrder.test.ts).
setOraclePlayout(start => new GameRunner(start, { corp: new HeuristicCorpAI({ planner: false }), runner: new HeuristicRunnerAI({}) }, true));

export type { Agent } from './agent';
export { HeuristicCorpAI } from './corpAI';
export { HeuristicRunnerAI } from './runnerAI';
export { GameRunner } from './playout';

/**
 * The one level, Normal: the rule-based AI and its turn planner. The old Hard level (a Monte Carlo look-ahead) is
 * deleted; a saved game or link that names it opens as Normal (ui/savedGame.ts, ui/gameStart.ts), and a script that asks
 * for it throws rather than silently play Normal.
 */
export type Difficulty = 'normal';

export function createAgent(side: SideCode, difficulty: Difficulty = 'normal'): Agent {
  if (difficulty !== 'normal') throw new Error(`no AI level ${String(difficulty)}: Normal is the only one`);
  if (side === 'runner') return new HeuristicRunnerAI();
  return plan().simpleCorp ? new SimpleCorpAI() : new HeuristicCorpAI();
}

export interface AIGameResult {
  state: GameState;
  steps: number;
}

/** Plays a game with the computer on both sides (tests and balancing). */
export function playAIGame(
  start: GameState,
  maxSteps = 3000,
  maxTurns = 80,
  agents: Record<SideCode, Agent> = { corp: createAgent('corp'), runner: createAgent('runner') }
): AIGameResult {
  const runner = new GameRunner(start, agents);
  let steps = 0;
  while (steps < maxSteps && runner.state.turnNumber <= maxTurns && runner.step()) steps++;
  return { state: runner.state, steps };
}
