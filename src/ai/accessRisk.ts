import { CardInstance, GameState, cardDef } from '../core';
import { heldWorth, unseenInHand, unseenKey } from './handValues';
import { StealPrice, memo, stolenAgendaCost } from './valueModel';
import { corpRd } from './hiddenPool';
import { PACE, runSuccess, stealOdds } from './effectValues';
import { P, plan } from './pricing';
import { K } from './params';

/**
 * Owner: the Corp's steal and access risk by server (registry row "steal and access risk by server"). Two parts,
 * each server keeping its own rule:
 *  - `runRate` and `breachChance`: how often the Runner runs a server on one of its turns, and gets in;
 *  - `breachPool`: what one breach of it takes (rules 7.3.2-7.3.5, 7.4): the agendas every breach takes (`fixed`: the
 *    root's, and on Archives every agenda there) and, for HQ and R&D, the pool its accesses draw from (`drawn`).
 * Readers keep their own price for a stolen agenda (valueModel stolenAgendaCost's 'runner' or 'swing', corp/pools.ts
 * stealPrice at a win): that split is tracker F263's, not this owner's.
 */

const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';

/**
 * What one breach of a server takes, as the Corp knows it. `fixed`: the agendas every breach takes whatever is accessed
 * (the root's; on Archives every agenda there, faceup or facedown: 7.3.2, 7.3.3). `drawn` (HQ and R&D): the pool each
 * access draws a random card from (7.3.4a, 7.3.5a; R&D in an order the Corp doesn't know, 10.2.2a): its agendas, its
 * size, and `unseen` cards in it the Corp can't place (a card drawn in a look-ahead), priced at R&D's density.
 */
export interface BreachPool {
  fixed: CardInstance[];
  drawn?: { agendas: CardInstance[]; size: number; unseen: number };
}

