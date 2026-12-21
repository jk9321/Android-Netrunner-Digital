import { GameState, SideCode } from '../core';
import { Agent } from './agent';
import { HeuristicCorpAI } from './corpAI';
import { HeuristicRunnerAI } from './runnerAI';
import { GameRunner } from './playout';
import { SimpleCorpAI } from './simpleCorp';
import { plan } from './pricing';
import { setOraclePlayout } from './oracle';
import './corpPortOwners'; // the one corpPorts registration
import { setReplyAgents } from './runnerReply';

/** The Corp createAgent gives (plan.simpleCorp: the clean-sheet Corp, else the old one), `lookAhead` off in its playouts. */
const corpAgent = (lookAhead: boolean): Agent => (plan().simpleCorp ? new SimpleCorpAI({ search: lookAhead }) : new HeuristicCorpAI({ planner: lookAhead }));

// plan.oracle.safestRemote's play-out (measurement only): the batch Runner (HeuristicRunnerAI, its planner on) against the
// Corp createAgent gives, in its rules mode. Registered here, the AI's entry, so no module in the agents' imports builds an
// agent at load; oracle.ts throws if an oracle switch is on and nothing registered it (tests/loadOrder.test.ts).
setOraclePlayout(start => new GameRunner(start, { corp: corpAgent(false), runner: new HeuristicRunnerAI({}) }, true));

// The agents a Corp look-ahead's Runner-reply sample plays (runnerReply.ts imports no agent): the Corp createAgent gives, in
// its rules mode, and the Runner, planners off; chosen per sample, so the switch is read at play time.
setReplyAgents({ corp: () => corpAgent(false), runner: () => new HeuristicRunnerAI({ planner: false }) });

export type { Agent } from './agent';
export { HeuristicCorpAI } from './corpAI';
export { HeuristicRunnerAI } from './runnerAI';
export { SimpleCorpAI } from './simpleCorp';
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
  return corpAgent(true);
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
