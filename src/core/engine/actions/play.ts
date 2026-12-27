import { PlayOperationOrEventAction } from '../../types/actions';
import { CardInstance, SideCode } from '../../types/card';
import { GameState } from '../../types/state';
import { cardDef, hasKeyword } from '../../cards';
import { getCardScript } from '../../scripts';
import { NotImplementedError } from '../errors';
import { addLog } from '../log';
import { illegal, removeCard, requireActionPhase, requireClicks } from '../helpers';
import { runnerHandZone } from './install';
import { availableCredits, bumpTurnFlag, spendCredits, TurnFlag, whenSettled } from '../cardEffects';
import { activeCards, fireTrigger } from '../triggers';
import { effectResolved, effectResolving } from '../uncommitted';
import { emitSignal, pushRemovedFromGame, signalCardFired, withSource } from '../signals';

/**
 * Basic action: spend a click and the play cost, move the card to the
 * discard pile (face up), then resolve its scripted effect.
 */
export function playOperationOrEvent(state: GameState, action: PlayOperationOrEventAction): void {
  const side = action.player;
  requireActionPhase(state, side);
  const card = playableCard(state, side, action.cardInstanceId);
  const extra = playExtraClicks(state, side, card);
  requireClicks(state, side, 1 + extra);
  const zone = side === 'corp' ? state.corp.hq : runnerHandZone(state, card.instanceId)!;
  const blocker = playBlocker(state, side, card, true);
  if (blocker) illegal(blocker);
  state[side].clicks -= 1 + extra;
  playCardFrom(state, side, card, zone, { fromHand: true, clicksSpent: 1 + extra, byPlayAction: true });
}

/**
 * A double's "as an additional cost to play this, spend [click]", less any discount (Synchrocyclotron). It is paid
 * however the card is played, by the basic action or by another card's effect (rules 1.16.10, 1.16.10b).
 */
export function playExtraClicks(state: GameState, side: SideCode, card: CardInstance): number {
  return Math.max(0, (getCardScript(card.cardCode)?.extraClicks ?? 0) - playClickDiscount(state, side, card));
}

/** Clicks off a double's play action (Synchrocyclotron). */
function playClickDiscount(state: GameState, side: SideCode, card: CardInstance): number {
  return activeCards(state, side).reduce((n, c) => n + (getCardScript(c.cardCode)?.modifiers?.playClickDiscount?.(state, c, card) ?? 0), 0);
}

/** An operation's or event's play cost right now (Tailgate: 1 less for each ice protecting HQ). */
export function playCost(state: GameState, card: CardInstance): number {
  let cost = (cardDef(card).cost || 0) + (getCardScript(card.cardCode)?.playCostModifier?.(state, card) ?? 0);
  for (const c of activeCards(state)) cost += getCardScript(c.cardCode)?.modifiers?.playCost?.(state, c, card) ?? 0;
  return Math.max(0, cost);
}

function playableCard(state: GameState, side: SideCode, instanceId: string): CardInstance {
  const zone = side === 'corp' ? state.corp.hq : runnerHandZone(state, instanceId);
  const card = zone?.find(c => c.instanceId === instanceId);
  if (!card) illegal(side === 'corp' ? 'Card not in HQ' : 'Card not in Grip');
  return card;
}

/** Is this a lockdown operation (rules 3.5.1c)? */
export const isLockdown = (card: CardInstance) => hasKeyword(card, 'lockdown');

/** Why this operation or event can't be played now (type, script, restrictions, cost), or null. */
export function playBlocker(state: GameState, side: SideCode, card: CardInstance, fromHand: boolean, byPlayAction = false): string | null {
  const def = cardDef(card);
  const playable = side === 'corp' ? 'operation' : 'event';
  if (def.type_code !== playable) return `Only ${playable}s can be played`;
  const script = getCardScript(card.cardCode);
  if (!script?.onPlay) throw new NotImplementedError(`${def.title} (card effect)`);
  // "Play only if there is no active lockdown" (rules 3.5.1c)
  if (isLockdown(card) && state.corp.lockdown) return 'There is already an active lockdown';
  const restriction = script.canPlay?.({ state, card, side, playedFromHand: fromHand });
  if (restriction) return restriction;
  const cost = playCost(state, card);
  if (availableCredits(state, side, { kind: 'play', card }) < cost) return `Need ${cost} credits to play ${def.title}`;
  // Played by another card's effect, a double still needs its extra click (rules 1.16.10b); the play action
  // checks and spends it with its own click
  const extra = byPlayAction ? 0 : playExtraClicks(state, side, card);
  if (state[side].clicks < extra) return `Need ${'[click]'.repeat(extra)} to play ${def.title}`;
  return null;
}

