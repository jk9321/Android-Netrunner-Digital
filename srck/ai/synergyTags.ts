import { CardDefinition } from '../core';

/**
 * Hand-written synergy tags for every card, used by the deck-aware nudges in
 * synergy.ts. The tags themselves are each card's `synergy` entry in its set's
 * file in src/ai/cards/; this file holds the themes and conditions. A card "gives" a theme when it does that thing (an enabler:
 * Sure Gamble gives econ) and "wants" a theme when it pays off for it (a
 * payoff: Pennyshaver wants runs). Weights are about 1 for a typical card,
 * 2 for a card built around the theme.
 *
 * A new set needs a `synergy` on each of its cards; tests/synergy.test.ts fails for any card
 * without one, and for conditional wording ("if the Runner is tagged",
 * "when you score this agenda") without the matching `when` tag. AI code never
 * reads card text (RULE-PER-CARD-DATA): a card without an entry has no tags.
 */

export const THEMES = [
  'econ', // gaining credits
  'draw', // drawing cards
  'runs', // making runs, successful runs
  'hq', // runs on HQ, accessing HQ
  'rd', // runs on R&D, accessing R&D
  'archives', // runs on Archives
  'trash', // the Runner trashing Corp cards
  'virus', // virus counters
  'discard', // filling the heap / Archives (or trashing from hand)
  'install', // extra, cheap or free installs
  'breakers', // icebreakers
  'tags', // tagging the Runner
  'damage', // net, meat and core damage
  'advance', // advancement counters
  'operations', // playing operations
  'bioroid', // bioroid cards
  'denial', // making the opponent lose or spend credits
  'ice', // installing ice
] as const;

export type Theme = (typeof THEMES)[number];
export type ThemeWeights = Partial<Record<Theme, number>>;

/**
 * When a card's effect applies or is at its best, for effects whose worth
 * depends on timing (tests/synergy.test.ts holds the wording each matches).
 */
export const CONDITIONS = [
  'ifTagged', // needs or punishes a tagged Runner (Retribution, Orbital Superiority)
  'onScore', // fires when an agenda is scored (or stolen)
  'scoredThisTurn', // grows with agendas scored this turn (Neurospike)
  'successfulRun', // needs or rewards a successful run
  'notInstalledThisTurn', // targets a card installed on an earlier turn (Seamless Launch)
  'threat', // depends on the threat level
] as const;
export type Condition = (typeof CONDITIONS)[number];

export interface CardSynergy {
  /** What the card does (enabler). */
  gives?: ThemeWeights;
  /** What the card rewards (payoff). */
  wants?: ThemeWeights;
  /** Conditions its effect depends on. */
  when?: Condition[];
}

/**
 * By card code: each card's `synergy` in its set's file in src/ai/cards/ (one entry per card).
 * Filled in by src/ai/cards/index.ts when it loads: this file imports nothing from
 * the AI, so the card files (which reach synergy.ts through tuning) can't make an import cycle.
 */
export let SYNERGY: Record<string, CardSynergy> = {};
export function setSynergy(table: Record<string, CardSynergy>): void {
  SYNERGY = table;
}

/** The tags for a card: its hand-written entry (every card has one; tests/synergy.test.ts checks), else none. */
export function cardSynergy(def: CardDefinition): CardSynergy {
  return SYNERGY[def.code] ?? {};
}
