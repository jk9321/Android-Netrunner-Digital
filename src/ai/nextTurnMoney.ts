import { CardInstance, GameState, SideCode } from '../core';
import { counters } from '../core/engine/cardEffects';
import { turnStartClicks } from '../core/engine/actions/turn';
import { CARDS, clickMoneyOf, turnIncomeOf } from './cards';

/**
 * The money a side has on its next turn (R-14h): the Runner's (TurnFrom, nextTurn, hosted, counterCredits,
 * runnerEarnings) and the Corp's (knownIncome, nextClicks, nextTurnCredits), here so the valuation layer can read the same owners
 * (handValues.ts, a card that arrives on a later turn) without importing corp/.
 */

/**
 * Where a turn's walk starts (F1). The Runner's next turn (`rest` false): its turn begins (5.7.1: the
 * turn-start money and counters), every click (nextTurnClicks), its credits now. The rest of the turn under way once its run
 * is over (`rest` true): the clicks it has left, the credits it is left with (`credits`), nothing of the turn's start
 * again; a once-per-turn click ability already used this turn is counted again (toward a richer Runner).
 */
export interface TurnFrom {
  rest: boolean;
  clicks: number;
  credits: number;
}
export const nextTurn = (s: GameState): TurnFrom => ({ rest: false, clicks: nextTurnClicks(s, 'runner'), credits: s.runner.credits });

/**
 * F204: the clicks a side has at its next turn start, the one owner (rules 1.11.2, 5.6.1a, 5.7.1a). From the engine's
 * formula (turnStartClicks: allotted, Basilar's +1, and the next turn's bonus, Hypoxia's -1 or Caveat Emptor's +1),
 * never a copy. The Runner's turn handed over but not yet begun (the 5.7.1b window before 5.7.1d, `runner_turn_start`):
 * the engine has already added the bonus into its clicks, so they are read as they stand (corp/hold.ts turnStartOf
 * treats that window as the turn not begun).
 */
export function nextTurnClicks(s: GameState, side: SideCode): number {
  if (side === 'runner' && s.activePlayer === 'runner' && s.turnStep?.kind === 'runner_turn_start') return Math.max(0, s.runner.clicks);
  const { allotted, bonus } = turnStartClicks(s, side);
  return Math.max(0, allotted + bonus);
}

/** F204: a side's clicks on each of its turns, the one-turn bonus left out (turnStartClicks' `allotted`): for a reader over several turns. */
export const allottedClicks = (s: GameState, side: SideCode): number => Math.max(0, turnStartClicks(s, side).allotted);

export const hosted = (c: CardInstance) => counters(c, 'credit');

/**
 * The credits a Runner card's hosted counters pay, no click, during the Runner's turn (HoldFacts.counterCredits,
 * Coalescence: "Hosted power counter: Gain 2 credits. Use this ability only during your turn."; 9.5.1, 1.10.3a). The
 * counters as they stand: a used one is gone, so a turn's start and the rest of a turn read them alike.
 */
export const counterCredits = (c: CardInstance): number => {
  const f = CARDS[c.cardCode]?.holdFacts?.counterCredits;
  return f ? f.credits * counters(c, f.counter) : 0;
};

/**
 * What k earning clicks make on the Runner's next turn, for k = 0 .. its clicks (runnerMoney is k = clicks - 1): each
 * installed card's turn-start payment (no more than it holds), then the best set of its paying click abilities within
 * the k clicks (one use each), the other clicks 1 credit each (5.2.7a). The hold walk splits the turn's clicks between
 * earning and the rest and reads this for both. From the rest of a turn (`from.rest`): k = 0 .. its clicks left,
 * with no turn-start payment or turn-start counter (paid or placed already this turn).
 */
export function runnerEarnings(s: GameState, from: TurnFrom = nextTurn(s)): number[] {
  const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
  let drip = 0;
  const uses: { clicks: number; credits: number }[] = [];
  for (const c of rig) {
    if (!from.rest) drip += turnPay(s, c);
    drip += counterCredits(c);
    const m = clickMoneyOf(c.cardCode);
    if (!m) continue;
    let credits = m.credits;
    if (m.hosted === 'cap') credits = Math.min(credits, hosted(c));
    if (m.hosted === 'add') credits += hosted(c);
    if (m.perVirus) credits += m.perVirus.credits * (counters(c, 'virus') + (from.rest ? 0 : m.perVirus.turnStart));
    if (credits > m.clicks) uses.push({ clicks: m.clicks, credits });
  }
  const max = from.clicks;
  const n = Math.min(uses.length, 10);
  const out: number[] = [];
  for (let clicks = 0; clicks <= max; clicks++) {
    let best = clicks;
    for (let mask = 1; mask < 1 << n; mask++) {
      let k = 0;
      let got = 0;
      for (let i = 0; i < n; i++) if (mask & (1 << i)) {
        k += uses[i].clicks;
        got += uses[i].credits;
      }
      if (k <= clicks) best = Math.max(best, got + clicks - k);
    }
    out.push(drip + best);
  }
  return out;
}

