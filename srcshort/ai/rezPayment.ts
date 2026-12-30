import { CardInstance, GameState, activePrompt, cardDef, findCardAnywhere } from '../core';
import { agendaPoints, counters, creditSources, forfeitable, rezCost } from '../core/engine/cardEffects';
import { WINNING_SCORE } from '../core/engine/helpers';
import { corpPointScale, pointGain, progress, stealWins } from './valueModel';
import { forfeitCreditsOf, rezPaymentOf } from './cards';
import { rezzableAside } from './iceCosts';

/**
 * The ways to pay a rez: the one owner of "what does rezzing this card take from the Corp" (docs/ai-priced-quantities.md,
 * AI-REZ-PAYMENT). The rez cost itself is the engine's (`rezCost`: every discount and increase in play, rules 1.16.8);
 * this file adds what the engine pays some other way, from facts on the card entries (`CardAI.rezPayment.forfeitPays`,
 * `forfeitCredits`; RULE-PER-CARD-DATA) and the engine's own credit sources:
 *  - credits a card hosts for this rez (Mahkota Langit Grid's recurring credits: `creditSources`, rules 1.10.4);
 *  - an alternative way: forfeit 1 agenda to pay part of the cost (Biawak: 10 credits);
 *  - what a forfeit gives back (a forfeited Greenmail gains 4).
 * Additional costs (Plutus, Bloop: `CardAI.rezPayment.additional`) have no reader here: no count prices
 * them. The liability ice's bad publicity or tag is the hold walk's (`holdFacts.rezBadPublicityOrTag`, corp/hold.ts).
 * One price decides whether an agenda is worth forfeiting where the Corp could also pay in credits (`forfeitTaken`):
 * the rez-cost prompt's answer (prompts.ts, through corpPorts.rezCostAnswer) and every count (`rezSetCost`) read it, so
 * the Corp plans the way it pays.
 */

/** An agenda the Corp can forfeit to pay (`forfeitable`: its own agendas in its score area), its points and what the forfeit pays back. */
export interface Forfeit {
  id: string;
  points: number;
  back: number;
}

/** The Corp's forfeitable agendas, the first to give up first: the fewest points, then the most paid back. */
export function forfeits(state: GameState): Forfeit[] {
  return forfeitable(state)
    .map(c => ({ id: c.instanceId, points: agendaPoints(c), back: forfeitCreditsOf(c.cardCode) }))
    .sort((a, b) => a.points - b.points || b.back - a.back || (a.id < b.id ? -1 : 1));
}

/**
 * The forfeit takes the point the Corp needs to win soon (rules 1.7.2a: the Corp wins at its winning score, progress):
 * an agenda installed now wins when scored with the Corp's points, and would not with `f` forfeited.
 */
export function forfeitCostsWin(state: GameState, f: Forfeit): boolean {
  const left = WINNING_SCORE - progress(state, 'corp');
  return Object.values(state.corp.servers).some(sv =>
    sv.root.some(c => cardDef(c).type_code === 'agenda' && agendaPoints(c) >= left && agendaPoints(c) < left + f.points),
  );
}

/**
 * The one price of an alternative forfeit (Biawak: forfeit 1 agenda to pay `saved` credits of the rez cost) where the
 * Corp can pay in credits too: the forfeit is taken when the credits it keeps (`saved`, plus what the forfeit pays back:
 * Greenmail's 4) are worth at least the agenda's points, each credit at the credit slide's anchor (1 at the need:
 * valueModel creditSlide) and the points at the value model's step for the Corp's score (pointGain, corpPointScale),
 * never when it takes the point the Corp needs to win soon (forfeitCostsWin). A Greenmail for Biawak's 10 is taken; a
 * 3-point agenda is not. Read by the rez-cost prompt's answer (rezCostAnswer) and the counts (rezSetPricer).
 */
export function forfeitTaken(state: GameState, f: Forfeit, saved: number): boolean {
  if (forfeitCostsWin(state, f)) return false;
  const corp = progress(state, 'corp');
  return saved + f.back >= pointGain(corp - f.points, f.points) * corpPointScale('corp');
}

/**
 * The answer to an ice's own rez-cost prompt where one agenda forfeited pays part of the cost (Biawak; 1.16.2e): the
 * first agenda to give up (`forfeits` order) when forfeitTaken takes it, else paying in full, else (short of the full
 * cost) the first agenda to give up. Undefined for any other prompt. corpPorts.rezCostAnswer (prompts.ts reads it).
 */
export function rezCostAnswer(state: GameState): string | undefined {
  const p = activePrompt(state);
  if (!p || p.side !== 'corp' || p.kind !== 'effect_choice' || !('source' in p)) return undefined;
  const pays = rezPaymentOf(p.source.cardCode)?.forfeitPays ?? 0;
  const card = pays > 0 ? findCardAnywhere(state, p.source.instanceId) : undefined;
  if (!card) return undefined;
  const offered = new Set(p.options.map(o => o.id));
  const ways = forfeits(state);
  // The rez-cost question alone: every option pays (credits or an agenda), never a subroutine's choice
  if (![...offered].every(id => id === 'pay' || ways.some(f => f.id === id))) return undefined;
  const first = ways.find(f => offered.has(f.id));
  if (first && forfeitTaken(state, first, Math.min(pays, rezCost(state, card)))) return first.id;
  if (offered.has('pay')) return 'pay';
  return first?.id;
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
 * Rezzing `cards` one after another (a hold count's rez set): what it takes from the pool, each card's hosted credits
 * spent once between the cards they pay for, and each agenda forfeited at most once (to the card it saves the most on,
 * the first to give up first: `forfeits`). An agenda is forfeited where the rez-cost prompt would take it (forfeitTaken:
 * the Corp pays the way it plans), and further agendas only while the set's pool cost is above `credits` (the only way
 * a short Corp can pay). The credits a forfeit gives back come after the rez (Greenmail's trigger) and are not counted
 * toward the set's own payment.
 */
export function rezSetCost(state: GameState, cards: CardInstance[], credits = state.corp.credits): RezSetCost {
  return rezSetPricer(state, cards)(cards.map((_, i) => i), credits);
}

/** `paid` (rezSetCost of `card`) forfeits an agenda only because the Corp is short: with the credits it would keep it (forfeitTaken). */
export const forfeitForced = (state: GameState, card: CardInstance, paid: RezSetCost): boolean =>
  paid.forfeits.length > 0 && rezSetCost(state, [card], Infinity).forfeits.length < paid.forfeits.length;

/**
 * Stopping a run is worth the agendas `paid` forfeits: the `reach` points it could take win the Runner the game (stealWins,
 * rules 1.7.2a), or the agendas in the root it breaches (`rootPoints`) are worth more points than the forfeit.
 */
export const forfeitSaves = (state: GameState, paid: RezSetCost, reach: number, rootPoints: number): boolean =>
  stealWins(state, reach) || rootPoints > forfeits(state).reduce((n, f) => n + (paid.forfeits.includes(f.id) ? f.points : 0), 0);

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
      const next = pool[given.length];
      if (!next || (best.pool <= credits && !forfeitTaken(state, next, save))) break;
      saved[i] = save;
      given.push(next);
      best = price(saved);
    }
    return { pool: best.pool, each: best.each, back: given.reduce((n, f) => n + f.back, 0), forfeits: given.map(f => f.id) };
  };
}
