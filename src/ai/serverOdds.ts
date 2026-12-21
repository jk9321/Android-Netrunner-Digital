import { CardInstance, GameState, getCardDefinition, type RdKnownCard } from '../core';
import { isAdvanceableCode, runnerRootKinds, seenInHand, sureInHand } from '../core/engine/helpers';
import { rdOddsMarks } from '../core/engine/rdKnowledge';
import { HiddenPool, anyPlacerSeen, hqMix, onePool, poolAgendas, poolTraps, rootAgendaChance, rootCounts } from './hiddenPool';
import { advancesFrom, corpNextTurn } from './nextTurnMoney';
import { accessDamage } from './effectValues';
import { memo } from './valueModel';
import { P } from './pricing';
import { countersOneUsePlaces } from './cards';
import { K } from './params';
import { runFactsOf } from './subroutineCosts';

/**
 * The Runner's read of what an unseen card in a server is, from the cards it can see and the Corp's decklist (hiddenPool):
 * traps (isTrap, accessTrap, trapOdds), a remote root card's agenda and trap shares (remoteAgendaOdds, advancedShares,
 * rootTrapShare, rootDeny), whether the Corp could score from an unadvanced card next turn (bareLiveThreat,
 * advanceReach), R&D's places by the Runner's marks (eachRdPlace) and an HQ access's agenda chance (hqAgendaOdds).
 * The Corp's own view of the same servers is accessRisk.ts's. It reads no value from runs.ts.
 */

/** Corp assets that punish the Runner for accessing or leaving them (the cards an empty-looking remote bluffs with). */
export function isTrap(code: string): boolean {
  const def = getCardDefinition(code);
  return def.type_code === 'asset' && /ambush|hostile/i.test(def.keywords ?? '') && !runFactsOf(code)?.hostileNotTrap; // Idiosyncresis isn't sprung by access
}
/**
 * A trap that springs when the Runner accesses it (Urtica Cipher, Byte!, Esca), not one that fires on the Corp's turn
 * (Clearinghouse): once seen, never worth coming back to access.
 */
export const accessTrap = (code: string): boolean => isTrap(code) && /when the runner accesses this/i.test(getCardDefinition(code).stripped_text ?? '');
/**
 * How likely an unknown installed Corp card is a trap rather than an
 * agenda, counted from the Corp's decklist: the traps still unaccounted for
 * against the traps and agendas still unaccounted for. Unaccounted for
 * means in HQ, R&D, facedown in Archives or installed facedown, and not
 * known to the Runner: a card seen in a hidden zone counts by the marks while
 * it is surely still there, an installed one by what the Runner saw of it.
 */
export function trapOdds(state: GameState): number {
  const { traps, agendas } = unseenTraps(state);
  return traps.length + agendas > 0 ? traps.length / (traps.length + agendas) : 0;
}
/**
 * The traps that spring on access (accessTrap; codes) and agendas (count) still unaccounted for, as trapOdds counts them: the Runner's hidden-card pool
 * (hiddenPool.ts: the decklist less what is public or surely known by the engine's marks; an installed card
 * the Runner accessed is known by its runnerKnows mark, run.ts, so the Runner AI's own map adds nothing).
 */
export const unseenTraps = (state: GameState): { traps: string[]; agendas: number } => poolTraps(onePool(state, 'runner'), accessTrap);
/**
 * The traps the Runner surely knows are in HQ, by code: sureInHand's count of the seen ones, the least damaging in HQ first
 * (the sure part prices the mildest copy, a worse one stays in the shared pool). Read by the HQ access price
 * (centralTraps). The pool (hiddenPool.ts sureHqCodes) takes the sure HQ cards out by class, in seen order; where the two
 * pick different seen traps of one class, a trap can be in both (named approximation).
 */
export const sureHqTraps = (state: GameState): string[] =>
  seenInHand(state, 'corp')
    .map(e => e.code)
    .filter(isTrap)
    .sort((a, b) => accessDamage(state, a, 0, 'hq') - accessDamage(state, b, 0, 'hq'))
    .slice(0, sureInHand(state, 'corp', isTrap));
