import { CardInstance, GameState, cardDef } from '../core';
import { heldWorth, unseenInHand, unseenKey } from './handValues';
import { StealPrice, memo, perTurn, stolenAgendaCost } from './valueModel';
import { corpRd } from './hiddenPool';
import { PACE, runShare, runSuccess, stealOdds, virusWait } from './effectValues';
import { P } from './pricing';
import { K } from './params';

/**
 * Owner: the Corp's steal and access risk by server (registry row "steal and access risk by server"). Two parts,
 * each server keeping its own rule:
 *  - `runRate` and `breachChance`: how often the Runner runs a server on one of its turns, and gets in;
 *  - `breachPool`: what one breach of it takes (rules 7.3.2-7.3.5, 7.4): the agendas every breach takes (`fixed`: the
 *    root's, and on Archives every agenda there) and, for HQ and R&D, the pool its accesses draw from (`drawn`).
 * Readers keep their own price for a stolen agenda (valueModel stolenAgendaCost's 'runner' or 'swing', corp/pools.ts
 * stealPrice at a win): that split is not this owner's.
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
 * The Runner's runs on `id` a turn, each server by its own rule: HQ and R&D PACE's runs a turn at their shares
 * (hqShare, rdShare); Archives holding facedown cards its measured breach rate (PACE.facedownBreach, breaches rather
 * than runs); a remote holding an agenda the entry stealRun (measured on agenda turns behind ice the Runner can afford;
 * `id` undefined: a remote not made yet). PACE.remoteShare stays the generic share of runs on any remote (effectValues
 * runShare, anySuccess). Read alone by what the ice protects (iceValues serverStake, hqRunStake: the stake a run puts
 * at risk, never times the ice's own success) and by breachChance.
 */
export function runRate(id?: string): number {
  if (id === 'archives') return PACE.facedownBreach;
  if (id === 'hq') return PACE.runs * PACE.hqShare;
  if (id === 'rd') return PACE.runs * PACE.rdShare;
  return P(K.stealRun);
}

/**
 * How much of what counters on an ice of server `id` save the Runner there counts: its encounters over the turns the
 * counters last, at most the whole. PACE's runs a turn at the server's share of them (runShare: 0 on a remote with nothing
 * in its root), over up to 3 turns, each at the risk of a purge (virusWait).
 */
export const encounterShare = (state: GameState, id: string): number => Math.min(1, perTurn(state, PACE.runs * runShare(state, id), 'runner', 0, 3, virusWait()));

/**
 * How often the Runner gets into `id` on its next turn: its runs there (runRate) times the chance a run gets in. HQ and
 * R&D: runSuccess; Archives: the breach rate already counts it; a remote with an agenda: effectValues stealOdds (the
 * remote's run rate times the pass odds, an open remote 1).
 */
const pileBreach = (n: number): number => (n >= 7 ? 0.45 : n >= 5 ? 0.33 : n === 4 ? 0.25 : n === 3 ? 0.17 : n === 2 ? 0.12 : 0.09);
export function breachChance(state: GameState, id: string): number {
  if (id === 'archives') return pileBreach(state.corp.archives.faceDown.length);
  if (id === 'hq' || id === 'rd') return runRate(id) * runSuccess(state, id);
  return stealOdds(state, id);
}
