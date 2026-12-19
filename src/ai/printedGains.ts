/**
 * The credits each card gains outright (its entry's printedGain fact in src/ai/cards/<set>.ts: "Gain N credits" at the
 * start of a sentence), by card code. Filled once by src/ai/cards/index.ts as it loads: this file imports nothing, so
 * valueModel.ts (which the card entries import) reads the facts without joining the card files' import cycle.
 */
export const PRINTED_GAINS = new Map<string, number>();

/** The credits a card gains outright, or undefined. */
export const printedGain = (code: string): number | undefined => PRINTED_GAINS.get(code);