export const fittingTraps = (state: GameState, advancements: number): string[] =>
  unseenTraps(state).traps.filter(c => advancements === 0 || isAdvanceableCode(c));
/**
 * The Runner's deny share for a steal from a facedown remote root card, by what it can see: an advanced card is read as
 * an agenda the Corp is about to score (K.denyRemote), an unadvanced one at the central share (K.denyCentral). Read by
 * serverValue's root loop and the Corp's run gate (effectValues.ts runnerBreachWorth, through serverValue).
 */
export const rootDeny = (card: Pick<CardInstance, 'advancementCounters'>): number => (card.advancementCounters > 0 ? P(K.denyRemote) : P(K.denyCentral));
/**
 * Chance an unseen card in a remote's root is an agenda, as the price of a run on it: hiddenPool.ts rootAgendaChance's
 * check view, with this file's live-threat test (bareLiveThreat) for a remote with no ice. Read by the Runner's own
 * decisions (serverWorth, corpBoardValue's Runner leaf) and the Corp's run gate. An unadvanced card behind ice reads the
 * pool's share, times the measured iced-remote factor behind 2 or more ice (hiddenPool.ts ICED_REMOTE_AGENDA_FACTOR).
 */
export function remoteAgendaOdds(state: GameState, server: { ice: CardInstance[] }, card: CardInstance): number {
  const p = onePool(state, 'runner');
  return rootAgendaChance(state, p, card, 'check', server.ice.length === 0 && bareLiveThreat(state, p));
}
/**
 * An advanced unseen root card's shares, as the price of checking it: only agendas and the cards whose text says they
 * can be advanced can carry advancement counters (rule 1.18.3), so the card is one of the pool's agendas (A) or its
 * advanceable non-agenda root codes, assets and upgrades, never ice (N): an agenda at A / (A + N) (hiddenPool.ts
 * rootCounts' check view), a trap at the advanceable traps over A + N (rootTrapShare's split). With neither in the pool
 * the card is an agenda. Counters an any-card placer put on a card that cannot be advanced (rule 1.18.2) move the BELIEF
 * only (rootCounts): the check keeps A / (A + N), so an advanced card stays worth checking. The engine's isAdvanceable is
 * the one owner of "can be advanced".
 */
export function advancedShares(state: GameState): { agenda: number; trap: number } {
  const agenda = rootCounts(state, onePool(state, 'runner')).advanced.check;
  return { agenda, trap: (1 - agenda) * trapSplit(state).advanced };
}
/**
 * The share of a facedown root card's non-agenda chance that is a trap that springs on access (accessTrap, an asset; a
 * hostile asset whose effect comes at another time, Clearinghouse's or Reaper Function's turn start, is in the rest, an
 * asset to trash, as trapHit prices only the access), one
 * denominator with its agenda share (rootCounts): an unadvanced card is any asset or upgrade of the pool, so traps over
 * the pool's assets and upgrades; an advanced one in the check view (and in the belief while no any-card placer is
 * seen) only an advanceable one, so the advanceable traps over the advanceable assets and upgrades. Memoised per position.
 */
function trapSplit(state: GameState): { all: number; advanced: number } {
  return memo(state, 'trapSplit', () => {
    const p = onePool(state, 'runner');
    const { assets, upgrades, advAssets, advUpgrades } = rootCounts(state, p).pool;
    const traps = p.codes.filter(accessTrap);
    const advTraps = traps.filter(isAdvanceableCode).length;
    return { all: assets + upgrades > 0 ? traps.length / (assets + upgrades) : 0, advanced: advAssets + advUpgrades > 0 ? advTraps / (advAssets + advUpgrades) : 0 };
  });
}
/**
 * A facedown remote root card's trap share, given its agenda share in `view` (the check: remoteAgendaOdds; the belief:
 * hiddenPool.ts rootAgendaBelief): the rest (1 - agenda) split by the kinds the card can be (trapSplit), so agenda,
 * trap and the rest come from one denominator. None where the root allows only an upgrade (runnerRootKinds).
 */
