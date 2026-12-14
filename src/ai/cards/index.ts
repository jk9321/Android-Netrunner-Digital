import type { CardInstance, GameState } from '../../core';
import { getCardDefinition } from '../../core/cards';
import type { CardProfile } from '../cardProfiles';
import type { CardValue } from '../cardValues';
import type { CorpEffect } from '../effectValues';
import { CardSynergy, setSynergy } from '../synergyTags';
import { DOWNFALL } from './downfall';
import { ELEVATION } from './elevation';
import { LIBERATION } from './liberation';
import { MIDNIGHT_SUN } from './midnightSun';
import { PARHELION } from './parhelion';
import { SYSTEM_GATEWAY } from './systemGateway';
import { UPRISING } from './uprising';
import type { CardAI, CorpEffectContext, CounterType, CounterWorth } from './types';
import { VANTAGE_POINT } from './vantagePoint';

export type { CardAI, CorpEffectContext, CounterType, CounterWorth, RunFacts } from './types';

/**
 * The AI's card knowledge, one entry per card, one file per set.
 * Adding a set: a new file beside these, listed here. The per-file tables
 * (SYNERGY, CARD_VALUES, CARD_PROFILES, COUNTER_WORTH, EFFECT_CODES) are built from it.
 */
const SETS: Record<string, CardAI>[] = [SYSTEM_GATEWAY, ELEVATION, VANTAGE_POINT, LIBERATION, PARHELION, MIDNIGHT_SUN, DOWNFALL, UPRISING];

function join(sets: Record<string, CardAI>[]): Record<string, CardAI> {
  const all: Record<string, CardAI> = {};
  for (const set of sets) {
    for (const [code, entry] of Object.entries(set)) {
      if (all[code]) throw new Error(`card ${code} is listed twice in src/ai/cards`);
      all[code] = entry;
    }
  }
  return all;
}

export const CARDS: Record<string, CardAI> = join(SETS);

/** The cards that have one part, by code. */
function pick<K extends keyof CardAI>(key: K): Record<string, NonNullable<CardAI[K]>> {
  const out: Record<string, NonNullable<CardAI[K]>> = {};
  for (const [code, entry] of Object.entries(CARDS)) if (entry[key]) out[code] = entry[key] as NonNullable<CardAI[K]>;
  return out;
}

export const SYNERGY: Record<string, CardSynergy> = pick('synergy');
setSynergy(SYNERGY);
export const CARD_VALUES: Record<string, CardValue> = pick('value');
export const CARD_PROFILES: Record<string, CardProfile> = pick('profile');
export const COUNTER_WORTH: Record<string, Partial<Record<CounterType, CounterWorth>>> = pick('counters');
export const COUNTER_FORMULAS: Record<string, Partial<Record<CounterType, CounterWorth>>> = pick('counterFormulas');
/** The cards priced by an effect formula (for the audit). */
export const EFFECT_CODES: string[] = Object.keys(CARDS).filter(code => CARDS[code].corp || CARDS[code].runner);

/** A Corp card's formula, if it has one. */
export const corpFormula = (state: GameState, code: string, ctx: CorpEffectContext): CorpEffect | undefined => CARDS[code]?.corp?.(state, code, ctx);
/** A Runner card's formula, if it has one. */
/** A faceup Corp card's worth in Archives (Petty Cash, played again from there). */
export const archivedWorth = (state: GameState, code: string): number => CARDS[code]?.archived?.(state) ?? 0;
/** Counters of `kind` a rig card places on itself as the Runner's turn begins (holdFacts.runnerTurnStart, rule 5.7.1d), 0 when none. */
export const runnerTurnStartCountersOf = (code: string, kind: CounterType): number => {
  const t = CARDS[code]?.holdFacts?.runnerTurnStart?.counters;
  return t?.kind === kind ? t.n : 0;
};
const textClicks = new Map<string, number>();
/**
 * Clicks a card's text gains at most at once ("gain [click][click]": Wage Workers, Otto Campaign, Petty Cash, Sudden
 * Commandment, Red Level Clearance), 0 when none: an upper bound for winNow.ts's count (its condition and the click
 * it costs are the search's).
 */
