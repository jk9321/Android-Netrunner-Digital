import { CardInstance, GameState, advancementRequirement, getCardDefinition, rezCostOf, type RdKnownCard } from '../core';
import { getCardScript } from '../core/scripts';
import { isAdvanceableCode, openInstalled, runnerRootKinds, seenInHand, sureInHand } from '../core/engine/helpers';
import { playCost, playExtraClicks } from '../core/engine/actions/play';
import { rdOddsMarks } from '../core/engine/rdKnowledge';
import { HiddenPool, hqMix, onePool, poolAgendas, poolTraps, rootAgendaChance, rootCounts, sureHqCodes } from './hiddenPool';
import { advancesFrom, corpNextTurn } from './nextTurnMoney';
import { accessDamage } from './effectValues';
import { memo } from './valueModel';
import { P, pricing } from './pricing';
import { CARDS, agendaCountersOf, countersOneUsePlaces, turnStartPlacesOf } from './cards';
import { cardSynergy } from './synergyTags';
import { K } from './params';
import { runFactsOf } from './subroutineCosts';

/**
 * The Runner's read of what an unseen card in a server is, from the cards it can see and the Corp's decklist (hiddenPool):
 * traps (isTrap, accessTrap, trapOdds), a remote root card's agenda and trap shares (remoteAgendaOdds, advancedShares,
 * rootTrapShare, rootDeny), how many counters a Corp turn can put on a card (counterReach) and whether that scores an
 * unadvanced one (bareLiveThreat), R&D's places by the Runner's marks (eachRdPlace) and an HQ access's agenda chance (hqAgendaOdds).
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
 * The deny share of a steal from a facedown remote root card, by what the Runner can see: an advanced card is read as an
 * agenda the Corp is about to score (K.denyRemote). An unadvanced one is read by who decides: in the Corp's own decisions, the
 * Runner it imagines included, it denies as any card in a remote does; in the Runner's, the central share (K.denyCentral). Read
 * by serverValue's root loop and the Corp's run gate (effectValues.ts runnerBreachWorth, through serverValue).
 */
export const rootDeny = (card: Pick<CardInstance, 'advancementCounters'>): number =>
  card.advancementCounters > 0 || pricing().rootSide === 'corp' ? P(K.denyRemote) : P(K.denyCentral);
/**
 * Chance an unseen card in a remote's root is an agenda, as the price of a run on it: hiddenPool.ts rootAgendaChance's
 * check view, with this file's live-threat test (bareLiveThreat) for a remote with no ice. Read by the Runner's own
 * decisions (serverWorth, corpBoardValue's Runner leaf) and the Corp's run gate. An unadvanced card behind ice reads the
 * pool's share, times the measured iced-remote factor behind 2 or more ice (hiddenPool.ts ICED_REMOTE_AGENDA_FACTOR).
 */
export function remoteAgendaOdds(state: GameState, server: { ice: CardInstance[] }, card: CardInstance): number {
  const p = onePool(state, 'runner');
  return rootAgendaChance(state, p, card, 'check', server.ice.length === 0 && bareLiveThreat(state, p, card));
}
/**
 * An advanced unseen root card's shares, as the price of checking it: only agendas and the cards whose text says they
 * can be advanced can carry advancement counters (rule 1.18.3), so the card is one of the pool's agendas (A) or its
 * advanceable non-agenda root codes, assets and upgrades, never ice (N): an agenda at A / (A + N) (hiddenPool.ts
 * rootCounts' check view), a trap at the advanceable traps over A + N (rootTrapShare's split). With neither in the pool
 * the card is an agenda. The belief reads the same share (rootCounts' named approximation for counters an any-card
 * placer put on a card that cannot be advanced, rule 1.18.2). The engine's isAdvanceable is the one owner of "can be
 * advanced".
 */
