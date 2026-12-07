import { UseAbilityAction } from '../../types/actions';
import { GameState } from '../../types/state';
import { cardDef } from '../../cards';
import { getCardScript } from '../../scripts';
import { addLog } from '../log';
import { illegal, requireActionPhase, requireClicks } from '../helpers';
import { activeCards, fireTrigger, runEventCards } from '../triggers';
import { CardInstance, SideCode } from '../../types/card';
import { CardAbility, PaymentPurpose } from '../../scripts/types';
import { effectResolved, effectResolving } from '../uncommitted';
import { availableCredits, bumpTurnFlag, counters, removeCounters, removeFromGame, spendCredits, trashInstalledCard, turnFlag, TurnFlag, whenSettled } from '../cardEffects';
import { signalIdentity, withSource } from '../signals';

/** Turn-flag key for a "once per turn" ability. */
export function abilityUsedKey(instanceId: string, index: number): string {
  return `ability:${instanceId}:${index}`;
}

type AbilityZone = 'active' | 'archives' | 'runnerScoreArea' | 'hq' | 'run';

/**
 * Cards whose abilities `side` might use: its active cards, the Corp's
 * cards in Archives (Petty Cash) and agendas in the Runner's score area
 * (Next Big Thing), and the other side's cards with "any player" abilities (Detente).
 */
export function abilitySources(state: GameState, side: SideCode): { card: CardInstance; where: AbilityZone }[] {
  const has = (card: CardInstance, test: (a: CardAbility) => boolean) => (getCardScript(card.cardCode)?.abilities ?? []).some(test);
  const sources: { card: CardInstance; where: AbilityZone }[] = activeCards(state, side).map(card => ({ card, where: 'active' }));
  const other: SideCode = side === 'corp' ? 'runner' : 'corp';
  for (const card of activeCards(state, other)) if (has(card, a => !!a.anyPlayer)) sources.push({ card, where: 'active' });
  if (side === 'corp') {
    const { faceUp, faceDown } = state.corp.archives;
    for (const card of [...faceUp, ...faceDown]) if (has(card, a => !!a.fromArchives)) sources.push({ card, where: 'archives' });
    for (const card of state.runner.scoreArea) if (has(card, a => !!a.fromRunnerScoreArea)) sources.push({ card, where: 'runnerScoreArea' });
    for (const card of state.corp.hq) if (has(card, a => !!a.fromHQ)) sources.push({ card, where: 'hq' });
  } else {
    // The run event whose run is in progress (Spree)
    for (const card of runEventCards(state)) if (has(card, a => !!a.fromRun)) sources.push({ card, where: 'run' });
  }
  return sources;
}

/** Can this ability be used from where its card is, by its controller (own) or the other player? */
export function abilityUsableFrom(ability: CardAbility, where: AbilityZone, own: boolean): boolean {
  if (where === 'archives') return !!ability.fromArchives;
  if (ability.fromArchives) return false;
  if (where === 'run') return !!ability.fromRun;
  if (ability.fromRun) return false;
  if (where === 'hq') return !!ability.fromHQ;
  if (ability.fromHQ) return false;
  if (where === 'runnerScoreArea') return !!ability.fromRunnerScoreArea;
  if (ability.runnerScoreAreaOnly) return false;
  return own || !!ability.anyPlayer;
}

/**
 * Uses an ability on an active card. Click abilities follow the timing of
 * click actions (controller's action phase, not during a run); other paid
 * abilities can be used whenever the controller could act.
 */
export function useAbility(state: GameState, action: UseAbilityAction): void {
  const source = abilitySources(state, action.player).find(s => s.card.instanceId === action.cardInstanceId);
  if (!source) illegal('That card is not active');
  const card = source.card;
  const ability = getCardScript(card.cardCode)?.abilities?.[action.abilityIndex];
  if (!ability || !abilityUsableFrom(ability, source.where, cardDef(card).side_code === action.player)) illegal('No such ability');
  const side = action.player;
  const ctx = { state, card, side };
  const title = cardDef(card).title;

  const clicks = ability.clicks ?? 0;
  if (clicks > 0) {
    requireActionPhase(state, side);
    requireClicks(state, side, clicks);
  }
  const key = abilityUsedKey(card.instanceId, action.abilityIndex);
  if (ability.oncePerTurn && turnFlag(state, key) > 0) illegal(`${title}: once per turn`);
  const credits = ability.credits ?? 0;
  const kind = side === 'runner' ? cardDef(card).type_code : undefined;
  const own: PaymentPurpose | undefined = kind === 'program' ? { kind: 'program', card } : kind === 'hardware' ? { kind: 'hardware', card } : undefined;
  const purpose: PaymentPurpose | undefined = ability.stealthOnly ? { kind: 'stealth', for: own } : own;
  if (availableCredits(state, side, purpose) < credits) illegal(ability.stealthOnly ? `Need ${credits} credits from stealth cards` : `Need ${credits} credits`);
  if (ability.counters && counters(card, ability.counters.type) < ability.counters.count) {
    illegal(`${title} needs ${ability.counters.count} ${ability.counters.type} counter(s)`);
  }
  const reason = ability.canUse?.(ctx);
  if (reason) illegal(reason);

  state[side].clicks -= clicks;
  spendCredits(state, side, credits, purpose);
  if (ability.counters) removeCounters(card, ability.counters.type, ability.counters.count);
  if (ability.oncePerTurn) state.turnFlags[key] = 1;
  const logAt = state.log.length;
  addLog(state, side, `${side === 'corp' ? 'Corp' : 'Runner'} used ${title}: ${ability.label}`, card.cardCode);

  effectResolving(state);
  withSource(card, () => ability.resolve(ctx));
  signalIdentity(state, card, logAt);
  effectResolved(state);
  if (ability.trashSelf) {
    trashInstalledCard(state, card);
    if (side === 'runner') bumpTurnFlag(state, TurnFlag.runnerTrashedOwnInstalled);
  }
  if (ability.removeSelfFromGame) removeFromGame(state, card);
  fireTrigger(state, { type: 'ability_used', card, clicks });
  // Nuvem SA: "whenever you finish resolving ... an action on an expendable card"
  if (clicks > 0 && side === 'corp' && /\bexpendable\b/i.test(cardDef(card).keywords ?? '')) {
    whenSettled(state, { type: 'expendable_action_finished', cardId: card.instanceId });
  }
}
