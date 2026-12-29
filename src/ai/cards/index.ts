import type { CardInstance, GameState } from '../../core';
import { getCardDefinition } from '../../core/cards';
import type { CardProfile } from '../cardProfiles';
import type { CardValue } from '../cardValues';
import type { CorpEffect } from '../effectValues';
import { CardSynergy, setSynergy } from '../synergyTags';
import { PRINTED_GAINS } from '../printedGains';
import { DOWNFALL } from './downfall';
import { ELEVATION } from './elevation';
import { LIBERATION } from './liberation';
import { MIDNIGHT_SUN } from './midnightSun';
import { PARHELION } from './parhelion';
import { SYSTEM_GATEWAY } from './systemGateway';
import { UPRISING } from './uprising';
import type { CardAI, CorpEffectContext, CounterType, CounterWorth } from './types';
import { VANTAGE_POINT } from './vantagePoint';

export type { CardAI, CorpEffectContext, CounterType, CounterWorth, RootSlot, RunFacts } from './types';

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

// The money a card gains outright, for valueModel.ts (moneyGain) and handValues.ts, which can't import the entries
for (const [code, card] of Object.entries(CARDS)) if (card.printedGain !== undefined) PRINTED_GAINS.set(code, card.printedGain);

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
export const FIRST_COUNTER: Record<string, Partial<Record<CounterType, number>>> = pick('firstCounter');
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
/** Clicks one use of the card gives beyond its own click (CardAI clicksGiven, an upper bound where conditional), 0 when none. */
export const clicksGivenOf = (code: string): number => CARDS[code]?.clicksGiven ?? 0;
/** A card whose payoff counts iced remotes with a root card (CardAI countsIcedRoots). */
export const countsIcedRootsOf = (code: string): boolean => !!CARDS[code]?.countsIcedRoots;
/** An upgrade with no effect in the root of a central (CardAI noEffectInCentral: Malapert Data Vault). */
export const noEffectInCentralOf = (code: string): boolean => !!CARDS[code]?.noEffectInCentral;
export const returnsOnScoreOf = (code: string): boolean => !!CARDS[code]?.returnsOnScore;
/** A card whose ability trades agendas for advancement counters (CardAI agendaCounters), or undefined. */
export const agendaCountersOf = (code: string): CardAI['agendaCounters'] => CARDS[code]?.agendaCounters;
/** A card that pays more on a server with no ice (CardAI bareBonus). */
export const bareBonusOf = (code: string): boolean => !!CARDS[code]?.bareBonus;
/** The most advancement counters one use of a card can place on this board (CardAI placesCounters), or undefined. */
export const placesCountersOf = (code: string): CardAI['placesCounters'] => CARDS[code]?.placesCounters;
/** A rezzed card that places 1 advancement counter on a card in its own root as the Corp's turn begins (placesAdvancement turnStart: La Costa Grid). */
export const turnStartPlacesOf = (code: string): boolean => CARDS[code]?.placesAdvancement?.when === 'turnStart';
/** What one use of `code` places at most on this board (the card entry's placesCounters), 0 when the entry has none. */
export const countersOneUsePlaces = (code: string, state: GameState): number => placesCountersOf(code)?.(state) ?? 0;
/** What a card pays its owner when its turn begins (CardAI turnIncome), or undefined. */
export const turnIncomeOf = (code: string): CardAI['turnIncome'] => CARDS[code]?.turnIncome;
/** An upgrade that moves itself to another server's root (CardAI movesItself). */
export const movesItselfOf = (code: string): boolean => !!CARDS[code]?.movesItself;
/** Credits an agenda gains the Corp when it is scored (CardAI scoreCredits), 0 when none. */
export const scoreCreditsOf = (code: string): number => CARDS[code]?.scoreCredits ?? 0;
/** Credits an agenda gains the Corp when it is forfeited (CardAI forfeitCredits), 0 when none. */
export const forfeitCreditsOf = (code: string): number => CARDS[code]?.forfeitCredits ?? 0;
/** A Corp card's rez paid some way other than credits alone (CardAI rezPayment), or undefined. */
export const rezPaymentOf = (code: string): CardAI['rezPayment'] => CARDS[code]?.rezPayment;
/** A Runner card's click ability that pays credits (CardAI clickMoney), or undefined. */
export const clickMoneyOf = (code: string): CardAI['clickMoney'] => CARDS[code]?.clickMoney;
/** Dividends N (CardAI dividends), 0 for a card without it. */
export const dividendsOf = (code: string): number => CARDS[code]?.dividends ?? 0;
/** A rig card's extra access on a breach of its servers (CardAI.breachAccess). */
export const breachAccessOf = (code: string): CardAI['breachAccess'] => CARDS[code]?.breachAccess;
export const abilityBreachOf = (code: string): CardAI['abilityBreach'] => CARDS[code]?.abilityBreach;
export const arrangeInsteadOf = (code: string): CardAI['arrangeInstead'] => CARDS[code]?.arrangeInstead;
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
/** The most points of an agenda from HQ that scoring this one may add (CardAI scoresHqAgenda: Kingmaking), or undefined. */
export const scoresHqAgendaOf = (code: string): number | undefined => CARDS[code]?.scoresHqAgenda;
/** Cards one use of the card installs from HQ (CardAI installsFromHq: Top-Down Solutions), 0 when none. */
export const installsFromHqOf = (code: string): number => CARDS[code]?.installsFromHq ?? 0;
/** Ice with an effect of its own when it is rezzed (CardAI rezEffect). */
export const rezEffectOf = (code: string): boolean => !!CARDS[code]?.rezEffect;
export const runnerFormula = (state: GameState, code: string, card?: CardInstance): number | undefined => CARDS[code]?.runner?.(state, code, card);
/** A Downfall-style agenda that cannot be scored the turn it is installed (CardAI noScoreInstallTurn). */
export const noScoreInstallTurnOf = (code: string): boolean => !!CARDS[code]?.noScoreInstallTurn;
/** Hosted credits that pay only programs' costs during runs (CardAI programRunCredits, Trickster Taka). */
export const programRunCreditsOf = (code: string): boolean => !!CARDS[code]?.programRunCredits;
