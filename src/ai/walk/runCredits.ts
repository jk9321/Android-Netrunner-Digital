import { type CardInstance, type GameState, getCardScript } from '../../core';
import { counters, isStealth } from '../../core/engine/cardEffects';

/**
 * The one filter of which rig card's
 * credits the walk counts as run-time credits on the Runner's turn, and in which sum (corp/hold.ts runCredits, the first
 * state's `hosted`, `stealth` and `programs`): a card that pays only programs' costs, `programs`; a card whose credits
 * pay only once the run is successful, `success` (in none of the walk's sums: no ice is met after 6.9.5a, so they pay
 * only the access, read at the breach through successPayers); a stealth card's credits are `stealth` (they pay a plan's stealth part and, during a
 * run, any other cost: Methuselah, Touchstone); another card's whose hosted credits pay during runs are `hosted`; any
 * other card's are neither. `central`: the run is on a central server (false: Cezve's credits are neither). Read by the gathering (runCredits) and by the planner's playout, which takes the line's spend
 * off these cards (runner/read.ts runOutcome), so the two never disagree on which cards they are. Here, not in
 * corp/hold.ts: runner/ imports nothing of corp/ (tests/codeHealth.test.ts), and the walk's directory may hold a
 * card fact read from src/core (it imports no value of the rest of src/ai).
 */
export function runCreditKind(card: CardInstance, central = true, programs = false): RunCreditKind | undefined {
  // R-284 `programs`: the card's credits pay programs' costs during runs and no other run cost (the caller reads CardAI
  // programRunCredits: Trickster Taka, Mantle; the engine's paysFor with purpose 'program'; rules 1.10.4b): the walk's
  // `programs` sum, spent by a break plan only. Before the Stealth test (both cards are Stealth). Mantle's hardware uses
  // are not read: the walk pays no hardware ability in credits
  if (programs) return 'programs';
  const script = getCardScript(card.cardCode);
  // Cezve's credits pay only during runs on central servers (the engine's paysDuringCentralRunsOnly, cardEffects.ts
  // runPayers); Fencer Fueno's only once the run is successful, for the rest of it (paysAfterSuccessOnly; rules 1.10.4c,
  // 6.9.5a-b): never the ice's, always the access's. Before the Stealth test: a time period binds whatever the card is
  const pays = !!script?.paysDuringRuns && (central || !script.paysDuringCentralRunsOnly);
  if (pays && script!.paysAfterSuccessOnly) return 'success';
  if (isStealthCard(card)) return 'stealth';
  return pays ? 'hosted' : undefined;
}
/**
 * The card-credit kinds: the walk's sums (WalkState.hosted, .stealth, .programs), and `success`, the credits that pay
 * from the run's success on (the breach's purse only: runner/walkWorth.ts endParts, accessPrices.ts accessCredits).
 */
export type RunCreditKind = 'hosted' | 'stealth' | 'programs' | 'success';

/**
 * The one phase-aware list of the rig cards whose credits pay only once the run is successful (runCreditKind `success`)
 * and are not yet the engine's run payers: before a run (planning) and in a run before its success. Empty once the run
 * is successful (the engine's creditSources holds them then, cardEffects.ts runPayers: counting them here too would count
 * them twice) and on an access with no run (Detente: no run payer pays). Rig order (programs, hardware, resources), as
 * the engine pays. `central`: the run's server is a central (runCreditKind's rule); with a run under way, its own server.
 */
export function successPayers(state: GameState, central = true): CardInstance[] {
  const run = state.activeRun;
  if (run && (run.isSuccessful || run.accessOnly)) return [];
  const c = run ? isCentral(run.server) : central;
  const r = state.runner.rig;
  return [...r.programs, ...r.hardware, ...r.resources].filter(card => counters(card, 'credit') > 0 && runCreditKind(card, c) === 'success');
}
/** successPayers' credits. */
export const successCredits = (state: GameState, central = true): number => successPayers(state, central).reduce((n, c) => n + counters(c, 'credit'), 0);
/** A central server (HQ, R&D, Archives): where a run's paysDuringCentralRunsOnly credits pay. */
export const isCentral = (server: string): boolean => server === 'hq' || server === 'rd' || server === 'archives';
export const isStealthCard = isStealth; // the engine's own Stealth test, read by the walk's sums and runner/cardCredits.ts runPayers (R-146: one copy)
