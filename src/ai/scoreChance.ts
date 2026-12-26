import { CardInstance, GameState, ServerState, advancementRequirement, cardDef, getCardDefinition } from '../core';
import { getCardScript } from '../core/scripts';
import { hiddenFromRunner, openInstalled } from '../core/engine/helpers';
import { CARDS, agendaCountersOf, countersOneUsePlaces, turnStartPlacesOf } from './cards';
import { ownTurnDamage } from './damageClock';
import { centralBase, centralShare, foundAtMost, hqKnown, onePool, rootAgendaBelief, sureHqCodes } from './hiddenPool';
import { advancesFrom, corpNextTurn } from './nextTurnMoney';
import { advanceReach, eachRdPlace } from './serverOdds';
import { cardSynergy } from './synergyTags';
import { memo, stateEntries } from './valueModel';

/**
 * The chance the Corp scores an agenda on its next turn, as the Runner may know it (scoreOdds), and what the Corp's
 * next-turn hand can hold (nextHandCounts): the odds the damage clock (damageClock.ts) reads its hits at.
 */

/** The chance the Corp's next-turn hand holds at least one and at least two unseen cards of `is` (handThreatOdds' draws), `counted` of them already priced. */
export function nextHandCounts(state: GameState, is: (code: string) => boolean, counted = 0): { one: number; two: number } {
  const pool = onePool(state, 'runner');
  const central = centralBase(pool).unseen;
  const unseen = Math.max(0, central - counted);
  const wanted = Math.max(0, centralShare(pool, is) * central - counted);
  // The chance `cards` drawn from the unseen cards hold at most `j` of them
  const most = (cards: number, j: number) => (unseen > 0 ? foundAtMost(unseen, wanted, Math.min(cards, unseen), j) : 1);
  const n = Math.max(0, hqKnown(state).unseen - counted);
  let none = most(n, 0);
  let atMostOne = most(n, 1);
  if (state.activePlayer === 'runner' && state.corp.rd.length > 0) {
    let marked = 0;
    let seen = 0;
    eachRdPlace(state, 0, 1, (e, share) => (marked += is(e.code) ? share : 0), (_, s) => (seen = Math.min(1, s)));
    const other = Math.max(0, seen - marked);
    none = other * most(n, 0) + (1 - seen) * most(n + 1, 0);
    atMostOne = marked * most(n, 0) + other * most(n, 1) + (1 - seen) * most(n + 1, 1);
  }
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  return { one: clamp(1 - none), two: clamp(1 - atMostOne) };
}

/** An agenda's advancement requirement (the engine's, its own modifier included) as the Corp's turn finds a grip of `grip` cards (an expected grip rounded). */
export const requirementAt = (state: GameState, code: string, grip: number): number =>
  getCardScript(code)?.advancementRequirement
    ? advancementRequirement({ ...state, runner: { ...state.runner, grip: Array(Math.max(0, Math.round(grip))).fill(null) } } as GameState, { cardCode: code } as CardInstance)
    : (getCardDefinition(code).advancement_cost ?? 0);

/** The servers an agenda can be scored from, or `serverId` alone if it is one: agendas are installed in remote roots only (rule 3.2.1). */
export const agendaServers = (state: GameState, serverId?: string): ServerState[] => Object.values(state.corp.servers).filter(sv => sv.isRemote && (!serverId || sv.id === serverId));

/** What scoreOdds reads besides the grip: `serverId`, scored from that server's root only (as agendaScorable reads it); `codes`, only those agendas; `spare`, the clicks and credits the turn spends on something else. */
interface ScoreAt {
  serverId?: string;
  codes?: readonly string[];
  spare?: { clicks: number; credits: number };
}
interface CorpTurn {
  clicks: number;
  credits: number;
  /** Whether the turn is still to begin (its turn-begin counters are still to come). */
  next: boolean;
}

/** What is left of a Corp turn once `spare` is spent, a click a credit short (5.2.6a), or undefined when it can't be. */
function turnLeft(t: CorpTurn, spare: { clicks: number; credits: number }): CorpTurn | undefined {
  const short = Math.max(0, spare.credits - t.credits);
  const clicks = t.clicks - spare.clicks - short;
  return clicks < 0 ? undefined : { ...t, clicks, credits: t.credits + short - spare.credits };
}