export function rootTrapShare(state: GameState, card: CardInstance, agenda: number, view: 'check' | 'belief'): number {
  if (runnerRootKinds(state, card)?.upgradeOnly) return 0;
  const split = trapSplit(state);
  const advanceable = card.advancementCounters > 0 && !(view === 'belief' && anyPlacerSeen(state));
  return (1 - agenda) * (advanceable ? split.advanced : split.all);
}
/**
 * Whether the Corp could score an agenda from an unadvanced card on its next turn: the advances its next turn pays for
 * (nextTurnMoney.ts corpNextTurn, bonus clicks and known turn-start income included; advancesFrom, 5.2.6a, f), or one click spent on the
 * operation in the Runner's unseen pool that places counters (Seamless Launch: 2, its printed cost paid first), reach the
 * lowest printed advancement requirement among the pool's agendas. The requirement is the printed one and the
 * operation's own play conditions are not read, so it errs toward a threat. A function of the board alone.
 */
export function bareLiveThreat(state: GameState, p: HiddenPool): boolean {
  return memo(state, 'bareLiveThreat', () => liveThreat(state, p));
}
function liveThreat(state: GameState, p: HiddenPool): boolean {
  const needs = poolAgendas(p).map(code => getCardDefinition(code).advancement_cost ?? Infinity);
  if (!needs.length) return false;
  return advanceReach(state, p, corpNextTurn(state)) >= Math.min(...needs);
}
/**
 * The most advancement counters a Corp turn of `clicks` and `credits` can put on one card already installed: its
 * advances (advancesFrom, 5.2.6a, f), or one click spent on an operation in the Runner's unseen pool that places
 * counters (Seamless Launch: 2, its printed cost paid first) and the rest on advances. The operation's own play
 * conditions are not read, so it errs toward a threat. Read by liveThreat and the damage clock's scorable test
 * (effectValues.ts agendaScorable).
 */
export function advanceReach(state: GameState, p: HiddenPool, { clicks, credits }: { clicks: number; credits: number }): number {
  let reach = advancesFrom(clicks, credits);
  for (const code of p.codes) {
    const def = getCardDefinition(code);
    const places = def.type_code === 'operation' ? countersOneUsePlaces(code, state) : 0;
    const rest = places > 1 && clicks > 0 ? advancesFrom(clicks - 1, credits - (def.cost ?? 0)) : -1;
    if (rest >= 0) reach = Math.max(reach, rest + places);
  }
  return reach;
}
/**
 * R&D's places `from` .. `from + accesses - 1` (rules 7.4.7a: top down), read against the Runner's marks for R&D's odds
 * (rdOddsMarks: a card seen before a shuffle is in R&D at 1 / n0 a place, not where an exact mark is; a placed mark that
 * may have left prices as unseen, a share keeps its odds). For each place, `onMark` for every mark that can hold it with
 * its share there, then `onPlace` with the place's seen share (the sum of those shares). The one place loop of rdWorth
 * and rdWin.
 */
export function eachRdPlace(state: GameState, from: number, accesses: number, onMark: (e: RdKnownCard, share: number, i: number) => void, onPlace: (i: number, seen: number) => void): void {
  const marks = rdOddsMarks(state);
  const exact = new Set(marks.filter(e => !e.n0 && e.lo === e.hi).map(e => e.lo));
  for (let i = from; i < Math.min(from + accesses, state.corp.rd.length); i++) {
    let seen = 0;
    for (const e of marks) {
      if (i < e.lo || i > e.hi || (e.n0 && exact.has(i))) continue;
      const share = 1 / (e.n0 ?? e.hi - e.lo + 1);
      seen += share;
      onMark(e, share, i);
    }
    onPlace(i, seen);
  }
}
/**
 * The chance a random HQ access is an agenda, counting the cards the Runner knows are in HQ (accessed there,
 * or revealed) at what they are and only the rest at `odds`, an unseen HQ card's (hiddenPool.ts zoneAgendaOdds).
 */
export function hqAgendaOdds(state: GameState, odds: number): number {
  // The seen cards surely still there, agendas and the rest (hiddenPool.ts hqKnown; 10.2.2b, 1.12.3)
  return hqMix(state, k => Math.min(k.agendas, k.known), unseen => unseen * odds, odds);
}
export const isAgendaCode = (code: string) => getCardDefinition(code).type_code === 'agenda';
