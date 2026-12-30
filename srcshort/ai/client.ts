import { CardInstance, GameAction, GameState, SideCode } from '../core';
import type { Agent, Difficulty } from './index';
import type { AIRequest, AIResponse } from './worker';
import type { AskTiming } from './askTiming';
import { logReloadEvent } from '../ui/reloadReason';
import { computerStops } from './playout';

type Question = { type: 'action'; state: GameState } | { type: 'rez'; state: GameState; cards: CardInstance[] } | { type: 'offturn'; state: GameState };

/**
 * The game's handle on the computer player: asks a background worker for
 * moves, or (where workers aren't available) computes them in place. The AI
 * code for thinking in place is only downloaded if the worker fails.
 */
export class AIClient {
  private worker: Worker | null = null;
  private local: Promise<Agent> | null = null;
  private nextId = 1;
  private pending = new Map<number, { msg: Question; resolve: (r: AIResponse) => void }>();
  /** Beta builds: what each answered ask cost (askTiming.ts), by the promise the ask returned; read with timingOf. */
  private timings = new WeakMap<Promise<GameAction | null>, AskTiming>();

  constructor(
    private side: SideCode,
    private difficulty: Difficulty
  ) {
    try {
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (e: MessageEvent<AIResponse>) => {
        this.pending.get(e.data.id)?.resolve(e.data);
        this.pending.delete(e.data.id);
      };
      // A worker that fails to load or crashes (or that the browser kills
      // while the tab sits in the background) would leave the AI thinking
      // forever, so answer from the main thread from then on.
      this.worker.onerror = e => {
        console.error('AI worker failed; the computer will think on the main thread', e);
        logReloadEvent(`AI worker failed (${e.message || 'no message'}); the AI moved to the main thread`);
        this.fallBackToLocal();
      };
      this.worker.postMessage({ type: 'init', side, difficulty } satisfies AIRequest);
    } catch {
      this.fallBackToLocal();
    }
  }

  private fallBackToLocal() {
    this.worker?.terminate();
    this.worker = null;
    this.local ??= import('./index').then(ai => {
      return ai.createAgent(this.side, this.difficulty);
    });
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const { msg, resolve } of waiting) {
      this.answerLocally(msg).then(
        r => resolve({ id: 0, ...r }),
        err => resolve({ id: 0, action: null, error: String(err) }),
      );
    }
  }

  private async answerLocally(msg: Question): Promise<Omit<AIResponse, 'id'>> {
    const agent = await this.local!;
    const answer = () => (msg.type === 'action' ? agent.chooseAction(msg.state) : msg.type === 'rez' ? (agent.chooseRez?.(msg.state, msg.cards) ?? null) : (agent.chooseOffTurn?.(msg.state) ?? null));
    // Beta builds measure the ask here too (askTiming.ts, loaded with the AI); main builds drop it
    if (!__BETA_TOOLS__) return { action: answer() };
    const { timedAsk } = await import('./askTiming');
    const { result, timing } = timedAsk(this.side, answer);
    return { action: result, timing };
  }

  private ask(question: Question): Promise<GameAction | null> {
    // Every question is decided on the computer's stops, whatever the person chose (playout.ts computerStops)
    const msg = { ...question, state: computerStops(question.state) } as Question;
    const request = new Promise<AIResponse>(resolve => {
      if (!this.worker) {
        this.answerLocally(msg).then(r => resolve({ id: 0, ...r }), err => resolve({ id: 0, action: null, error: String(err) }));
        return;
      }
      const id = this.nextId++;
      this.pending.set(id, { msg, resolve });
      this.worker.postMessage({ ...msg, id } as AIRequest);
    });
    const answered: Promise<GameAction | null> = request.then(r => {
      if (r.error) throw new Error(r.error);
      if (r.timing) this.timings.set(answered, r.timing);
      return r.action;
    });
    return answered;
  }

  /** Beta builds: what an answered ask cost (the promise chooseAction, chooseRez or chooseOffTurn returned); undefined before it is answered or on main. */
  timingOf(request: Promise<GameAction | null>): AskTiming | undefined {
    return this.timings.get(request);
  }

  chooseAction(state: GameState): Promise<GameAction> {
    return this.ask({ type: 'action', state }) as Promise<GameAction>;
  }

  chooseRez(state: GameState, cards: CardInstance[]): Promise<GameAction | null> {
    return this.ask({ type: 'rez', state, cards });
  }

  chooseOffTurn(state: GameState): Promise<GameAction | null> {
    return this.ask({ type: 'offturn', state });
  }

  dispose() {
    if (this.worker) this.worker.onerror = null;
    this.worker?.terminate();
    this.pending.clear();
  }
}