/** The most counters a turn puts on a card with one use of a counter-placing card played from HQ and the rest on advances, or -1 when it can't pay for the use. */
function placedReach(t: CorpTurn, use: { places: number; clicks: number; credits: number }): number {
  return t.clicks >= use.clicks && t.credits >= use.credits ? use.places + advancesFrom(t.clicks - use.clicks, t.credits - use.credits) : -1;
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
 * the Runner's tags allow (TagUse needs), or an agenda used from HQ (Slash and Burn Agriculture, a click and its printed
 * 1 credit). `old`: only on a card not installed this turn (Seamless Launch).
 */
function handPlacers(state: GameState): { code: string; places: number; clicks: number; credits: number; old: boolean }[] {
  return memo(state, 'handPlacers', () =>
    [...new Set([...onePool(state, 'runner').codes, ...sureHqCodes(state)].filter(placesFromHq))].flatMap(code => {
      const def = getCardDefinition(code);
      const places = countersOneUsePlaces(code, state);
      if (places <= 0 || (CARDS[code]?.tagUse?.needs ?? 0) > state.runner.tags) return [];
      const clicks = 1 + (def.type_code === 'operation' ? (getCardScript(code)?.extraClicks ?? 0) : 0);
      return [{ code, places, clicks, credits: def.type_code === 'agenda' ? 1 : (def.cost ?? 0), old: !!cardSynergy(def).when?.includes('notInstalledThisTurn') }];
    })
  );
}

/**
 * The chance the Corp's turn the clock reads can score an agenda, as the Runner may know it, against a grip of `grip`
 * cards (an agenda's requirement may read it): one in the Corp's next hand (handHolds) that can be installed, advanced and
 * scored in that turn, by advances alone or with one counter-placing card held beside it (handPlacers), or a remote root
 * card that is an agenda (known, or by rootAgendaBelief) its counters and that turn can finish. An open card that trades
 * agendas for counters (CardAI agendaCounters: Moon Pool) adds one for one more agenda in hand; one that places a counter
 * in its own root as the turn begins (La Costa Grid) adds it there. The hand and each root card are read as independent.
 * Named approximations: on an installed card a counter-placing operation of the unseen pool counts as held (advanceReach);
 * counters from other installed cards (The Holo Man, Cohort Guidance Program) are not read. "Can", not "will".
 */
export function scoreOdds(state: GameState, grip: number, at: ScoreAt = {}): number {
  const { serverId, codes, spare = { clicks: 0, credits: 0 } } = at;
  const needs = scoreNeeds(state, grip);
  // A function of the board alone (no pricing frame in the key), and of the grip only through the requirements
  const entries = stateEntries(scoreChances, state);
  const key = `${serverId ?? ''}|${codes?.join() ?? ''}|${spare.clicks}:${spare.credits}|${needs.key}`;
  let odds = entries.get(key);
  if (odds === undefined) entries.set(key, (odds = workScoreOdds(state, needs.of, serverId, codes, spare)));
  return odds;
}
const scoreChances = new WeakMap<GameState, Map<string, number>>();

/** The agenda codes the Runner can't place or knows on the Corp's side. */
const agendaCodes = (state: GameState): string[] => {
  const roots = Object.values(state.corp.servers).flatMap(sv => sv.root.filter(c => isAgendaCode(c.cardCode) && !hiddenFromRunner(c)).map(c => c.cardCode));
  return [...new Set([...onePool(state, 'runner').codes.filter(isAgendaCode), ...sureHqCodes(state).filter(isAgendaCode), ...roots])];
};

/** The requirement of each of those agendas (agendaCodes), at a grip of `grip` cards. */
function scoreNeeds(state: GameState, grip: number): { of: Map<string, number>; key: string } {
  const entries = stateEntries(needsByGrip, state);
  const fixed = entries.get('fixed');
  if (fixed) return fixed;
  const name = String(grip);
  let needs = entries.get(name);
  if (!needs) {
    const of = new Map(agendaCodes(state).map(code => [code, requirementAt(state, code, grip)]));
    needs = { of, key: [...of.values()].join() };
    // With no requirement a script changes, one answer for every grip
    entries.set([...of.keys()].some(code => getCardScript(code)?.advancementRequirement) ? name : 'fixed', needs);
  }
  return needs;
}
const needsByGrip = new WeakMap<GameState, Map<string, { of: Map<string, number>; key: string }>>();
const isAgendaCode = (code: string): boolean => getCardDefinition(code).type_code === 'agenda';