/** BreachPool's `fixed` part alone (no pool drawn): the root's agendas, and on Archives every agenda there (7.3.2, 7.3.3). */
export function fixedAgendas(state: GameState, id: string): CardInstance[] {
  const server = state.corp.servers[id];
  const root = server ? server.root.filter(isAgenda) : [];
  return id === 'archives' ? [...root, ...[...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(isAgenda)] : root;
}

/**
 * The pool one breach of `id` takes from (BreachPool). `view` 'real': HQ as it is, R&D by the Corp's deck list less every
 * card it knows is elsewhere (hiddenPool.ts corpRd; its pool's size is its agendas over their share), for the run under
 * way (corp/pools.ts). 'safe': a card the Corp drew in a look-ahead is one it can't place (handValues unseenInHand), so
 * HQ is its known cards plus those unseen ones, and R&D the deck with them (centralAccess).
 */
export function breachPool(state: GameState, id: string, view: 'real' | 'safe'): BreachPool {
  const fixed = fixedAgendas(state, id);
  if (id === 'hq') {
    if (view === 'real') return { fixed, drawn: { agendas: state.corp.hq.filter(isAgenda), size: state.corp.hq.length, unseen: 0 } };
    const unseen = unseenInHand(state, 'corp');
    const ids = new Set(unseen.map(c => c.instanceId));
    return { fixed, drawn: { agendas: state.corp.hq.filter(c => !ids.has(c.instanceId) && isAgenda(c)), size: state.corp.hq.length, unseen: unseen.length } };
  }
  if (id === 'rd') {
    if (view === 'safe') {
      const pool = [...state.corp.rd, ...unseenInHand(state, 'corp')];
      return { fixed, drawn: { agendas: pool.filter(isAgenda), size: pool.length, unseen: 0 } };
    }
    const { odds, agendas: codes } = corpRd(state);
    const agendas = codes.map(cardCode => ({ instanceId: '', cardCode }) as CardInstance);
    const size = odds > 0 ? Math.max(codes.length, Math.round(codes.length / odds)) : codes.length;
    return { fixed, drawn: { agendas, size, unseen: 0 } };
  }
  return { fixed };
}

/**
 * One access to HQ as it is and to a card the Corp can't place (R&D, or a card drawn in a look-ahead), each stolen agenda
 * priced by `price` (valueModel stolenAgendaCost: 'runner' the Runner's points on the clock, 'swing' both sides'; 'held'
 * the Runner's points plus, for an agenda the Corp holds in HQ, its worth in the hand, handValues heldWorth: no other
 * owner discounts a held agenda for the Runner turn it spends in HQ, heldWorth reading the remote it will go to): the
 * agendas over the cards of breachPool's 'safe' view (the Corp knows what R&D holds but not its order, and nothing about
 * a card it drew in a look-ahead, which is priced at R&D's density, never by the dealt guess the look-ahead holds).
 */
export function centralAccess(state: GameState, price: StealPrice | 'held'): { hqNow: number; density: number } {
  return memo(state, `centralAccess:${price}:${unseenKey(state)}`, () => {
    const points = price === 'held' ? 'runner' : price;
    const gain = (c: CardInstance) => stolenAgendaCost(state, cardDef(c).agenda_points ?? 1, points);
    const rd = breachPool(state, 'rd', 'safe').drawn!;
    const density = rd.size ? rd.agendas.reduce((n, c) => n + gain(c), 0) / rd.size : 0;
    const hq = breachPool(state, 'hq', 'safe').drawn!;
    const lost = (c: CardInstance) => gain(c) + (price === 'held' ? heldWorth(state, c, 'corp') : 0);
    const hqNow = hq.size ? (hq.agendas.reduce((n, c) => n + lost(c), 0) + hq.unseen * density) / hq.size : 0;
    return { hqNow, density };
  });
}

/**
 * The Runner's runs a turn on HQ by whether HQ has ice (plan.hqRunsByIce), measured on recording 50958196932 (beta
 * 5fa78611, 2,700 Standard games): Runner turns that began with an agenda in HQ and ended, HQ runs that turn. Bare 0.858
 * (1,780 turns), one or more ice 0.320 (15,708: one ice 0.34, two or more 0.22, pooled). Bare v iced is 2x or more in
 * every turn (1-3, 4-6, 7+) by Runner credits (0-4, 5-9, 10+) cell (2.0 to 4.0). One iced row: a second and third
 * ice is not paid for as a rate (Jeff's HQ cap of 2 ice). Counts: /mnt/project-files/netrunner-ai/simple-corp/f338/.
 */
export const HQ_RUNS = { bare: 0.86, iced: 0.32 };

/**
 * The Runner's runs a turn on R&D by whether R&D has ice (plan.rdRunsByIce), from the same recording: every Runner turn
 * that ended, R&D runs that turn. Bare 0.616 (5,107 turns), one or more ice 0.199 (29,354): x3.1 (x4.6 in turns 1-3,
 * x3.3 from turn 7).
 */
export const RD_RUNS = { bare: 0.62, iced: 0.2 };

/**
 * The Runner's runs on `id` a turn, each server by its own rule: HQ, with `state` and plan.hqRunsByIce, HQ_RUNS by
 * whether HQ has ice, else PACE's runs a turn at hqShare; R&D the same with plan.rdRunsByIce (RD_RUNS) and rdShare; Archives holding facedown
 * cards its measured breach rate (PACE.facedownBreach, breaches rather than runs); a remote holding an agenda the entry
 * stealRun (measured on agenda turns behind ice the Runner can afford; `id` undefined: a remote not made yet).
 * PACE.remoteShare stays the generic share of runs on any remote (effectValues runShare, anySuccess). Read alone by what
 * the ice protects (iceValues serverStake, hqRunStake: the stake a run puts at risk, never times the ice's own success)
 * and by breachChance (times the pass odds, runSuccess).
 */
export function runRate(id?: string, state?: GameState): number {
  if (id === 'archives') return PACE.facedownBreach;
  if (id === 'hq') return state && plan().hqRunsByIce ? (state.corp.servers.hq.ice.length ? HQ_RUNS.iced : HQ_RUNS.bare) : PACE.runs * PACE.hqShare;
  if (id === 'rd') return state && plan().rdRunsByIce ? (state.corp.servers.rd.ice.length ? RD_RUNS.iced : RD_RUNS.bare) : PACE.runs * PACE.rdShare;
  return P(K.stealRun);
}

/**
 * How often the Runner gets into `id` on its next turn: its runs there (runRate) times the chance a run gets in. HQ and
 * R&D: runSuccess; Archives: the breach rate already counts it; a remote with an agenda: effectValues stealOdds (the
 * remote's run rate times the pass odds, an open remote 1).
 */
export function breachChance(state: GameState, id: string): number {
  if (id === 'archives') return runRate(id);
  if (id === 'hq' || id === 'rd') return runRate(id, state) * runSuccess(state, id);
  return stealOdds(state, id);
}
