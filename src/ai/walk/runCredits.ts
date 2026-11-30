import { type CardInstance, cardDef, getCardScript } from '../../core';

/**
 * R-C1 CP1 fix round F3 (brief rc1-cp1-fix-round.md Rev 1 M6; red team finding 6): the one filter of which rig card's
 * credits the walk counts as run-time credits on the Runner's turn, and in which sum (corp/hold.ts runCredits, the first
 * state's `hosted` and `stealth`): a stealth card's credits are `stealth` (they pay a plan's stealth part and, during a
 * run, any other cost: Methuselah, Touchstone); another card's whose hosted credits pay during runs are `hosted`; any
 * other card's are neither. Read by the gathering (runCredits) and by the planner's playout, which takes the line's spend
 * off these cards (runner/read.ts runOutcome), so the two never disagree on which cards they are. Moved here unchanged
 * from runCredits' body: runner/ imports nothing of corp/ (tests/codeHealth.test.ts), and the walk's directory may hold a
 * card fact read from src/core (it imports no value of the rest of src/ai).
 */
export function runCreditKind(card: CardInstance): 'hosted' | 'stealth' | undefined {
  if (isStealthCard(card)) return 'stealth';
  return getCardScript(card.cardCode)?.paysDuringRuns ? 'hosted' : undefined;
}
/** A Stealth card by its keyword: the one test the walk's sums and runner/cardCredits.ts runPayers read (R-146 review R3). */
export const isStealthCard = (card: CardInstance): boolean => /stealth/i.test(cardDef(card).keywords ?? '');
