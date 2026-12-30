import { CardInstance } from '../types/card';
import { GameState, ServerState } from '../types/state';
import { cardDef } from '../cards';
import { nextInt } from '../rng';
import { addLog } from './log';
import { beforeCorpCardUninstalled, findCardAnywhere, noteTrashedFromHand, removeCard, noteArchived } from './helpers';
import { getCardScript } from '../scripts';
import { bumpTurnFlag, TurnFlag } from './cardEffects';
import { activeCards, fireTrigger } from './triggers';
import { interruptPrompt } from './prompts';
import { currentSource, emitSignal, pushRemovedFromGame } from './signals';

type DamageType = 'net' | 'meat' | 'core';

/** The step and data of the question a damage-preventing card (AirbladeX) is asked as damage is dealt; its script answers it. */
export const PREVENT_DAMAGE_STEP = 'prevent_damage';
export type PreventDamageData = { damageType: DamageType; amount: number; byCorp: boolean; then: string; sourceId?: string; sourceCode?: string; asked?: string[] };

/** What happens to the cards a damage trashed, once it resolves (Diviner). */
type DamageFollowUp = (state: GameState, trashed: CardInstance[]) => void;
const FOLLOW_UPS: Record<string, DamageFollowUp> = {};
export function registerDamageFollowUp(id: string, fn: DamageFollowUp): void {
  FOLLOW_UPS[id] = fn;
}

/** The card a damage comes from, for the damage signal; null for none. */
type DamageSource = Pick<CardInstance, 'instanceId' | 'cardCode'> | null;

interface DamageOptions {
  /** A registered follow-up that needs the trashed cards (it runs even if the damage waits on a prevention prompt). */
  then?: string;
  /** No card is asked whether to prevent it (already asked, or it can't be prevented). */
  preventionAsked?: boolean;
  /** Cards already asked whether to prevent this damage (each preventer is asked once, in turn). */
  asked?: string[];
  /** The card whose effect deals it, for the UI; by default the card whose script is resolving (signals.ts withSource). */
  source?: DamageSource;
}

/**
 * Deals damage to the Runner: each point trashes a random card from the
 * grip. Core damage also lowers the Runner's maximum hand size by 1 per
 * point. Taking more damage than the grip holds flatlines the Runner and the
 * Corp wins. Returns the trashed cards.
 *
 * If an installed card can prevent it (AirbladeX), the Runner is asked first
 * (an interrupt, so the prompt goes ahead of any others): the damage then
 * resolves once they answer, and this returns no cards.
 */
export function dealDamage(state: GameState, type: DamageType, amount: number, byCorp = true, options: DamageOptions = {}): CardInstance[] {
  const src = options.source !== undefined ? options.source : currentSource();
  const source: DamageSource = src ? { instanceId: src.instanceId, cardCode: src.cardCode } : null;
  if (amount > 0 && !options.preventionAsked && !state.winner) {
    // The Runner's installed cards, and the Corp's active cards for damage the Corp would do (Prāna Condenser)
    for (const card of [...installedRunnerCards(state), ...(byCorp ? activeCards(state, 'corp') : [])]) {
      const max = getCardScript(card.cardCode)?.canPreventDamage?.(state, card, type, amount) ?? 0;
      if (max <= 0 || options.asked?.includes(card.instanceId)) continue;
      const choices = Array.from({ length: max + 1 }, (_, i) => max - i);
      interruptPrompt(state, {
        kind: 'effect_choice',
        side: cardDef(card).side_code === 'corp' ? 'corp' : 'runner',
        message: `${cardDef(card).title}: prevent how much of ${amount} ${type} damage?`,
        options: choices.map(n => ({ id: String(n), label: n === 0 ? 'Prevent none' : `Prevent ${n}` })),
        source: { cardCode: card.cardCode, instanceId: card.instanceId, step: PREVENT_DAMAGE_STEP, data: { damageType: type, amount, byCorp, then: options.then ?? '', asked: [...(options.asked ?? []), card.instanceId], ...(source && { sourceId: source.instanceId, sourceCode: source.cardCode }) } satisfies PreventDamageData },
      });
      return [];
    }
  }
  const trashed: CardInstance[] = [];
  if (amount > 0) emitSignal(state, { type: 'damage', damageType: type, amount, byCorp, ...(source && { sourceId: source.instanceId, sourceCode: source.cardCode }) });
  if (type === 'core') state.runner.coreDamage += amount;
  for (let i = 0; i < amount; i++) {
    if (state.runner.grip.length === 0) {
      flatline(state);
      break;
    }
    const card = state.runner.grip[nextInt(state.rng, state.runner.grip.length)];
    removeCard(state.runner.grip, card);
    state.runner.heap.push(card);
    trashed.push(card);
  }
  for (const card of trashed) if (cardDef(card).type_code === 'hardware') fireTrigger(state, { type: 'hardware_trashed', card });
  for (const card of trashed) fireTrigger(state, { type: 'runner_card_trashed', card, byCorp, fromGrip: true });
  noteTrashedFromHand(state, trashed);
  const what = trashed.length > 0 ? `, trashing ${trashed.map(c => cardDef(c).title).join(', ')}` : '';
  addLog(state, byCorp ? 'corp' : 'runner', byCorp ? `Corp did ${amount} ${type} damage${what}.` : `Runner suffered ${amount} ${type} damage${what}.`, undefined, amount > 0 ? 'damage' : undefined);
  if (amount > 0 && !state.winner) fireTrigger(state, { type: 'damage_dealt', damage: type, amount, byCorp });
  if (options.then) FOLLOW_UPS[options.then]?.(state, trashed);
  return trashed;
}