/** A way the turn can reach `to` counters on a card, at the chance the Corp holds what it takes. */
interface Reach {
  to: number;
  chance: (state: GameState) => number;
}
/** How far the turn can advance: the same for every agenda asked about, so worked once a board, server and spare (scoreReaches). */
interface Reaches {
  /** A card installed from hand: by advances alone, with a placer beside it (those reaching at least `to`), with a second agenda traded for a counter. */
  hand?: { bare: number; placed: { to: number; codes: string[] }[]; trade: boolean };
  /** The root cards that may be an agenda, with their counters by the end of the turn. */
  roots: { card: CardInstance; known: boolean; bare: number; more: Reach[] }[];
}

function scoreReaches(state: GameState, serverId: string | undefined, spare: { clicks: number; credits: number }): Reaches | undefined {
  const entries = stateEntries(reachesBySpare, state);
  const key = `${serverId ?? ''}|${spare.clicks}:${spare.credits}`;
  if (!entries.has(key)) entries.set(key, workReaches(state, serverId, spare));
  return entries.get(key);
}
const reachesBySpare = new WeakMap<GameState, Map<string, Reaches | undefined>>();

function workReaches(state: GameState, serverId: string | undefined, spare: { clicks: number; credits: number }): Reaches | undefined {
  const now = state.activePlayer === 'corp' ? [{ clicks: state.corp.clicks, credits: state.corp.credits, next: false }] : [];
  const turns = [{ ...corpNextTurn(state), next: true }, ...now].flatMap(t => turnLeft(t, spare) ?? []);
  if (!turns.length) return undefined;
  const best = (reach: (t: CorpTurn) => number) => Math.max(...turns.map(reach));
  const pool = onePool(state, 'runner');
  const servers = agendaServers(state, serverId);
  if (serverId && !servers.length) return undefined;
  const remotes = agendaServers(state);
  const trades = remotes.some(sv => sv.root.some(c => openInstalled(c) && agendaCountersOf(c.cardCode)));
  const placers = handPlacers(state);

  // From hand: a click installs it, the rest of the turn advances it
  const room = !serverId || servers[0].root.every(c => openInstalled(c) && cardDef(c).type_code === 'upgrade');
  const installed = (t: CorpTurn, reach: (t: CorpTurn) => number) => (t.clicks > 0 ? reach({ ...t, clicks: t.clicks - 1 }) : -1);
  let hand: Reaches['hand'];
  if (room) {
    const bare = best(t => installed(t, u => advancesFrom(u.clicks, u.credits)));
    const reaches = placers.filter(q => !q.old).map(q => ({ code: q.code, to: best(t => installed(t, u => placedReach(u, q))) }));
    const tos = [...new Set(reaches.map(r => r.to))].filter(to => to > bare);
    hand = { bare, placed: tos.map(to => ({ to, codes: reaches.filter(r => r.to >= to).map(r => r.code) })), trade: trades };
  }

  const unseen = pool.codes.some(isAgendaCode);
  const roots = servers.flatMap(sv =>
    sv.root.flatMap(card => {
      const known = !hiddenFromRunner(card);
      if (known ? !isAgendaCode(card.cardCode) : !unseen) return [];
      const starts = sv.root.filter(o => o !== card && openInstalled(o) && turnStartPlacesOf(o.cardCode)).length;
      const on = (reach: (t: CorpTurn) => number) => (card.advancementCounters ?? 0) + best(t => reach(t) + (t.next ? starts : 0));
      const base = (t: CorpTurn) => advanceReach(state, pool, t);
      const more = placers
        .filter(q => isAgendaCode(q.code))
        .map((q): Reach => ({ to: on(t => Math.max(base(t), placedReach(t, q))), chance: s => handHolds(s, [q.code]) }));
      if (trades) more.push({ to: on(t => base(t) + 1), chance: s => handHolds(s, agendaCodes(s)) });
      const bare = on(base);
      return [{ card, known, bare, more: more.filter(m => m.to > bare) }];
    })
  );
  return { hand, roots };
}

