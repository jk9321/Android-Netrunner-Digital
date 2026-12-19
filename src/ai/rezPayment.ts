import { CardInstance, GameState } from '../core';
import { agendaPoints, counters, creditSources, forfeitable, rezCost } from '../core/engine/cardEffects';
import { CARDS, forfeitCreditsOf, rezPaymentOf } from './cards';
import type { RezExtra } from './cards/types';
import { rezzableAside } from './runs';

/**
 * The ways to pay a rez: the one owner of "what does rezzing this card take from the Corp" (docs/ai-priced-quantities.md,
 * AI-REZ-PAYMENT). The rez cost itself is the engine's (`rezCost`: every discount and increase in play, rules 1.16.8);
 * this file adds what the engine pays some other way, from facts on the card entries (`CardAI.rezPayment`,
 * `forfeitCredits`, `holdFacts.rezBadPublicityOrTag`; RULE-PER-CARD-DATA) and the engine's own credit sources:
 *  - credits a card hosts for this rez (Mahkota Langit Grid's recurring credits: `creditSources`, rules 1.10.4);
 *  - an alternative way: forfeit 1 agenda to pay part of the cost (Biawak: 10 credits);
 *  - an additional cost, one of the card's options (Plutus: forfeit 1 agenda or trash 3 cards from HQ; Valentão,
 *    Piranhas: take 1 bad publicity or remove 1 tag; Bloop: derez another harmonic ice);
 *  - what a payment gives back (a forfeited Greenmail gains 4).
 * Pure reads of the board: no prices. Which way is worth it is the reader's question (the rez prompt's answer prices
 * each way's board; a count asks only whether the Corp can pay, `rezSetCost`).
 */

/** An agenda the Corp can forfeit to pay (`forfeitable`: its own agendas in its score area), its points and what the forfeit pays back. */
export interface Forfeit {
  id: string;
  points: number;
  back: number;
}

/** One way to pay a rez. */
export interface RezPayment {
  /** Credits from the Corp's credit pool, paid as the rez is made. */
  pool: number;
  /** Credits from cards that host credits for this rez (Mahkota Langit Grid), by card. */
  hosted: { id: string; credits: number }[];
  /** The agenda forfeited (Biawak's alternative way, Plutus's additional cost). */
  forfeit?: Forfeit;
  /** Credits the payment gains back once it is made (a forfeited Greenmail's 4). */
  back: number;
  /** Additional costs paid, one option of the card's: bad publicity taken, a tag removed, cards trashed from HQ, another harmonic ice derezzed. */
  badPublicity?: 1;
  removeTag?: 1;
  hqTrash?: number;
  derezHarmonic?: 1;
}

/** The Corp's forfeitable agendas, the first to give up first: the fewest points, then the most paid back. */
export function forfeits(state: GameState): Forfeit[] {
  return forfeitable(state)
    .map(c => ({ id: c.instanceId, points: agendaPoints(c), back: forfeitCreditsOf(c.cardCode) }))
    .sort((a, b) => a.points - b.points || b.back - a.back || (a.id < b.id ? -1 : 1));
}

/** The credits cards host for rezzing `card` (creditSources with the rez purpose), by card. */
function hostedFor(state: GameState, card: CardInstance): { id: string; credits: number }[] {
  return creditSources(state, 'corp', { kind: 'rez', card }).map(c => ({ id: c.instanceId, credits: counters(c, 'credit') }));
}

/** Spends `need` from the hosted sources in order, `left` holding what each source still has; returns the credits taken by source. */
function spendHosted(need: number, sources: { id: string; credits: number }[], left: Map<string, number>): { id: string; credits: number }[] {
  const used: { id: string; credits: number }[] = [];
  for (const s of sources) {
    if (need <= 0) break;
    const take = Math.min(need, left.get(s.id) ?? s.credits);
    if (take <= 0) continue;
    left.set(s.id, (left.get(s.id) ?? s.credits) - take);
    used.push({ id: s.id, credits: take });
    need -= take;
  }
  return used;
}