/** Deals the rest of a damage after a preventer answered (PREVENT_DAMAGE_STEP); the other preventers are still asked. */
export function resumeDamage(state: GameState, d: PreventDamageData, prevented: number): void {
  // A prompt saved before `asked` existed: no further card is asked, as then
  const asked = d.asked ? { asked: d.asked } : { preventionAsked: true };
  dealDamage(state, d.damageType, d.amount - prevented, d.byCorp, { ...asked, then: d.then || undefined, source: d.sourceId && d.sourceCode ? { instanceId: d.sourceId, cardCode: d.sourceCode } : null });
}

export const dealNetDamage = (state: GameState, amount: number) => dealDamage(state, 'net', amount);
export const dealMeatDamage = (state: GameState, amount: number) => dealDamage(state, 'meat', amount);
export const dealCoreDamage = (state: GameState, amount: number) => dealDamage(state, 'core', amount);

/** The Runner is flatlined: the Corp wins. */
export function flatline(state: GameState): void {
  if (state.winner) return;
  state.winner = 'corp';
  state.winReason = 'Runner flatlined';
  addLog(state, 'system', 'Corp wins: the Runner was flatlined.');
}

/** Gives the Runner tags and fires "whenever the Runner takes a tag" abilities. */
export function giveTags(state: GameState, count: number): void {
  if (count <= 0) return;
  state.runner.tags += count;
  addLog(state, 'corp', `The Runner took ${count} tag(s) (now ${state.runner.tags}).`);
  fireTrigger(state, { type: 'tags_taken', count });
}

/** All installed Runner cards. */
export function installedRunnerCards(state: GameState): CardInstance[] {
  const { programs, hardware, resources } = state.runner.rig;
  return [...programs, ...hardware, ...resources];
}

/**
 * Who trashes a card: the player who carries out the effect or pays the cost (rules 1.14.5a), or the game rules, for a
 * card that goes with its host (1.13.13) or to a newer unique card or console (10.3.1d). No player trashed the last two
 * (official rulings on Storgotic Resonator and Ob Superheavy Logistics).
 */
export type TrashedBy = 'corp' | 'runner' | 'game';

/**
 * Trashes an installed Runner card to the heap, freeing its memory if it is a program. Name `by` wherever the side of
 * the resolving card doesn't tell who trashes: a cost, the game rules, "the Runner trashes" on a Corp card.
 */
export function trashInstalledRunnerCard(state: GameState, card: CardInstance, by: TrashedBy = resolvingSide(state)): void {
  uninstallRunnerCard(state, card, 'heap');
  if (by === 'runner') bumpTurnFlag(state, TurnFlag.runnerTrashedOwnInstalled);
  if (cardDef(card).type_code === 'program') bumpTurnFlag(state, TurnFlag.programsTrashed);
  if (cardDef(card).type_code === 'hardware') fireTrigger(state, { type: 'hardware_trashed', card });
  fireTrigger(state, { type: 'runner_card_trashed', card, byCorp: by === 'corp' });
}

