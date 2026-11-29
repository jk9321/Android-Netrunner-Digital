import { type GameState, activePrompt, getLegalActions } from '../../src/core';
import type { Agent } from '../../src/ai/agent';

/**
 * R-C1 W2: `agent`, except that in a run with no prompt open it plays CONTINUE_RUN whenever that is legal. A pin about
 * what happens at the access (or at a prompt further in) asks for the run to get there; the walk (the agent's own path)
 * may jack out of a run it prices at nothing.
 */
export function continuing(agent: Agent): Agent {
  return new Proxy(agent, {
    get(t, p) {
      if (p === 'chooseAction') return (s: GameState) => (s.activeRun && !activePrompt(s) && getLegalActions(s, 'runner').find(a => a.type === 'CONTINUE_RUN')) || agent.chooseAction(s);
      const v = (t as unknown as Record<string | symbol, unknown>)[p];
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
}
