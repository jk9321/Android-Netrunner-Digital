import { CardInstance } from '../types/card';
import { GameState } from '../types/state';
import { cardDef } from '../cards';
import { findInstalledCorpCard, removeCard } from '../engine/helpers';
import { installedRunnerCards } from '../engine/damage';
import { charge, chargeableCards, installedIce } from '../engine/cardEffects';
import { endTheRun } from '../engine/runEnd';
import { EffectContext, Subroutine } from './types';
import { corpInstallOptions } from './effects';
import { cardsQuestion } from './steps';

/**
 * Small card-script helpers every set uses. Each set's `helpers.ts` re-exports the ones its cards import, so a new
 * set reuses these instead of copying them (docs/code-map.md).
 */

/** The event's card is this card itself. */
export const isSelf = (ctx: EffectContext, card: CardInstance) => card.instanceId === ctx.card.instanceId;

export const type = (card: CardInstance) => cardDef(card).type_code;

export const keywords = (card: CardInstance) => cardDef(card).keywords ?? '';

/** The card's printed keywords include this word (whole word, any case). */
export const hasKeyword = (card: CardInstance, word: string) => new RegExp(`\\b${word}\\b`, 'i').test(keywords(card));

export const title = (card: CardInstance) => cardDef(card).title;

export const ids = (cards: CardInstance[]) => cards.map(c => c.instanceId);

export const yesNo = (yes: string, no = 'No') => [
  { id: 'yes', label: yes },
  { id: 'no', label: no },
];

/** A run's source naming this card (startRun's `source`). */
export const runSource = (ctx: EffectContext) => ({ cardCode: ctx.card.cardCode, instanceId: ctx.card.instanceId });

// --- Corp side -----------------------------------------------------------------

/** Both Archives piles, faceup first. */
export const archivesCards = (state: GameState) => [...state.corp.archives.faceUp, ...state.corp.archives.faceDown];

/** Every installed Corp card, ice and roots. */
export const installedCorpCards = (state: GameState) => Object.values(state.corp.servers).flatMap(s => [...s.ice, ...s.root]);

/** The server an installed Corp card is in. */
export const serverOf = (state: GameState, card: CardInstance) => findInstalledCorpCard(state, card.instanceId)?.server;

/** A run is in progress against this card's server (not an access outside a run). */
export const runOnServerOf = (state: GameState, card: CardInstance) => {
  const run = state.activeRun;
  return !!run && !run.accessOnly && serverOf(state, card)?.id === run.server;
};

/** Cards from these that could be installed now (with these options). */
export const installable = (state: GameState, cards: CardInstance[], opts: Parameters<typeof corpInstallOptions>[2] = {}) =>
  cards.filter(c => type(c) !== 'operation' && corpInstallOptions(state, c, opts).length > 0);

/** Removes a card from whichever of R&D, HQ or Archives holds it. */
export function takeFromCorpZone(state: GameState, card: CardInstance): void {
  const { rd, hq, archives } = state.corp;
  removeCard(rd, card) || removeCard(hq, card) || removeCard(archives.faceUp, card) || removeCard(archives.faceDown, card);
}

export const isHarmonic = (card: CardInstance) => hasKeyword(card, 'harmonic');

export const rezzedHarmonicIce = (state: GameState) => installedIce(state).filter(c => c.isRezzed && isHarmonic(c));

/** The Runner made a successful run during their last turn. */
export const ranSuccessfullyLastTurn = (state: GameState) => state.runnerLastTurnRuns.some(r => r.successful);

/** The printed "End the run." subroutine. */
export const endTheRunSub: Subroutine = { label: 'End the run.', resolve: ({ state }) => endTheRun(state) };

// --- Runner side ---------------------------------------------------------------

/** This Runner card is installed. */
export const isInstalledRunnerCard = (state: GameState, card: CardInstance) =>
  installedRunnerCards(state).some(c => c.instanceId === card.instanceId);

/** "When your turn begins" on an installed Runner card. */
export const runnerTurnBegins = (fn: (ctx: EffectContext) => void) => (ctx: EffectContext, e: { side: string }) => {
  if (e.side === 'runner' && isInstalledRunnerCard(ctx.state, ctx.card)) fn(ctx);
};

export const isVirusProgram = (card: CardInstance) => type(card) === 'program' && hasKeyword(card, 'virus');

export const isRunEvent = (card: CardInstance) => type(card) === 'event' && hasKeyword(card, 'run');

/**
 * The encounter's paid ability window, where subroutines can be broken (rules 6.9.3b): the encounter's own
 * abilities have resolved (6.9.3a) and no subroutine has started resolving (6.9.3c).
 */
export function inBreakWindow(state: GameState): boolean {
  const encounter = state.activeRun?.encounter;
  return Boolean(encounter && encounter.resolvingIndex === null && state.activeRun?.phase === 'encounter_ice' && !encounter.onEncounterPending);
}

/** Indices of the encountered ice's subroutines not yet broken. */
export const unbrokenIndices = (state: GameState) => (state.activeRun?.encounter?.broken ?? []).flatMap((b, i) => (b ? [] : [i]));

/** Every subroutine of the encountered ice is broken, all by this breaker. */
export function brokeAllWith(state: GameState, breaker: CardInstance): boolean {
  const encounter = state.activeRun?.encounter;
  return !!encounter && encounter.broken.every(Boolean) && Object.values(encounter.brokenBy ?? {}).every(id => id === breaker.instanceId);
}

/** "Charge 1 of your installed cards": the Runner chooses among those with a power counter (rules 10.10.2). */
export const chargeQuestion = (state: GameState, label: string, optional: boolean) => {
  const targets = chargeableCards(state);
  return targets.length > 0 ? cardsQuestion('runner', `${label}: ${optional ? 'you may ' : ''}charge 1 of your installed cards.`, ids(targets), optional ? 0 : 1, 1) : null;
};

/** Charges the card the Runner chose in a chargeQuestion. */
export const chargeChosen = (state: GameState, chosen: string[], label: string) => {
  const card = chargeableCards(state).find(c => c.instanceId === chosen[0]);
  if (card) charge(state, card, label);
};
