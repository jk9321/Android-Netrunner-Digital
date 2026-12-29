import { CardInstance, GameState, cardDef } from '../core';
import { findCardAnywhere, findInstalledCorpCard, openInstalled } from '../core/engine/helpers';
import { counters } from '../core/engine/cardEffects';
import { logValue } from './valueModel';

import type { CounterType } from './cards';
import { CARDS, COUNTER_FORMULAS, COUNTER_WORTH, FIRST_COUNTER } from './cards';
import { unseenIcePool } from './iceCosts';
import { trojanRelief } from './iceValues';
import { hostedTrojans } from './subroutineCosts';
import { lock, mean, memo, payoutSlide, perTurn } from './valueModel';
import { P } from './pricing';
import { K } from './params';

/**
 * A counter is worth what it does on the card it sits on (Jeff's rule)
 * (docs/ai-value-model-plan.md), never a flat rate for its
 * type. Each entry prices one counter of one type on one card, in credits,
 * against the board it is on now. Cards not listed keep the plan's step-1 rates.
 * tests/counterValues.test.ts checks each entry with a worked example.
 * The entries are each card's `counters` (and `counterFormulas`) in its
 * set's file in src/ai/cards/; the shared pieces stay here.
 */

/** Credits paid out a few at a time on the Corp's turn: a little under face value, since the Runner can trash the asset first. */
export const paidOutRate = (): number => P(K.payoutWait);

/**
 * R-523 scratch (count only): the slide Daily Casts' payouts sit on (valueModel.ts payoutSlide), for the credits a Runner
 * card's counters hold (`each` a counter). A card not installed: what it loads.
 */
export const creditLift = (state: GameState, card: CardInstance, type: CounterType, each = 1): number =>
  payoutSlide(state, 'runner', each * Math.max(1, counters(card, type) || (CARDS[card.cardCode]?.installLoads?.n ?? 0)));

/** By card code: built from the per-set card files (src/ai/cards/), entry `counters`. */
export { COUNTER_WORTH } from './cards';

/*
 * Counter formulas (`counterFormulas`, Jeff's rule): each one worked out from what the
 * counter turns into, in the model's units, from the board and decklists.
 * tests/counterValues.test.ts works each one through.
 */

/** Average of a list, or a fallback for an empty one. */
export { mean } from './valueModel';

/** A recurring credit spent only on some costs: worth a credit if those costs come up before it refills (a turn). */
export const recurring = (uses: number): number => Math.min(1, uses / 2);


/** Average worth of `n` hosted credits taken 1 a turn: each turn of waiting costs 15%. */
export function paidOneATurn(n: number): number {
  let total = 0;
  for (let k = 1; k <= n; k++) total += paidOutRate() ** k;
  return n > 0 ? total / n : paidOutRate();
}

/**
 * What a trojan is worth by the ice it is hosted on: its entry's formula for a host (`worth`: one of Tranquilizer's
 * counters, what Botulus takes off the ice's price), read by the one owner of a host's worth (issue #68). The
 * host prompt, the install action and the reply all read it through the board's own term.
 * - Input 1: a facedown host the Runner doesn't know (the engine's hiddenFromRunner; rule 10.2.2a) is worth the formula
 *   averaged over the unseen ice pool (iceCosts.ts unseenIcePool, the pool unrezzedRouteRisk reads), each pool card standing
 *   in for the host: one multiset, so the same on the real state and on any deal of the same knowledge. Worked out once
 *   per state and trojan code; the first such host asked stands for the place, as unrezzedRouteRisk's pool does.
 * - Input 2: a later copy of an 'idle' trojan (runFacts.trojan.second) is worth 0. One that 'adds' (Botulus) is priced
 *   beside the copies already there by its formula (iceValues.ts trojanRelief).
 * Not installed yet (in hand): on the best rezzed ice it could go on, else 0.5 (unchanged).
 * `key`: what else `worth` reads (Botulus: which copy, and the counters it holds), so the pool's memo holds one read per key.
 */
export function trojanHostWorth(state: GameState, card: CardInstance, worth: (host: CardInstance) => number, key = ''): number {
  const host = card.hostedOnId ? findCardAnywhere(state, card.hostedOnId) : undefined;
  if (host) {
    if (CARDS[card.cardCode]?.runFacts?.trojan?.second === 'idle' && hostedTrojans(state, host, card.cardCode)[0]?.instanceId !== card.instanceId) return 0;
    if (openInstalled(host)) return worth(host);
    const pool = unseenHostPool(state, card.cardCode, host, worth, key);
    return pool.length ? mean(pool, 0) : worth(host);
  }
  // Not installed yet (in hand): on the best rezzed ice it could go on
  const rezzed = Object.values(state.corp.servers).flatMap(s => s.ice).filter(i => i.isRezzed);
  return rezzed.length ? Math.max(...rezzed.map(worth)) : P(K.trojanHostFloor);
}

/**
 * The entry's worth of a trojan that opens its host (iceValues.ts opensHost: Botulus, Chromatophores, Physarum Entangler),
 * holding `held` counters: what it takes off the host's price (trojanRelief), only where no price of the ice carries it: on
 * ice the Runner can't see, or in the grip (trojanHostWorth). On rezzed ice 0: the ice's own price has it, and heldRelief is
 * what losing the card gives back.
 */
export function openerWorth(state: GameState, card: CardInstance, held = 0): number {
  const host = card.hostedOnId ? findInstalledCorpCard(state, card.hostedOnId)?.card : undefined;
  if (host?.isRezzed) return 0;
  return trojanHostWorth(state, card, h => trojanRelief(state, card, h, held), `${card.instanceId}:${held}`);
}