/** The side whose card is resolving, or, with no card resolving, the active player. */
function resolvingSide(state: GameState): 'corp' | 'runner' {
  const src = currentSource();
  return src ? cardDef(src).side_code : state.activePlayer;
}

/** Trashes the Runner programs hosted on a Corp card that is leaving play (Botulus, Tranquilizer: rules 1.13.13) and returns them. */
export function trashHostedOn(state: GameState, host: CardInstance): CardInstance[] {
  const hosted = state.runner.rig.programs.filter(c => host.hostedCardIds.includes(c.instanceId));
  for (const card of hosted) trashInstalledRunnerCard(state, card, 'game');
  host.hostedCardIds = [];
  return hosted;
}

/**
 * Trashes an installed Corp card to Archives (faceup if it was rezzed or faceup).
 * Runner programs hosted on it (Botulus, Tranquilizer) are trashed too.
 */
export function trashInstalledCorpCard(state: GameState, server: ServerState, card: CardInstance): void {
  beforeCorpCardUninstalled(state, card);
  removeCard(server.root, card) || removeCard(server.ice, card);
  for (const hosted of trashHostedOn(state, card)) addLog(state, 'runner', `${cardDef(hosted).title} was trashed along with its host.`);
  card.tokens = {};
  delete card.runnerKnows;
  // Faceup if the Runner could see it (rezzed, or an agenda installed faceup with BANGUN): rules 4.4.6b
  const visible = card.isRezzed || !!card.faceUp;
  card.isRezzed = false;
  delete card.faceUp;
  card.advancementCounters = 0;
  noteArchived(state);
  if (visible) {
    state.corp.archives.faceUp.push(card);
  } else {
    state.corp.archives.faceDown.push(card);
  }
}

/**
 * Takes an installed Runner card out of play to the heap, the grip (Lethe),
 * the top or bottom of the stack (Beta Build, Scapegoat) or out of the game
 * (Malandragem), freeing its memory (rules 3.9.3a). What it hosted is trashed (rules 1.13).
 */
export function uninstallRunnerCard(state: GameState, card: CardInstance, to: 'heap' | 'grip' | 'stackTop' | 'stack' | 'removed'): void {
  const { rig } = state.runner;
  // "When this program is uninstalled, remove it from the game" (Nanuq): wherever it was going
  if (getCardScript(card.cardCode)?.removedWhenUninstalled) to = 'removed';
  if (removeCard(rig.programs, card)) {
    state.runner.memoryUnitsUsed -= cardDef(card).memory_cost || 0;
  } else {
    removeCard(rig.hardware, card) || removeCard(rig.resources, card);
  }
  if (card.hostedOnId) {
    const host = findCardAnywhere(state, card.hostedOnId);
    if (host) host.hostedCardIds = host.hostedCardIds.filter(id => id !== card.instanceId);
    card.hostedOnId = undefined;
  }
  card.tokens = {};
  // It leaves play, so a lasting effect on it ends (rules 1.12.1-2: a new object; Klevetnik)
  delete card.losesAbilitiesThroughCorpTurn;
  if (to === 'heap') state.runner.heap.push(card);
  else if (to === 'grip') state.runner.grip.push(card);
  else if (to === 'stackTop') state.runner.stack.unshift(card);
  else if (to === 'removed') pushRemovedFromGame(state, 'installed', card);
  else state.runner.stack.push(card);
  // Cards hosted faceup on it (Bling, Madani, Detente) go to their owners' discard piles
  for (const hosted of card.hostedCards ?? []) {
    if (cardDef(hosted).side_code === 'corp') {
      state.corp.archives.faceUp.push(hosted);
      noteArchived(state);
    }
    else state.runner.heap.push(hosted);
  }
  card.hostedCards = [];
  // Installed cards hosted on it (GAMEDRAGON™ Pro on an icebreaker) are trashed too
  for (const other of installedRunnerCards(state).filter(c => c.hostedOnId === card.instanceId)) {
    trashInstalledRunnerCard(state, other, 'game');
  }
}