/**
 * The credits the Runner's installed cards and its clicks but the run's make on its next turn: each installed card's
 * turn-start payment (no more than it holds), then the best set of its paying click abilities (one use each: Telework
 * Contract is once per turn, Fermenter and Rent Rioters are trashed, Pennyshaver pays 1 after its first use), the
 * other clicks 1 credit each (5.2.7a). What the Runner raises before its run: the Corp's steal odds (effectValues.ts
 * stealOdds) read it.
 */
export function runnerMoney(s: GameState): number {
  return runnerEarnings(s)[Math.max(0, nextTurn(s).clicks - 1)];
}

/**
 * What the Runner raises in a whole turn of earning (every click; a turn's start payments): runnerEarnings on its own
 * turn's allotted clicks (a one-turn bonus left out, as a reader over several turns needs). A bare rig is 4.
 */
export const runnerTurnIncome = (s: GameState): number => {
  const e = runnerEarnings(s, { rest: false, clicks: allottedClicks(s, 'runner'), credits: s.runner.credits });
  return e[e.length - 1];
};

/**
 * What `card` pays its owner as their turn begins (its entry's turnIncome, read on public state; a campaign no more than
 * it holds), counting a `may` payment only with `may` set: the one reading of the entry.
 */
export function turnPay(state: GameState, card: CardInstance, may = false): number {
  const pay = turnIncomeOf(card.cardCode);
  if (!pay || (pay.may && !may)) return 0;
  const credits = typeof pay.credits === 'function' ? pay.credits(state, card, may) : pay.credits;
  return pay.hosted ? Math.min(credits, hosted(card)) : credits;
}

/**
 * Credits the Corp gets as its next turn begins (5.6.1d) from its rezzed cards' turnIncome. 'sure': the payments it
 * cannot decline; 'most': every payment it may take as well (9.2.8e: optional ones are its choice, so this is what it
 * can surely have if it chooses, the read of a hit it would pay for). The card-text match this replaced never matched
 * ("take 3 credits" has no [credit] symbol in the stripped text), so it counted nothing.
 */
export function knownIncome(state: GameState, take: 'sure' | 'most' = 'sure'): number {
  let n = 0;
  for (const c of Object.values(state.corp.servers).flatMap(v => v.root)) if (c.isRezzed) n += turnPay(state, c, take === 'most');
  return n;
}

/** The clicks the Corp has on its next turn (5.2.6; bonus clicks given for it): nextTurnClicks, the one owner. */
export const nextClicks = (state: GameState) => nextTurnClicks(state, 'corp');

/**
 * The Corp's advances (rule 5.2.6: a click and a credit each; 5.2.6a, f: a click for a credit where credits run short):
 * the one count of them. `advancesFrom`: how many `clicks` and `credits` pay for, min(c, floor((c + cr) / 2)), -1 where
 * `credits` can't be paid at all; `advanceClicks`: the clicks `need` advances take on `credits`, its inverse. Read by
 * runs.ts liveThreat (on corpNextTurn) and evaluate.ts agendaRunnerTurns.
 */
export const advancesFrom = (clicks: number, credits: number): number => (clicks + credits < 0 ? -1 : Math.max(0, Math.min(clicks, Math.floor((clicks + credits) / 2))));
export const advanceClicks = (need: number, credits: number): number => need + Math.max(0, need - credits);

/** The Corp's next turn to advance with: its clicks (nextClicks) and its credits plus its known turn-start income. */
export const corpNextTurn = (state: GameState): { clicks: number; credits: number } => ({ clicks: nextClicks(state), credits: state.corp.credits + knownIncome(state) });

/**
 * A two-turn line's money on its next turn: what the Corp ends this turn on, less the rez spend that holds the server
 * through the Runner's turn, plus its known income and the next turn's clicks the line does not spend (r) as credits
 * (5.2.6a). scoreInTwo, lineHolds and reservedForAgenda read it, so their horizons cannot drift.
 */
export const nextTurnCredits = (state: GameState, end: number, rez: number, r: number) => end - rez + knownIncome(state) + (nextClicks(state) - r);

/**
 * What the Corp raises in its next turn: its known income (turn-start payments) and every click as a credit (5.2.6a).
 * The rez budget's next-turn money (iceValues.ts) and digValue's "ice it can rez soon" read it. A bare board is 3.
 */
export const corpTurnIncome = (state: GameState): number => knownIncome(state) + nextClicks(state);
