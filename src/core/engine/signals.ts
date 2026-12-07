import { CardInstance } from '../types/card';
import { GameSignal, GameState, RemovedFrom, SignalEntry } from '../types/state';
import { cardDef } from '../cards';
import { shuffleInPlace } from '../rng';

/** How many signals a state keeps: enough for every action between two views a client gets; small, as the AI copies states. */
export const SIGNALS_KEPT = 24;

/**
 * Records a discrete event for the UI (GameState.signals). Never logs and never changes the game: callers write their
 * own log line. Entries are frozen because executeAction shares them between states, like log entries.
 */
export function emitSignal(state: GameState, signal: GameSignal): void {
  const list = (state.signals ??= []);
  const seq = (list.length > 0 ? list[list.length - 1].seq : 0) + 1;
  list.push(Object.freeze({ ...signal, seq }) as SignalEntry);
  if (list.length > SIGNALS_KEPT) list.splice(0, list.length - SIGNALS_KEPT);
}

/** Signals `next` has that `prev` had not (none across games, or going back to an earlier state). */
export function newSignals(prev: GameState, next: GameState): SignalEntry[] {
  const list = next.signals;
  if (!list || list.length === 0 || prev.id !== next.id) return [];
  const prevList = prev.signals;
  const seen = prevList && prevList.length > 0 ? prevList[prevList.length - 1].seq : 0;
  return list.filter(s => s.seq > seen);
}

// --- The card whose effect is resolving ---------------------------------------------------------
// The engine runs a card's script (a subroutine, a played event, an ability, a trigger, a prompt answer) inside
// withSource, so a signal the script causes (damage) can name the card without every script passing it.

const sources: CardInstance[] = [];

/** Runs `fn` with `card` as the source of the effects it causes. */
export function withSource<T>(card: CardInstance, fn: () => T): T {
  sources.push(card);
  try {
    return fn();
  } finally {
    sources.pop();
  }
}

/** The card whose script is resolving now, if any. */
export const currentSource = (): CardInstance | undefined => sources[sources.length - 1];

/**
 * Puts a card in the removed-from-game zone (rules 4.9.6) and signals it. The caller has already taken it out of
 * `from`; every card going out of the game goes through here so the UI always sees it go.
 */
export function pushRemovedFromGame(state: GameState, from: RemovedFrom, ...cards: CardInstance[]): void {
  for (const card of cards) {
    state.removedFromGame.push(card);
    emitSignal(state, { type: 'rfg', side: cardDef(card).side_code, cardId: card.instanceId, from });
  }
}

/**
 * "Instead of breaching the attacked server, breach another (or none)" (rules 6.9.5): the one place a run's breach is
 * replaced. The breach_replace signal is sent when the breach happens (actions/run.ts continueAccess).
 */
export function replaceBreach(state: GameState, to: 'hq' | 'rd' | 'archives' | 'none'): void {
  if (state.activeRun) state.activeRun.breachInstead = to;
}

/** Shuffles the stack (signalled). R&D's shuffle is rdKnowledge.ts shuffleRD, which signals too. */
export function shuffleRunnerStack(state: GameState): void {
  shuffleInPlace(state.rng, state.runner.stack);
  emitSignal(state, { type: 'shuffle', side: 'runner' });
}
