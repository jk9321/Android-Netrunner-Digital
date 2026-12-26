import { CardInstance, GameState, cardDef, getCardScript } from '../../core';
import { pointsToWin } from '../../core/engine/helpers';
import { isTrap } from '../serverOdds';
import { CARDS, countsIcedRootsOf, placesCountersOf, returnsOnScoreOf } from '../cards';
import { isAgenda, typeOf } from './kinds';

/**
 * The Corp's starting decklist: every Corp card made at setup sits in one of these zones all game (a played operation goes
 * to Archives as it is played, or to the play area as a lockdown), so a count over them never changes mid-game.
 */
export function startingCorpCards(s: GameState): CardInstance[] {
  const corp = s.corp;
  const installed = Object.values(corp.servers).flatMap(v => [...v.ice, ...v.root]);
  const away = [...s.runner.scoreArea, ...s.removedFromGame, ...(s.setAside ?? []), ...installed.flatMap(c => c.hostedCards ?? [])].filter(c => cardDef(c).side_code === 'corp');
  return [...corp.hq, ...corp.rd, ...corp.archives.faceUp, ...corp.archives.faceDown, ...installed, ...corp.scoreArea, ...(corp.lockdown ? [corp.lockdown] : []), ...away];
}

/** A card whose payoff places advancement counters by the full remotes (Flood the Market: countsIcedRoots with placesCounters). */
export const scoresOffFullRemotes = (code: string): boolean => countsIcedRootsOf(code) && !!placesCountersOf(code);

/**
 * The wide plan's two deck facts (Jeff's deck trait rule), read from the starting decklist like every trait:
 * the deck scores off full remotes (`copies` copies of a scoresOffFullRemotes card, an identity that takes a card
 * back from Archives on each score counting as 3 while the deck holds one), and three scores win it (three of its
 * lowest-point agenda reach the Corp's winning score: every agenda a three-pointer at 7).
 */
function widePlanDeck(s: GameState, copies: number): boolean {
  const cards = startingCorpCards(s);
  const payoffs = cards.filter(c => scoresOffFullRemotes(c.cardCode)).length;
  if (!payoffs || payoffs + (returnsOnScoreOf(s.corp.identity.cardCode) ? 3 : 0) < copies) return false;
  const points = cards.filter(isAgenda).map(c => cardDef(c).agenda_points ?? 0);
  return points.length > 0 && 3 * Math.min(...points) >= pointsToWin(s, 'corp');
}

/**
 * An engine card: a non-trap asset that acts as the Corp's turn begins or as its discard phase ends (its card script's
 * turn_begins or discard_phase_ends trigger): Bladderwort, Phật Gioan Baotixita, Cohort Guidance Program.
 */
export const engineCard = (c: CardInstance): boolean => {
  const on = getCardScript(c.cardCode)?.triggers;
  return typeOf(c) === 'asset' && !isTrap(c.cardCode) && !!(on?.turn_begins || on?.discard_phase_ends);
};
/**
 * The engine deck's trait (read from the starting decklist like every trait, at its own number of copies,
 * SIMPLE.engineCopies): `copies` copies of an engine card that damages the Runner on the Corp's own turn (its CardAI
 * corpTurnDamage, the damage clock's fact), combined across the cards. On for the AU Co. lists that build around both
 * Bladderwort and Phật behind ice; a turn-start asset alone is too wide (most Corps run one) and the damage fact alone
 * takes in a paid ability (Reaper Function).
 */
const engineDamageDeck = (s: GameState, copies: number): boolean =>
  startingCorpCards(s).filter(c => engineCard(c) && CARDS[c.cardCode]?.corpTurnDamage !== undefined).length >= copies;

/** A deck's plan: the engine plan (enginePlan.ts), the wide plan (simpleCorp.ts's plan steps), or neither. */
export type DeckPlan = 'engine' | 'wide' | 'none';
/** The copies each plan's trait needs in the starting decklist. */
export type PlanCopies = Record<Exclude<DeckPlan, 'none'>, number>;

/**
 * The plans in the order they are tried: a deck takes the first whose trait it has, so two plans never both act. No list
 * in the Standard pool has both traits, so the order is untested.
 */
const PLAN_ORDER: [Exclude<DeckPlan, 'none'>, (s: GameState, copies: number) => boolean][] = [
  ['engine', engineDamageDeck],
  ['wide', widePlanDeck],
];

/**
 * The Corp deck's plan, the one reader of the plan traits, each on at its own number of copies in the starting decklist
 * (simpleCorp.ts SIMPLE.engineCopies, SIMPLE.wideCopies). It never changes mid-game.
 */
export const deckPlan = (s: GameState, copies: PlanCopies): DeckPlan => PLAN_ORDER.find(([plan, has]) => has(s, copies[plan]))?.[0] ?? 'none';