/** The forfeits worth listing as different ways: one per (points, back), the first to give up of each. */
function distinctForfeits(state: GameState): Forfeit[] {
  const seen = new Set<string>();
  return forfeits(state).filter(f => {
    const key = `${f.points}:${f.back}`;
    return !seen.has(key) && !!seen.add(key);
  });
}

/** The additional-cost options of a card (one is paid with the rez), each as the part of a payment it adds; [{}] when none. */
function extraOptions(state: GameState, card: CardInstance, taken?: Forfeit): Partial<RezPayment>[] {
  const extras: RezExtra[] = rezPaymentOf(card.cardCode)?.additional ?? [];
  const out: Partial<RezPayment>[] = [];
  for (const x of extras) {
    if ('forfeit' in x) for (const f of distinctForfeits(state).filter(f => f.id !== taken?.id)) out.push({ forfeit: f });
    else if ('hqTrash' in x) state.corp.hq.length >= x.hqTrash && out.push({ hqTrash: x.hqTrash });
    else out.push({ derezHarmonic: 1 });
  }
  // Liability ice: "take 1 bad publicity or remove 1 tag" (1.14.3a)
  if (CARDS[card.cardCode]?.holdFacts?.rezBadPublicityOrTag) {
    out.push({ badPublicity: 1 });
    if (state.runner.tags > 0) out.push({ removeTag: 1 });
  }
  return extras.length || out.length ? out : [{}];
}

/**
 * Every way the Corp can pay to rez `card` on this board with `credits` in its pool (default: its pool), each with the
 * credits it takes and gives back and the other costs it pays. Empty: the card cannot be rezzed here money aside
 * (rezzableAside: Bloop with no other harmonic ice) or no way is affordable. The rez's timing (approached ice, Front
 * Company's turn) is the reader's: this is the payment alone.
 */
export function rezPayments(state: GameState, card: CardInstance, credits = state.corp.credits): RezPayment[] {
  if (!rezzableAside(state, card)) return [];
  const cost = rezCost(state, card);
  const sources = hostedFor(state, card);
  const hostedTotal = sources.reduce((n, s) => n + s.credits, 0);
  const pays = rezPaymentOf(card.cardCode)?.forfeitPays ?? 0;
  // The credit part: the full cost, or (Biawak) with an agenda forfeited for part of it
  const creditWays: { due: number; forfeit?: Forfeit }[] = [{ due: cost }];
  if (pays > 0 && cost > 0) for (const f of distinctForfeits(state)) creditWays.push({ due: Math.max(0, cost - pays), forfeit: f });
  const ways: RezPayment[] = [];
  for (const w of creditWays) {
    const hosted = spendHosted(Math.min(w.due, hostedTotal), sources, new Map());
    const pool = w.due - hosted.reduce((n, h) => n + h.credits, 0);
    if (pool > credits) continue;
    for (const extra of extraOptions(state, card, w.forfeit)) {
      const forfeit = w.forfeit ?? extra.forfeit;
      ways.push({ ...extra, pool, hosted, ...(forfeit ? { forfeit } : {}), back: forfeit?.back ?? 0 });
    }
  }
  return ways;
}

/** What rezzing a set of cards takes from the Corp's pool (rezSetCost). */
export interface RezSetCost {
  /** Credits from the pool, Infinity when a card of the set cannot be rezzed money aside. */
  pool: number;
  /** Per card of the set, in its order: the pool credits its own rez takes. */
  each: number[];
  /** Credits the payments give back (forfeited Greenmails). */
  back: number;
  /** The agendas forfeited, in the order given up. */
  forfeits: string[];
}

/**
 * Rezzing `cards` one after another (a hold count's rez set): the least credits from the pool, each card's hosted credits
 * spent once between the cards they pay for, and each agenda forfeited at most once. Credits first: an agenda is
 * forfeited (to the card it saves the most on, the first to give up first: `forfeits`) only while the set's pool cost is
 * above `credits`, so a Corp that can pay in credits plans no forfeit and a short one plans the fewest. A forfeit's
 * points are not priced here (the rez prompt's answer prices the ways); the credits it gives back come after the rez
 * (Greenmail's trigger) and are not counted toward the set's own payment.
 */