export function textClicksGiven(code: string): number {
  let n = textClicks.get(code);
  if (n === undefined) {
    const found = [...(getCardDefinition(code).text ?? '').matchAll(/gain ((?:\[click\])+)/gi)].map(m => m[1].length / '[click]'.length);
    n = found.length ? Math.max(...found) : 0;
    textClicks.set(code, n);
  }
  return n;
}
/** Clicks one use of the card gives beyond its own click (CardAI clicksGiven), else what its text gains (textClicksGiven). */
export const clicksGivenOf = (code: string): number => CARDS[code]?.clicksGiven ?? textClicksGiven(code);
/** The most advancement counters one use of a card can place on this board (CardAI placesCounters), or undefined. */
export const placesCountersOf = (code: string): CardAI['placesCounters'] => CARDS[code]?.placesCounters;
const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };
const textPlaces = new Map<string, number>();
/** Advancement counters a card's text places at most in one use (1 when it names none), 0 when it places none. */
export function textPlacesCounters(code: string): number {
  let n = textPlaces.get(code);
  if (n === undefined) {
    const text = getCardDefinition(code).stripped_text ?? '';
    // "a total of 4" (Shipment from Vladisibirsk), and "on each of up to 2" times its count (Business As Usual)
    const num = (w: string) => WORDS[w.toLowerCase()] ?? Number(w);
    const found = [...text.matchAll(/place (?:a total of )?(\d+|an?|one|two|three|four) advancement counters?(?: on each of up to (\d+|two|three|four))?/gi)].map(m => num(m[1]) * (m[2] ? num(m[2]) : 1));
    n = found.length ? Math.max(...found) : /advancement counter/i.test(text) ? 1 : 0;
    textPlaces.set(code, n);
  }
  return n;
}
/** A rezzed card that places 1 advancement counter on a card in its own root as the Corp's turn begins (placesAdvancement turnStart: La Costa Grid). */
export const turnStartPlacesOf = (code: string): boolean => CARDS[code]?.placesAdvancement?.when === 'turnStart';
/** What one use of `code` places at most on this board: the card entry's board count (placesCounters), else its text. */
export const countersOneUsePlaces = (code: string, state: GameState): number => placesCountersOf(code)?.(state) ?? textPlacesCounters(code);
/** What a card pays its owner when its turn begins (CardAI turnIncome), or undefined. */
export const turnIncomeOf = (code: string): CardAI['turnIncome'] => CARDS[code]?.turnIncome;
/** A Runner card that pays off an Archives run (CardAI archivesPayoff). */
export const archivesPayoffOf = (code: string): boolean => !!CARDS[code]?.archivesPayoff;
/** Credits an agenda gains the Corp when it is scored (CardAI scoreCredits), 0 when none. */
export const scoreCreditsOf = (code: string): number => CARDS[code]?.scoreCredits ?? 0;
/** A Runner card's click ability that pays credits (CardAI clickMoney), or undefined. */
export const clickMoneyOf = (code: string): CardAI['clickMoney'] => CARDS[code]?.clickMoney;
/** Dividends N (CardAI dividends), 0 for a card without it. */
export const dividendsOf = (code: string): number => CARDS[code]?.dividends ?? 0;
/** A rig card's extra access on a breach of one server (CardAI.breachAccess). */
export const breachAccessOf = (code: string): CardAI['breachAccess'] => CARDS[code]?.breachAccess;
/** A trap whose advancement counters are its effect (CardAI advancePayload; effectValues knownTrap readers). */
export const advancePayloadOf = (code: string): boolean => !!CARDS[code]?.advancePayload;
/** Points an operation adds as it goes to the Corp's score area as an agenda (CardAI asAgenda), 0 for any other card. */
export const asAgendaPointsOf = (code: string): number => CARDS[code]?.asAgenda?.points ?? 0;
/** Points an agenda adds to the Corp's score as it is scored now (CardAI scoredPoints), else its printed points. */
export const scoredPointsOf = (state: GameState, card: CardInstance): number => CARDS[card.cardCode]?.scoredPoints?.(state, card) ?? getCardDefinition(card.cardCode).agenda_points ?? 0;
/** Points an agenda adds to the Runner's score as it is stolen from `serverId` (CardAI stolenPoints, never from Archives), else its printed points. */
export const stolenPointsOf = (code: string, serverId: string): number =>
  (serverId !== 'archives' ? CARDS[code]?.stolenPoints : undefined) ?? getCardDefinition(code).agenda_points ?? 0;
/** Does scoring this agenda also take a facedown agenda from Archives (CardAI scoresArchivedAgenda: Regenesis)? */
export const scoresArchivedAgendaOf = (code: string): boolean => !!CARDS[code]?.scoresArchivedAgenda;
/** Ice with an effect of its own when it is rezzed (CardAI rezEffect; rezModel countedRez). */
export const rezEffectOf = (code: string): boolean => !!CARDS[code]?.rezEffect;
export const runnerFormula = (state: GameState, code: string, card?: CardInstance): number | undefined => CARDS[code]?.runner?.(state, code, card);
/** A Downfall-style agenda that cannot be scored the turn it is installed (CardAI noScoreInstallTurn). */
export const noScoreInstallTurnOf = (code: string): boolean => !!CARDS[code]?.noScoreInstallTurn;
/** Hosted credits that pay only programs' costs during runs (CardAI programRunCredits, Trickster Taka). */
export const programRunCreditsOf = (code: string): boolean => !!CARDS[code]?.programRunCredits;