/**
 * Input 1's read for one trojan code on this state: for each ice card of the unseen pool (sorted by code), the formula's
 * worth with that card standing in for `host` (its own id: the subroutine and strength caches are keyed by instance).
 * Once per state, trojan code and key.
 */
function unseenHostPool(state: GameState, code: string, host: CardInstance, worth: (host: CardInstance) => number, key: string): number[] {
  return memo(state, `unseenHostPool:${code}:${key}`, () => {
    const byCode = new Map<string, number>();
    return unseenIcePool(state)
      .map(c => c.cardCode)
      .sort()
      .map(c => {
        let v = byCode.get(c);
        if (v === undefined) {
          v = worth({ ...host, instanceId: `${host.instanceId}~${c}`, cardCode: c });
          byCode.set(c, v);
        }
        return v;
      });
  });
}

/** Step-1 rates, for cards without an entry: the owner's default (counterWorth, and counterWorthOf for a card not installed). */
export function defaultWorth(card: CardInstance, type: CounterType): number {
  switch (type) {
    case 'credit':
      return P(K.hostedCreditCounter); // Smartware Distributor's own entry is read first (counterWorth)
    case 'virus':
      return P(K.virusCounter); // Fermenter's own entry is read first (counterWorth)
    case 'agenda':
      return P(K.scoredAgendaCounter);
    case 'power':
      return cardDef(card).type_code === 'identity' ? P(K.identityPowerCounter) : 0;
  }
}

/**
 * Worth of one counter of `type` on `card` (either side prices it the same); a later one where the first is worth more
 * (counterSteps). Owner of a counter (registry).
 */
export function counterWorth(state: GameState, card: CardInstance, type: CounterType, clockReads = false): number {
  const entry = COUNTER_FORMULAS[card.cardCode]?.[type] ?? COUNTER_WORTH[card.cardCode]?.[type];
  return logValue('counter', 'counterWorth', state, entry ? entry(state, card, clockReads) : defaultWorth(card, type), card, type, clockReads);
}

/**
 * What `n` counters of `type` more on `card` are worth when it holds `from`: each at counterWorth, the first one at the
 * entry's `firstCounter` where it has one. What the card holds (from 0), what a trash earns and what a line or a break
 * spends (from what it leaves) are all this step, so earning a counter and spending it again nets nothing.
 */
export function counterSteps(state: GameState, card: CardInstance, type: CounterType, from: number, n: number, clockReads = false): number {
  if (n <= 0) return 0;
  const later = counterWorth(state, card, type, clockReads);
  const stock = stockOf(card.cardCode, type);
  if (stock) return later * (stockAccesses(state, stock, from + n) - stockAccesses(state, stock, from));
  const first = from <= 0 ? FIRST_COUNTER[card.cardCode]?.[type] : undefined;
  return first === undefined ? n * later : first + (n - 1) * later;
}

type Stock = { placed: (state: GameState) => number; breaches: (state: GameState) => number; most: number };

/** A card whose `type` counters are a stock (CardAI breachAccess.stock), with its cap a breach; undefined otherwise. */
function stockOf(code: string, type: CounterType): Stock | undefined {
  const use = CARDS[code]?.breachAccess;
  return use?.stock && use.counter === type ? { ...use.stock, most: use.most ?? 1 } : undefined;
}

/** Each turn ahead's share of a payout, perTurn's own steps for the Runner with servers locking down (lock); once per state. */
const stockTurns = (state: GameState): number[] =>
  memo(state, 'stockTurns', () => {
    const steps: number[] = [];
    // perTurn stops at the turns left, so its steps end there; 60 only bounds the loop past any game's turns left
    for (let t = 1, before = 0; t <= 60; t++) {
      const upTo = perTurn(state, 1, 'runner', 0, t, 1, lock());
      if (upTo - before <= 0) break;
      steps.push(upTo - before);
      before = upTo;
    }
    return steps;
  });

/**
 * S(h): the accesses a stock of `h` counters turns into over perTurn's turns. Each turn the card places `placed`, then
 * spends what it holds up to `most` on each of its `breaches`, each turn at perTurn's share. A held counter is worth
 * S(h) - S(h-1), near 0 once the stock outruns the breaches that spend it. The placements
 * come from the board now (The Twinning: an installed card that holds credits), which overstates them on turns the Runner
 * spends none, so a held counter reads a little cheaper than it is; the rate measured in play is not used (it was measured
 * while the Runner held its counters).
 */
export function stockAccesses(state: GameState, stock: Stock, h: number): number {
  const placed = stock.placed(state);
  const spend = stock.most * stock.breaches(state);
  let held = h;
  let accesses = 0;
  for (const share of stockTurns(state)) {
    held += placed;
    const spent = Math.min(held, spend);
    held -= spent;
    accesses += spent * share;
  }
  return accesses;
}

/** Whether the first counter of `type` on this card has its own price (firstCounter): its count is then part of a trash's price. */
export const firstCounterPriced = (code: string, type?: CounterType): boolean => (type ? FIRST_COUNTER[code]?.[type] !== undefined : FIRST_COUNTER[code] !== undefined);

/** Worth of all the counters of `type` on `card`. With type credit, owner of hosted credits on a card (registry). */
export const countersWorth = (state: GameState, card: CardInstance, type: CounterType, clockReads = false): number => counterSteps(state, card, type, 0, counters(card, type), clockReads);
