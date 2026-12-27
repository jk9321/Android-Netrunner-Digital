import { CardInstance, SideCode } from '../types/card';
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

const PERMANENT_TYPES = new Set(['asset', 'upgrade', 'agenda', 'hardware', 'resource', 'program', 'ice']);

function isPublicBoardPermanent(state: GameState, card: CardInstance): boolean {
  const def = cardDef(card);
  if (!PERMANENT_TYPES.has(def.type_code)) return false;
  if (def.side_code === 'corp') {
    if (state.corp.scoreArea.some(c => c.instanceId === card.instanceId)) return true;
    for (const server of Object.values(state.corp.servers)) {
      for (const c of server.root) if (c.instanceId === card.instanceId) return c.isRezzed || Boolean(c.faceUp);
      for (const c of server.ice) if (c.instanceId === card.instanceId) return c.isRezzed || Boolean(c.faceUp);
    }
    return false;
  }
  const { programs, hardware, resources } = state.runner.rig;
  return (
    programs.some(c => c.instanceId === card.instanceId) ||
    hardware.some(c => c.instanceId === card.instanceId) ||
    resources.some(c => c.instanceId === card.instanceId) ||
    state.runner.scoreArea.some(c => c.instanceId === card.instanceId)
  );
}

function tokenSnapshot(card: CardInstance): string {
  const t = card.tokens;
  return `${card.advancementCounters}:${t.credit ?? 0}:${t.virus ?? 0}:${t.power ?? 0}:${t.agenda ?? 0}`;
}

/** Signals card_fired for a publicly active board permanent (used by passive modifiers like DZMZ Optimizer). */
export function signalCardFired(state: GameState, card: CardInstance): void {
  if (!isPublicBoardPermanent(state, card)) return;
  emitSignal(state, {
    type: 'card_fired',
    side: cardDef(card).side_code,
    cardId: card.instanceId,
    cardCode: card.cardCode,
  });
}

/**
 * Runs a card's script as withSource does. When the card is an identity and the script wrote a log line both sides see
 * (its own words, or a public stand-in for a secret one), signals id_fired. When it is a publicly active permanent on
 * the board and wrote a public log line, changed its own counters, or opened a trigger prompt, signals card_fired.
 */
export function resolveFrom<T>(state: GameState, card: CardInstance, fn: () => T): T {
  const logAt = state.log.length;
  const promptsBefore = state.pendingPrompts.length;
  const publicPerm = isPublicBoardPermanent(state, card);
  const tokensBefore = publicPerm ? tokenSnapshot(card) : '';
  const out = withSource(card, fn);
  signalIdentity(state, card, logAt);
  if (publicPerm) {
    const shown = state.log.length > logAt && state.log.slice(logAt).some(e => !e.secret || e.secret.publicMessage);
    const countersChanged = tokenSnapshot(card) !== tokensBefore;
    const prompted = state.pendingPrompts.length > promptsBefore;
    if (shown || countersChanged || prompted) {
      emitSignal(state, {
        type: 'card_fired',
        side: cardDef(card).side_code,
        cardId: card.instanceId,
        cardCode: card.cardCode,
      });
    }
  }
  return out;
}

/** Signals id_fired if `card` is an identity and a log line both sides see was added after `logAt`. */
export function signalIdentity(state: GameState, card: CardInstance, logAt: number): void {
  if (state.log.length <= logAt) return;
  const def = cardDef(card);
  if (def.type_code !== 'identity') return;
  const shown = state.log.slice(logAt).some(e => !e.secret || e.secret.publicMessage);
  if (shown) emitSignal(state, { type: 'id_fired', side: def.side_code, cardId: card.instanceId, cardCode: card.cardCode });
}

/** Signals cards revealed to both players (rules 1.21.3); `side` is their owner. Writes no log line. */
export function signalReveal(state: GameState, side: SideCode, cards: readonly CardInstance[]): void {
  if (cards.length === 0) return;
  emitSignal(state, { type: 'reveal', side, cards: cards.map(c => ({ id: c.instanceId, code: c.cardCode })) });
}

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
