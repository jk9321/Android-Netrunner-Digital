/**
 * Decision time per side in a batch game (measurement; level-up 4a keep pairs report Corp time per game, RULE-AI-TIME).
 * Each agent's asks (chooseAction, chooseRez, chooseOffTurn) are timed; methods run on the agent itself, so its own
 * nested calls count once. The look-ahead's work and reply samples come from the diagnostics of the tree that plays
 * the Corp under test (corp-losses: both sides' tree; head-to-head H2H=corp: the new tree). Not src/ai/askTiming.ts
 * timedAsk: it runs each ask in a fresh diagnostics sink, which would drop the batch's own hooks (SEARCH_AUDIT's onSearch,
 * the reply tallies head-to-head prints); this chains onto the sink already installed instead.
 */
import type { Agent } from '../src/ai/agent';
import type { Diagnostics } from '../src/ai/diagnostics';

type Side = 'corp' | 'runner';
const ASKS = new Set(['chooseAction', 'chooseRez', 'chooseOffTurn']);

/** A game's decision seconds per side, and the tested Corp's look-ahead work units, decisions, capped decisions and reply samples. */
export interface GameTime { corpS: number; runnerS: number; corpWork: number; corpLookaheads: number; corpCapped: number; corpSamples: number }

/** Hooks `diag` once (chained after any hook already there); `game()` starts a game's clock and returns its agent wrapper and reading. */
export function agentClock(diag: Diagnostics) {
  let t: GameTime = { corpS: 0, runnerS: 0, corpWork: 0, corpLookaheads: 0, corpCapped: 0, corpSamples: 0 };
  const work = diag.onWork;
  diag.onWork = (w, capped, side, ms) => {
    work?.(w, capped, side, ms);
    if (side !== 'corp') return;
    t.corpWork += w;
    t.corpLookaheads++;
    if (capped) t.corpCapped++;
  };
  const samples = diag.onReplySamples;
  diag.onReplySamples = (values, side) => {
    samples?.(values, side);
    // The Corp's reply samples only (a Runner-side reply's carry side 'runner')
    if (side !== 'runner') t.corpSamples += values.length;
  };
  return {
    game() {
      t = { corpS: 0, runnerS: 0, corpWork: 0, corpLookaheads: 0, corpCapped: 0, corpSamples: 0 };
      const timed = <A extends Agent>(side: Side, agent: A): A =>
        new Proxy(agent, {
          get(target, prop) {
            const v = Reflect.get(target, prop, target);
            if (typeof v !== 'function') return v;
            if (!ASKS.has(prop as string)) return v.bind(target);
            return (...args: unknown[]) => {
              const at = performance.now();
              try {
                return v.apply(target, args);
              } finally {
                t[side === 'corp' ? 'corpS' : 'runnerS'] += (performance.now() - at) / 1000;
              }
            };
          },
        });
      const read = (): GameTime => ({ ...t, corpS: Math.round(t.corpS * 100) / 100, runnerS: Math.round(t.runnerS * 100) / 100 });
      return { timed, read };
    },
  };
}