function workScoreOdds(state: GameState, needs: Map<string, number>, serverId: string | undefined, codes: readonly string[] | undefined, spare: { clicks: number; credits: number }): number {
  const reaches = scoreReaches(state, serverId, spare);
  if (!reaches) return 0;
  const asked = codes ? [...needs].filter(([code]) => codes.includes(code)) : [...needs];
  /** The agendas read (`codes`) that `counters` finish. */
  const within = (counters: number) => asked.flatMap(([code, need]) => (need <= counters ? code : []));
  let held = 0;
  const { hand } = reaches;
  if (hand) {
    const bare = within(hand.bare);
    held = handHolds(state, bare);
    for (const { to, codes: placers } of hand.placed) {
      const more = within(to);
      if (more.length > bare.length) held = Math.max(held, handHoldsBoth(state, more, placers));
    }
    // The agenda installed and one more to reveal: two agendas in hand
    if (hand.trade) held = Math.max(held, Math.min(handHolds(state, within(hand.bare + 1)), handHoldsTwo(state, isAgendaCode)));
  }

  let miss = 1 - held;
  const pool = onePool(state, 'runner');
  const agendas = pool.codes.filter(isAgendaCode);
  for (const { card, known, bare, more } of reaches.roots) {
    if (!within(Math.max(bare, ...more.map(m => m.to))).length) continue;
    const belief = known ? 1 : rootAgendaBelief(state, pool, card);
    const kinds = known ? [] : agendasLeft(state, agendas, needs, card);
    const oddsAt = (counters: number) => {
      const done = within(counters);
      return known ? Number(done.includes(card.cardCode)) : (belief * kinds.filter(code => done.includes(code)).length) / kinds.length;
    };
    const alone = oddsAt(bare);
    let odds = alone;
    for (const { to, chance } of more) {
      const there = oddsAt(to);
      if (there > odds) odds = Math.max(odds, alone + chance(state) * (there - alone));
    }
    miss *= 1 - odds;
  }
  return 1 - miss;
}

/**
 * The unseen agendas (`agendas`, by copy) a hidden root card can still be: on the Runner's turn it sat through the end of the
 * Corp's turn with its counters, and a score costs no click (1.17.3a), so not one those counters already finish; all of
 * them if that leaves none, and on the Corp's turn, whose counters may be new. Left in: an agenda whose own score does
 * damage (Fujii Asset Retrieval), the one a Corp has a reason to hold until its damage kills; and one whose requirement a script
 * changes (Blood in the Water: the grip), which then is not the grip asked about. Named approximations: a counter placed on
 * the Runner's turn reads as one it sat with, and a score the Corp could not or chose not to take is not read.
 */
function agendasLeft(state: GameState, agendas: readonly string[], needs: Map<string, number>, card: CardInstance): readonly string[] {
  if (state.activePlayer !== 'runner') return agendas;
  const left = agendas.filter(code => (needs.get(code) ?? 0) > (card.advancementCounters ?? 0) || !!getCardScript(code)?.advancementRequirement || ownTurnDamage(state, code) > 0);
  return left.length ? left : agendas;
}

/** The chance the Corp's next-turn hand holds one of `codes`: surely with one the Runner knows is in HQ, else the unseen cards' (nextHandCounts). */
function handHolds(state: GameState, codes: readonly string[]): number {
  if (!codes.length) return 0;
  const entries = stateEntries(handChances, state);
  const key = codes.join();
  let odds = entries.get(key);
  if (odds === undefined) entries.set(key, (odds = sureHqCodes(state).some(code => codes.includes(code)) ? 1 : nextHandCounts(state, code => codes.includes(code)).one));
  return odds;
}
const handChances = new WeakMap<GameState, Map<string, number>>();
/** The chance that hand holds one of `a` and one of `b` (a card of both counts for both). */
const handHoldsBoth = (state: GameState, a: readonly string[], b: readonly string[]): number =>
  Math.max(0, handHolds(state, a) + handHolds(state, b) - handHolds(state, [...new Set([...a, ...b])]));
/** The chance that hand holds two cards of `is`. */
function handHoldsTwo(state: GameState, is: (code: string) => boolean): number {
  const sure = sureHqCodes(state).filter(is).length;
  if (sure >= 2) return 1;
  const { one, two } = nextHandCounts(state, is);
  return sure ? one : two;
}