export function advancedShares(state: GameState): { agenda: number; trap: number } {
  const agenda = rootCounts(state, onePool(state, 'runner')).advanced;
  return { agenda, trap: (1 - agenda) * trapSplit(state).advanced };
}
/**
 * The share of a facedown root card's non-agenda chance that is a trap that springs on access (accessTrap, an asset; a
 * hostile asset whose effect comes at another time, Clearinghouse's or Reaper Function's turn start, is in the rest, an
 * asset to trash, as trapHit prices only the access), one
 * denominator with its agenda share (rootCounts): an unadvanced card is any asset or upgrade of the pool, so traps over
 * the pool's assets and upgrades; an advanced one only an advanceable one, so the advanceable traps over the advanceable assets and upgrades. Memoised per position.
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
 * A facedown remote root card's trap share, given its agenda share (the check: remoteAgendaOdds; the belief:
 * hiddenPool.ts rootAgendaBelief): the rest (1 - agenda) split by the kinds the card can be (trapSplit), so agenda,
 * trap and the rest come from one denominator. None where the root allows only an upgrade (runnerRootKinds).
 */
export function rootTrapShare(state: GameState, card: CardInstance, agenda: number): number {
  if (runnerRootKinds(state, card)?.upgradeOnly) return 0;
  const split = trapSplit(state);
  return (1 - agenda) * (card.advancementCounters > 0 ? split.advanced : split.all);
}
/**
 * Whether the Corp could score an agenda from the unadvanced root card `card` on its next turn (counterReach, a held
 * counter-placing card or a trade counted as there): the lowest requirement among the pool's agendas (requirementAt, the
 * grip as it is). "Could", with a card it might hold, so it errs toward a threat. A function of the board and the card alone.
 */
export function bareLiveThreat(state: GameState, p: HiddenPool, card: CardInstance): boolean {
  return memo(state, `bareLiveThreat:${card.instanceId}`, () => {
    const needs = poolAgendas(p).map(code => requirementAt(state, code, state.runner.grip.length));
    if (!needs.length) return false;
    const { bare, held, trade } = counterReach(state, [{ ...corpNextTurn(state), next: true }], card);
    return Math.max(bare, trade ?? -1, ...held.map(h => h.to)) >= Math.min(...needs);
  });
}

/** A Corp turn to advance with: its next one (`next`: its turn-begin counters still to come), or what is left of its own. */
export interface CorpTurn {
  clicks: number;
  credits: number;
  next: boolean;
}

/** What is left of a Corp turn once `spare` is spent, a click a credit short (5.2.6a), or undefined when it can't be. */
export function turnLeft(t: CorpTurn, spare: { clicks: number; credits: number }): CorpTurn | undefined {
  const short = Math.max(0, spare.credits - t.credits);
  const clicks = t.clicks - spare.clicks - short;
  return clicks < 0 ? undefined : { ...t, clicks, credits: t.credits + short - spare.credits };
}

/** Whether a card's entry places counters (CardAI placesCounters) by a use from HQ: an operation, or an agenda usable there. A fact of the card. */
function placesFromHq(code: string): boolean {
  const entry = CARDS[code];
  if (!entry?.placesCounters) return false;
  const type = getCardDefinition(code).type_code;
  return type === 'operation' || (type === 'agenda' && !!entry.usableFrom?.includes('HQ'));
}

/**
 * The cards the Corp may hold whose use from HQ places counters on an installed card (CardAI placesCounters): an operation
 * the Runner's tags allow (TagUse needs) at what the engine charges to play it now (playExtraClicks: a double's click, less
 * Synchrocyclotron's), or an agenda used from HQ (Slash and Burn Agriculture, a click and its printed 1 credit). `old`: only on a card not installed this turn (Seamless Launch).
 */
function handPlacers(state: GameState): { code: string; places: number; clicks: number; credits: number; old: boolean }[] {
  return memo(state, 'handPlacers', () =>
    [...new Set([...onePool(state, 'runner').codes, ...sureHqCodes(state)].filter(placesFromHq))].flatMap(code => {
      const def = getCardDefinition(code);
      const places = countersOneUsePlaces(code, state);
      if (places <= 0 || (CARDS[code]?.tagUse?.needs ?? 0) > state.runner.tags) return [];
      const card = { cardCode: code } as CardInstance;
      const paid = def.type_code === 'operation' ? { clicks: 1 + playExtraClicks(state, 'corp', card), credits: playCost(state, card) } : { clicks: 1, credits: 1 };
      return [{ code, places, ...paid, old: !!cardSynergy(def).when?.includes('notInstalledThisTurn') }];
    })
  );
}

/** The counters a Corp turn can end with on one card (counterReach). */
export interface CounterReach {
  /** With no card the Corp only might hold: its advances, and the counters a card beside it places as the turn begins. */
  bare: number;
  /** Past `bare`, with one counter-placing card held: each count, and the cards that reach it. */
  held: { to: number; codes: string[] }[];
  /** With one more agenda to trade for a counter (CardAI agendaCounters: Moon Pool), where a card the Runner can see does that. */
  trade?: number;
}

