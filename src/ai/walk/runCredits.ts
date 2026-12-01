import { type CardInstance, getCardScript } from '../../core';
import { isStealth } from '../../core/engine/cardEffects';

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
export const isStealthCard = isStealth; // the engine's own Stealth test, read by the walk's sums and runner/cardCredits.ts runPayers (R-146 R3; CP2 audit: one copy)