export function rezSetCost(state: GameState, cards: CardInstance[], credits = state.corp.credits): RezSetCost {
  return rezSetPricer(state, cards)(cards.map((_, i) => i), credits);
}

/**
 * rezSetCost for many sets of the same cards (a hold count's masks): the card facts are read once, and each call prices
 * the set of the cards at `idx` (in that order) against `credits`.
 */
export function rezSetPricer(state: GameState, cards: CardInstance[]): (idx: number[], credits: number) => RezSetCost {
  const facts = cards.map(c => ({ ok: rezzableAside(state, c), cost: rezCost(state, c), pays: rezPaymentOf(c.cardCode)?.forfeitPays ?? 0, sources: hostedFor(state, c) }));
  const pool = facts.some(f => f.pays > 0) ? forfeits(state) : [];
  return (idx, credits) => {
    const set = idx.map(i => facts[i]);
    if (set.some(f => !f.ok)) return { pool: Infinity, each: set.map(() => Infinity), back: 0, forfeits: [] };
    const price = (saved: number[]) => {
      const left = new Map<string, number>();
      const each = set.map((f, i) => {
        const due = Math.max(0, f.cost - saved[i]);
        return f.sources.length ? due - spendHosted(due, f.sources, left).reduce((n, h) => n + h.credits, 0) : due;
      });
      return { each, pool: each.reduce((n, x) => n + x, 0) };
    };
    const saved = set.map(() => 0);
    let best = price(saved);
    const given: Forfeit[] = [];
    // The cards a forfeit can pay for, the one it saves the most on first
    const order = set.map((f, i) => ({ i, save: Math.min(f.pays, f.cost) })).filter(x => x.save > 0).sort((a, b) => b.save - a.save || a.i - b.i);
    for (const { i, save } of order) {
      if (best.pool <= credits || given.length >= pool.length) break;
      saved[i] = save;
      given.push(pool[given.length]);
      best = price(saved);
    }
    return { pool: best.pool, each: best.each, back: given.reduce((n, f) => n + f.back, 0), forfeits: given.map(f => f.id) };
  };
}

/**
 * The board after the Corp pays `payment` to rez (the card itself is left as it is: the caller flips it): the pool less
 * what it paid plus what the payment gave back, the forfeited agenda gone from the score area with its points (rules
 * 1.16, forfeitAgenda), the hosted credits taken off their cards, bad publicity taken and a tag removed. HQ cards
 * trashed and a harmonic ice derezzed are not played out (no count reads them). A shallow copy: `state` is not changed.
 */
export function paidBoard(state: GameState, payment: RezPayment): GameState {
  const f = payment.forfeit;
  const taken = new Map(payment.hosted.map(h => [h.id, h.credits]));
  const pay = (c: CardInstance): CardInstance => (taken.has(c.instanceId) ? { ...c, tokens: { ...c.tokens, credit: counters(c, 'credit') - taken.get(c.instanceId)! } } : c);
  const servers = taken.size
    ? Object.fromEntries(Object.entries(state.corp.servers).map(([id, s]) => [id, { ...s, root: s.root.map(pay), ice: s.ice.map(pay) }]))
    : state.corp.servers;
  return {
    ...state,
    corp: {
      ...state.corp,
      credits: state.corp.credits - payment.pool + payment.back,
      servers,
      ...(f ? { scoreArea: state.corp.scoreArea.filter(c => c.instanceId !== f.id), score: state.corp.score - f.points } : {}),
      ...(payment.badPublicity ? { badPublicity: state.corp.badPublicity + 1 } : {}),
    },
    ...(payment.removeTag ? { runner: { ...state.runner, tags: Math.max(0, state.runner.tags - 1) } } : {}),
  };
}