/**
 * How many advancement counters a Corp turn can put on one card by its end, as the Runner may know it: the one reach under
 * every "can the Corp score this next turn" of the Runner (scoreChance.ts scoreOdds and scorable, bareLiveThreat). `card`: an installed
 * root card, from the counters it has; without it, a card installed from hand first (a click, into a new remote, 5.2.6). `turns`: the
 * best of them. Advances cost a click and a credit each, a click for a credit where they run short (advancesFrom, 5.2.6a, f), the
 * same for what a held card (handPlacers) or an unrezzed card's rez costs. Named approximations: one held card or one trade a
 * turn; counters from other installed cards (The Holo Man, Hype Machine), extra clicks and credits from identities and
 * installed cards (Built to Last, Wage Workers), and what a facedown card would do once rezzed (Synchrocyclotron's click off a
 * double) are not read.
 */
export function counterReach(state: GameState, turns: readonly CorpTurn[], card?: CardInstance): CounterReach {
  const starts = card ? turnStarts(state, card) : [];
  const from = card ? card.advancementCounters : 0;
  const install = card ? 0 : 1;
  /** The most counters over the turns, once `use` is paid for. */
  const most = (use: { places: number; clicks: number; credits: number }): number =>
    Math.max(
      -1,
      ...turns.flatMap(t =>
        [{ places: 0, credits: 0 }, ...(t.next ? starts : [])].map(begin => {
          const left = turnLeft(t, { clicks: install + use.clicks, credits: begin.credits + use.credits });
          return left ? from + begin.places + use.places + advancesFrom(left.clicks, left.credits) : -1;
        })
      )
    );
  const bare = most({ places: 0, clicks: 0, credits: 0 });
  const uses = handPlacers(state).flatMap(q => (card || !q.old ? [{ code: q.code, to: most(q) }] : [])).filter(u => u.to > bare);
  const held = [...new Set(uses.map(u => u.to))].map(to => ({ to, codes: uses.filter(u => u.to >= to).map(u => u.code) }));
  const rez = tradeRez(state);
  return { bare, held, ...(rez === undefined ? {} : { trade: most({ places: 1, clicks: 0, credits: rez }) }) };
}

/** The counters the open cards beside root card `card` place on it as the Corp's turn begins (La Costa Grid), and what their rez costs first. */
function turnStarts(state: GameState, card: CardInstance): { places: number; credits: number }[] {
  const root = Object.values(state.corp.servers).find(sv => sv.root.some(c => c.instanceId === card.instanceId))?.root ?? [];
  const placers = root.filter(c => c.instanceId !== card.instanceId && openInstalled(c) && turnStartPlacesOf(c.cardCode));
  const rezzed = placers.filter(c => c.isRezzed).length;
  const unrezzed = placers.filter(c => !c.isRezzed);
  return [
    ...(rezzed ? [{ places: rezzed, credits: 0 }] : []),
    ...(unrezzed.length ? [{ places: placers.length, credits: unrezzed.reduce((n, c) => n + rezCostOf(state, c), 0) }] : []),
  ];
}

/** The rez still to pay for the cheapest open card that trades agendas for counters (Moon Pool; 0 rezzed), or undefined without one. */
function tradeRez(state: GameState): number | undefined {
  return memo(state, 'tradeRez', () => {
    const costs = Object.values(state.corp.servers).flatMap(sv => sv.root.filter(c => openInstalled(c) && agendaCountersOf(c.cardCode)).map(c => (c.isRezzed ? 0 : rezCostOf(state, c))));
    return costs.length ? Math.min(...costs) : undefined;
  });
}

/** An agenda's advancement requirement (the engine's, its own modifier included) as the Corp's turn finds a grip of `grip` cards (an expected grip rounded). */
export const requirementAt = (state: GameState, code: string, grip: number): number =>
  getCardScript(code)?.advancementRequirement
    ? advancementRequirement({ ...state, runner: { ...state.runner, grip: Array(Math.max(0, Math.round(grip))).fill(null) } } as GameState, { cardCode: code } as CardInstance)
    : (getCardDefinition(code).advancement_cost ?? 0);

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
