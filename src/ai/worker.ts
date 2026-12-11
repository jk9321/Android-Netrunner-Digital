/// <reference lib="webworker" />
import { Agent, Difficulty, createAgent } from './index';
import { CardInstance, GameAction, GameState, SideCode } from '../core';
import { AskTiming, timedAsk } from './askTiming';

/**
 * Runs the computer player off the main thread, so the board stays
 * responsive while the Hard AI thinks. One worker serves one game.
 */
export type AIRequest =
  | { type: 'init'; side: SideCode; difficulty: Difficulty }
  | { type: 'action'; id: number; state: GameState }
  | { type: 'rez'; id: number; state: GameState; cards: CardInstance[] }
  | { type: 'offturn'; id: number; state: GameState };

/** `timing`: beta builds only, what the ask cost (askTiming.ts), for the timing readout. */
export type AIResponse = { id: number; action: GameAction | null; error?: string; timing?: AskTiming };

let agent: Agent | null = null;

/** The agent's answer to one question. */
function answer(agent: Agent, msg: Exclude<AIRequest, { type: 'init' }>): GameAction | null {
  if (msg.type === 'action') return agent.chooseAction(msg.state);
  if (msg.type === 'rez') return agent.chooseRez?.(msg.state, msg.cards) ?? null;
  return agent.chooseOffTurn?.(msg.state) ?? null;
}

self.onmessage = (event: MessageEvent<AIRequest>) => {
  const msg = event.data;
  if (msg.type === 'init') {
    agent = createAgent(msg.side, msg.difficulty);
    return;
  }
  try {
    const a = agent;
    if (!a) throw new Error('AI worker not initialised');
    // Beta builds measure the ask (askTiming.ts); __BETA_TOOLS__ is false elsewhere, so main builds drop it
    let response: AIResponse;
    if (__BETA_TOOLS__) {
      const { result, timing } = timedAsk(a.side, () => answer(a, msg));
      response = { id: msg.id, action: result, timing };
    } else response = { id: msg.id, action: answer(a, msg) };
    (self as unknown as Worker).postMessage(response);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id: msg.id, action: null, error: String(err) } satisfies AIResponse);
  }
};
