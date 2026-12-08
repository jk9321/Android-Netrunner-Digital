import { type CardInstance, getCardScript } from '../../core';
import { isStealth } from '../../core/engine/cardEffects';

/**
 * The one filter of which rig card's
 * credits the walk counts as run-time credits on the Runner's turn, and in which sum (corp/hold.ts runCredits, the first
 * state's `hosted` and `stealth`): a stealth card's credits are `stealth` (they pay a plan's stealth part and, during a
 * run, any other cost: Methuselah, Touchstone); another card's whose hosted credits pay during runs are `hosted`; any
 * other card's are neither. `central`: the run is on a central server (false: Cezve's credits are neither). Read by the gathering (runCredits) and by the planner's playout, which takes the line's spend
 * off these cards (runner/read.ts runOutcome), so the two never disagree on which cards they are. Here, not in
 * corp/hold.ts: runner/ imports nothing of corp/ (tests/codeHealth.test.ts), and the walk's directory may hold a
 * card fact read from src/core (it imports no value of the rest of src/ai).
 */
export function runCreditKind(card: CardInstance, central = true, programs = false): 'hosted' | 'stealth' | undefined {
  if (isStealthCard(card)) return 'stealth';
  // `programs`: the card's credits pay programs' costs during runs (the caller reads CardAI programRunCredits: Trickster
  // Taka, the engine's paysFor with purpose 'program'): the walk's breaks and boosts, counted in the one hosted sum
  if (programs) return 'hosted';
  const script = getCardScript(card.cardCode);
  // Cezve's credits pay only during runs on central servers (the engine's paysDuringCentralRunsOnly, cardEffects.ts
  // runPayers); Fencer Fueno's only once the run is successful (paysAfterSuccessOnly): never the ice's
  return script?.paysDuringRuns && (central || !script.paysDuringCentralRunsOnly) && !script.paysAfterSuccessOnly ? 'hosted' : undefined;
}
/** A central server (HQ, R&D, Archives): where a run's paysDuringCentralRunsOnly credits pay. */
export const isCentral = (server: string): boolean => server === 'hq' || server === 'rd' || server === 'archives';
export const isStealthCard = isStealth; // the engine's own Stealth test, read by the walk's sums and runner/cardCredits.ts runPayers (R-146: one copy)