interface PlayOptions {
  /** Played from HQ or the grip (Petty Cash gains a click otherwise). */
  fromHand: boolean;
  /** Clicks the play action spent, for the log. */
  clicksSpent?: number;
  /** Played by the basic action, which has already spent its clicks; any other play spends a double's extra click here. */
  byPlayAction?: boolean;
  /** "After it resolves, remove it from the game" (Petty Cash, Plutus). */
  removeAfter?: boolean;
}

/**
 * Plays an operation or event from any zone: pays its play cost, moves it to
 * the discard pile and resolves it. Clicks are the caller's business.
 */
export function playCardFrom(state: GameState, side: SideCode, card: CardInstance, zone: CardInstance[], options: PlayOptions): void {
  const blocker = playBlocker(state, side, card, options.fromHand, options.byPlayAction);
  if (blocker) illegal(blocker);
  const def = cardDef(card);
  const script = getCardScript(card.cardCode)!;
  const cost = playCost(state, card);
  // Additional costs are paid with the regular cost (rules 1.16.10b)
  const clickDiscounters =
    !options.byPlayAction && (script.extraClicks ?? 0) > 0
      ? activeCards(state, side).filter(c => (getCardScript(c.cardCode)?.modifiers?.playClickDiscount?.(state, c, card) ?? 0) > 0)
      : [];
  const extra = options.byPlayAction ? 0 : playExtraClicks(state, side, card);
  state[side].clicks -= extra;
  for (const c of clickDiscounters) signalCardFired(state, c);
  spendCredits(state, side, cost, { kind: 'play', card });
  removeCard(zone, card);
  card.isRezzed = true;
  // A lockdown stays in the play area, active, until the Corp's next turn begins (rules 3.5.1c). Other cards wait in
  // the discard pile while they resolve; an operation counts as added to Archives only once it has resolved and is
  // still there (rules 8.6.1, 8.6.7g: fireSettled's operation_finished), not if it was removed from the game or moved
  if (side === 'corp' && isLockdown(card)) state.corp.lockdown = card;
  else if (side === 'corp') state.corp.archives.faceUp.push(card);
  else state.runner.heap.push(card);

  const clicksSpent = options.clicksSpent ?? extra;
  const clicks = clicksSpent ? `${'[click]'.repeat(clicksSpent)} and ` : '';
  addLog(state, side, `${side === 'corp' ? 'Corp' : 'Runner'} spent ${clicks}${cost} [credit] to play ${def.title}.`, card.cardCode);
  emitSignal(state, { type: 'play', side, cardId: card.instanceId, cardCode: card.cardCode, fromHand: options.fromHand });
  if (side === 'corp') {
    bumpTurnFlag(state, TurnFlag.operationsPlayed);
    if (hasKeyword(card, 'double')) bumpTurnFlag(state, TurnFlag.doublesPlayed);
    if (hasKeyword(card, 'mandate')) bumpTurnFlag(state, TurnFlag.mandatesPlayed);
    fireTrigger(state, { type: 'operation_played', card });
  } else {
    fireTrigger(state, { type: 'event_played', card });
  }
  const outsideRun = !state.activeRun;
  effectResolving(state);
  withSource(card, () => script.onPlay!({ state, card, side, playedFromHand: options.fromHand }));
  effectResolved(state);
  // Nuvem SA: "whenever you finish resolving an operation", once its decisions are made
  if (side === 'corp') whenSettled(state, { type: 'operation_finished', cardId: card.instanceId });
  else whenSettled(state, { type: 'event_finished', cardId: card.instanceId, outsideRun });
  if (script.terminal) endActionPhase(state, side, def.title);
  if (options.removeAfter) {
    const pile = side === 'corp' ? state.corp.archives.faceUp : state.runner.heap;
    if (removeCard(pile, card)) {
      pushRemovedFromGame(state, 'discard', card);
      addLog(state, side, `${def.title} was removed from the game.`);
    }
  }
}

/**
 * A terminal card ends its player's action phase once it resolves (rules
 * 5.4.3): with no clicks left they can take no more actions, and the turn
 * goes on to the discard phase when they end it. Outside the action phase it does nothing (5.4.4).
 */
function endActionPhase(state: GameState, side: SideCode, sourceTitle: string): void {
  if (state.activePlayer !== side || state.turnStep) return;
  if (state[side].clicks > 0) addLog(state, side, `${side === 'corp' ? 'Corp' : 'Runner'}'s action phase ends (${sourceTitle}).`);
  state[side].clicks = 0;
}
