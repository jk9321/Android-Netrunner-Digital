import { CardInstance, GameState, ServerState, cardDef, getCardDefinition } from '../core';
import { getCardScript } from '../core/scripts';
import { hiddenFromRunner, openInstalled } from '../core/engine/helpers';
import { ownTurnDamage } from './damageClock';
import { centralBase, centralShare, foundAtMost, hqKnown, onePool, rootAgendaBelief, sureHqCodes } from './hiddenPool';
import { corpNextTurn } from './nextTurnMoney';
import { counterReach, eachRdPlace, requirementAt, turnLeft, type CounterReach } from './serverOdds';
import { stateEntries } from './valueModel';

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

/** The servers an agenda can be scored from, or `serverId` alone if it is one: agendas are installed in remote roots only (rule 3.2.1). */
const agendaServers = (state: GameState, serverId?: string): ServerState[] => Object.values(state.corp.servers).filter(sv => sv.isRemote && (!serverId || sv.id === serverId));

/** What scoreOdds reads besides the grip: `serverId`, scored from that server's root only (as agendaScorable reads it); `codes`, only those agendas; `spare`, the clicks and credits the turn spends on something else. */
interface ScoreAt {
  serverId?: string;
  codes?: readonly string[];
  spare?: { clicks: number; credits: number };
}
/**
 * The chance the Corp's turn the clock reads can score an agenda, as the Runner may know it, against a grip of `grip`
 * cards (an agenda's requirement may read it): one in the Corp's next hand (handHolds), or a remote root card that is one
 * (known, or by rootAgendaBelief), that the turn takes to its requirement (serverOdds.ts counterReach): by itself, or at the
 * chance the Corp holds the counter-placing card or the second agenda it takes (handHolds). The hand and each root card
 * are read as independent. "Can", not "will".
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

/** How far the turn can advance: the same for every agenda asked about, so worked once a board, server and spare (scoreReaches). */
interface Reaches {
  /** A card installed from hand, where there is room for one. */
  hand?: CounterReach;
  /** The root cards that may be an agenda. */
  roots: { card: CardInstance; known: boolean; reach: CounterReach }[];
}

function scoreReaches(state: GameState, serverId?: string, spare = { clicks: 0, credits: 0 }): Reaches | undefined {
  const entries = stateEntries(reachesBySpare, state);
  const key = `${serverId ?? ''}|${spare.clicks}:${spare.credits}`;
  if (!entries.has(key)) entries.set(key, workReaches(state, serverId, spare));
  return entries.get(key);
}
const reachesBySpare = new WeakMap<GameState, Map<string, Reaches | undefined>>();

function workReaches(state: GameState, serverId: string | undefined, spare: { clicks: number; credits: number }): Reaches | undefined {
  const now = state.activePlayer === 'corp' ? [{ clicks: state.corp.clicks, credits: state.corp.credits, next: false }] : [];
  const turns = [{ ...corpNextTurn(state), next: true }, ...now].flatMap(t => turnLeft(t, spare) ?? []);
  const servers = agendaServers(state, serverId);
  if (!turns.length || (serverId && !servers.length)) return undefined;
  // A fresh install into that server only while its root holds nothing but open upgrades (a facedown card may be an asset or agenda)
  const room = !serverId || servers[0].root.every(c => openInstalled(c) && cardDef(c).type_code === 'upgrade');
  const unseen = onePool(state, 'runner').codes.some(isAgendaCode);
  const roots = servers.flatMap(sv =>
    sv.root.flatMap(card => {
      const known = !hiddenFromRunner(card);
      return (known ? isAgendaCode(card.cardCode) : unseen) ? [{ card, known, reach: counterReach(state, turns, card) }] : [];
    })
  );
  return { ...(room ? { hand: counterReach(state, turns) } : {}), roots };
}

/** What `scorable` asks about: `serverId`, scored from that server's root only; `card`, that installed root card alone; `sure`, by itself alone, with no held card or trade counted. */
interface ScorableAt {
  serverId?: string;
  card?: CardInstance;
  sure?: boolean;
}
/**
 * Whether the Corp's turn the clock reads can take an agenda of `code` to its requirement `need`, installed from hand or on a
 * root card it could be (one the Runner can't see, or one known to be it): scoreOdds' reach (counterReach) with no chance on it.
 * Named approximation: copies are not counted, so a Slash and Burn Agriculture in the root may be finished by the same copy from HQ.
 */
export function scorable(state: GameState, code: string, need: number, { serverId, card, sure }: ScorableAt = {}): boolean {
  const reaches = scoreReaches(state, serverId);
  if (!reaches) return false;
  const enough = ({ bare, held, trade }: CounterReach) => bare >= need || (!sure && ((trade ?? -1) >= need || held.some(h => h.to >= need)));
  if (!card && reaches.hand && enough(reaches.hand)) return true;
  return reaches.roots.some(r => (!card || r.card.instanceId === card.instanceId) && (!r.known || r.card.cardCode === code) && enough(r.reach));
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
    for (const { to, codes: placers } of hand.held) {
      const more = within(to);
      if (more.length > bare.length) held = Math.max(held, handHoldsBoth(state, more, placers));
    }
    // The agenda installed and one more to reveal: two agendas in hand
    if (hand.trade !== undefined) held = Math.max(held, Math.min(handHolds(state, within(hand.trade)), handHoldsTwo(state, isAgendaCode)));
  }

  let miss = 1 - held;
  const pool = onePool(state, 'runner');
  const agendas = pool.codes.filter(isAgendaCode);
  for (const { card, known, reach } of reaches.roots) {
    const { bare, trade } = reach;
    // Each way past `bare`, at the chance the Corp holds what it takes
    const more = [...reach.held.map(h => ({ to: h.to, codes: h.codes })), ...(trade !== undefined && trade > bare ? [{ to: trade, codes: agendaCodes(state) }] : [])];
    if (!within(Math.max(bare, ...more.map(m => m.to))).length) continue;
    const belief = known ? 1 : rootAgendaBelief(state, pool, card);
    const kinds = known ? [] : agendasLeft(state, agendas, needs, card);
    const oddsAt = (counters: number) => {
      const done = within(counters);
      return known ? Number(done.includes(card.cardCode)) : (belief * kinds.filter(code => done.includes(code)).length) / kinds.length;
    };
    const alone = oddsAt(bare);
    let odds = alone;
    for (const { to, codes: holds } of more) {
      const there = oddsAt(to);
      if (there > odds) odds = Math.max(odds, alone + handHolds(state, holds) * (there - alone));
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
