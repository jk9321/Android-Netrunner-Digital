import { CardInstance, GameState, SideCode, getCardDefinition } from '../core';
import { certainInArchives, hiddenFromRunner, runnerRootKinds, seenInHand, sureInHand } from '../core/engine/helpers';
import { certainRdMarks } from '../core/engine/rdKnowledge';
import { memo, stateEntries } from './valueModel';
import { corpSeenGrip } from './oracle';

/**
 * Owner of the Corp's hidden-card pool, per viewer (registry row "The Corp's hidden-card
 * pool"). Every reader that asks "what could an
 * unseen Corp card be" (agenda odds and points, trap odds, the ice pool, the tag punisher share, a remote root card's
 * odds, the Corp's own R&D) reads this pool, so they count "unseen" one way.
 *
 * The pool, as a multiset of card codes:
 *  - Runner: the codes of HQ, R&D, facedown Archives, the facedown root cards and the facedown installed ice the Runner
 *    can't see (hiddenFromRunner), less what the engine's marks hold certain: the facedown Archives cards
 *    (certainInArchives), the HQ cards surely there (sureHqCodes), the R&D marks still certain (certainRdMarks). As a
 *    multiset that is the decklist less the public cards less the marks, so no hidden card is read (rule 10.2.2a; a card
 *    seen in a hidden zone is known while surely there, 10.2.2b, 1.12.3). Inside a reply sample it is the sample's own
 *    deal (built from the sample's zones, which the deal only permutes).
 *  - Corp: its R&D (the Corp knows HQ, its installed cards and Archives; as a multiset R&D is the decklist less every card
 *    the Corp knows is elsewhere; never R&D's order, 10.2.2a).
 * Out of every pool: a Corp card removed from the game (rules 4.9.4-4.9.6: inactive, open) and a facedown card hosted on
 * another card (4.1.7c: its location is its host, so no breach reaches it, 7.4.1a; 1.13.2b: it may be on a Runner card).
 *
 * The viewer is always passed by the reader: a Runner-view reader, and the Corp's models of the Runner
 * (boardNeed, the reply's Runner, the Runner's rig in the Corp's leaf, canTank), pass 'runner'; only the Corp's own card
 * formulas and Spin Doctor's `spent` pass 'corp' (tests/u5Pools.test.ts pins the list).
 */
export interface HiddenPool {
  /** The codes the viewer can't place. */
  codes: string[];
  /** Facedown installed ice in `codes`: ice by its position, so out of an unseen central card's odds. */
  hiddenIce: number;
  /** The codes the engine's marks took out (Runner: surely in facedown Archives, HQ or R&D; none for the Corp). */
  removed: string[];
  viewer: SideCode;
}

const pools = new WeakMap<GameState, Map<string, HiddenPool>>();
const typeOf = (code: string): string => getCardDefinition(code).type_code;
const isAgenda = (code: string): boolean => typeOf(code) === 'agenda';

/**
 * The pool for `viewer`, built once per board (a board is never changed after the AI reads it: RULE-NO-MUTATE-AFTER-LEGALITY;
 * through stateEntries, so the test runs freeze an asked board and a test that marks a board after reading it fails loudly).
 * A function of the board alone: no pricing frame in the key.
 */
export function onePool(state: GameState, viewer: SideCode): HiddenPool {
  const entries = stateEntries(pools, state);
  let p = entries.get(viewer);
  if (!p) entries.set(viewer, (p = build(state, viewer)));
  return p;
}

/**
 * The HQ cards the Runner surely knows are there, by code: the agendas and the rest, each class by its sure count
 * (sureInHand, I83), as runs.ts hqKnown counts them. Known approximation (step 0's note 2, kept): the count is by class,
 * so the code taken out can be a copy that left; it only removes a code present in a hidden zone, so it never adds a card.
 */
export function sureHqCodes(state: GameState): string[] {
  const seen = seenInHand(state, 'corp').map(e => e.code);
  const agendas = seen.filter(isAgenda).slice(0, sureInHand(state, 'corp', isAgenda));
  const rest = seen.filter(c => !isAgenda(c)).slice(0, sureInHand(state, 'corp', c => !isAgenda(c)));
  return [...agendas, ...rest];
}

function build(state: GameState, viewer: SideCode): HiddenPool {
  const corp = state.corp;
  if (viewer === 'corp') return { codes: corp.rd.map(c => c.cardCode), hiddenIce: 0, removed: [], viewer };
  const servers = Object.values(corp.servers);
  const ice = servers.flatMap(s => s.ice.filter(hiddenFromRunner));
  const codes = [...corp.hq, ...corp.rd, ...corp.archives.faceDown, ...servers.flatMap(s => s.root.filter(hiddenFromRunner)), ...ice].map(c => c.cardCode);
  const removed: string[] = [];
  const out = (code: string) => {
    const at = codes.indexOf(code);
    if (at >= 0) removed.push(...codes.splice(at, 1));
  };
  for (const [code, n] of certainInArchives(state)) for (let i = 0; i < n; i++) out(code);
  for (const code of sureHqCodes(state)) out(code);
  for (const e of certainRdMarks(state)) out(e.code);
  return { codes, hiddenIce: ice.length, removed, viewer };
}

/**
 * The Runner's cards hidden from the Corp, as the Corp's guesses deal them (runnerReply.ts guessHidden, the reply's and
 * the decision view's deal): `seen`, the grip cards the Corp surely knows are there (corpSeenGrip, rules 10.2.2b,
 * 1.12.3); `unseen`, the rest of the grip then the stack, each in its zone's order (as a multiset the Runner's deck list
 * less its public cards and the seen ones, 10.2.2a: one board's answer is its decision view's); `grip`, how many of
 * `unseen` are in the grip (a public count).
 */
export function runnerHidden(state: GameState, channel: 'threat' | 'reply' = 'reply'): { seen: CardInstance[]; unseen: CardInstance[]; grip: number } {
  const known = corpSeenGrip(state, channel);
  const seen = state.runner.grip.filter(c => known.has(c.instanceId));
  const unseen = [...state.runner.grip.filter(c => !known.has(c.instanceId)), ...state.runner.stack];
  return { seen, unseen, grip: state.runner.grip.length - seen.length };
}

// ------------------------------------------------------------------------------------------------ readings
/** The pool's agenda codes. */
export const poolAgendas = (p: HiddenPool): string[] => p.codes.filter(isAgenda);

/**
 * The unseen central cards (F177): the pool less its facedown installed ice. The hidden ice
 * are `hiddenIce` of the pool's ice codes (`iceIn`), and the Runner can't tell which, so a central card is ice with the
 * pool's ice share left over: `factor` = (iceIn - hiddenIce) / iceIn (0 with no ice code, or fewer than are hidden: a
 * sure-card removal took one). One denominator for both readings below.
 */
function centralBase(p: HiddenPool): { unseen: number; factor: number } {
  const iceIn = p.codes.filter(c => typeOf(c) === 'ice').length;
  return { unseen: Math.max(0, p.codes.length - Math.min(p.hiddenIce, iceIn)), factor: iceIn > 0 ? Math.max(0, iceIn - p.hiddenIce) / iceIn : 0 };
}
const share = (x: number, n: number): number => (n > 0 ? Math.min(1, Math.max(0, x / n)) : 0);

/** An unseen central card (HQ, R&D, facedown Archives): the chance it is an agenda (never ice), and the count that divides. */
export function centralOdds(p: HiddenPool): { odds: number; unseen: number } {
  const { unseen } = centralBase(p);
  return { odds: share(poolAgendas(p).length, unseen), unseen };
}

/** An unseen HQ card's and an unseen R&D card's agenda odds, Runner view (zoneAgendaOdds). */
export interface ZoneOdds {
  hq: number;
  rd: number;
}

/**
 * The one owner of the Runner view's agenda odds by central zone (registry row "Agenda odds, Runner view"): the chance an
 * HQ card the Runner can't place is an agenda, and the same for an R&D card. Every Runner-view reader of an HQ or R&D
 * card's odds (runs.ts serverWorth, hqAgendaOdds' unseen part, bestOfRdWorth; effectValues.ts accessWorth by zone) reads
 * it; the sure cards (hqKnown, certainRdMarks) stay their readers' own. Today both zones read the pool's central odds
 * (centralOdds). Kept per board (memo), a function of the board alone, as onePool.
 */
export function zoneAgendaOdds(state: GameState): ZoneOdds {
  return memo(state, 'zoneAgendaOdds', () => {
    const { odds } = centralOdds(onePool(state, 'runner'));
    return { hq: odds, rd: odds };
  });
}

/**
 * A facedown remote root card: the chance it is an agenda, A / (U + k (A + S)) over the pool (k facedown cards of one
 * root share its one agenda or asset, 4.6.6e; runnerRootKinds: none where the root allows only an upgrade, 3.6.1, 3.2.1, 3.3.1).
 */
export function rootAgendaOdds(state: GameState, p: HiddenPool, card: CardInstance): number {
  const fact = runnerRootKinds(state, card);
  if (fact?.upgradeOnly) return 0;
  const kinds = p.codes.map(typeOf);
  const agendas = kinds.filter(t => t === 'agenda').length;
  const k = 1 + (fact?.joint.length ?? 0);
  const share = kinds.filter(t => t === 'upgrade').length + k * kinds.filter(t => t === 'agenda' || t === 'asset').length;
  return share > 0 ? agendas / share : 0;
}

/** What a facedown installed root card could be: the agenda share of the pool's root kinds, those agendas' typical cost and points, and the rest's mean `keep`. */
export function rootCardOdds(p: HiddenPool, keep: (code: string) => number): { agenda: number; agendaCost: number; agendaPoints: number; other: number } {
  const defs = p.codes.map(c => getCardDefinition(c)).filter(d => d.type_code === 'agenda' || d.type_code === 'asset' || d.type_code === 'upgrade');
  const agendas = defs.filter(d => d.type_code === 'agenda');
  const others = defs.filter(d => d.type_code !== 'agenda');
  const mean = (xs: number[], fallback: number) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : fallback);
  return {
    agenda: defs.length > 0 ? agendas.length / defs.length : 0,
    agendaCost: Math.round(mean(agendas.map(d => d.advancement_cost ?? 3), 3)),
    agendaPoints: mean(agendas.map(d => d.agenda_points ?? 2), 2),
    other: mean(others.map(d => keep(d.code)), 1),
  };
}

/** The pool's traps (codes, by `isTrap`: runs.ts owns what a trap is) and its agendas (count). */
export function poolTraps(p: HiddenPool, isTrap: (code: string) => boolean): { traps: string[]; agendas: number } {
  return { traps: p.codes.filter(isTrap), agendas: poolAgendas(p).length };
}

/** The pool's ice cards, by code (their readers read cardCode only). */
export function poolIce(p: HiddenPool): CardInstance[] {
  return p.codes.filter(c => typeOf(c) === 'ice').map(c => ({ instanceId: '', cardCode: c }) as CardInstance);
}

/**
 * The share of an unseen central card that `which` keeps (the tag punisher share of an HQ card): its non-ice codes, and its
 * ice codes at the central share of the pool's ice (centralBase, F177), over the unseen central cards; in [0, 1].
 */
export function centralShare(p: HiddenPool, which: (code: string) => boolean): number {
  const { unseen, factor } = centralBase(p);
  const hits = p.codes.filter(which);
  const ice = hits.filter(c => typeOf(c) === 'ice').length;
  return share(hits.length - ice + ice * factor, unseen);
}

/** The Corp's own R&D: the chance a card of it is an agenda, those agendas' mean points (0 with none), and how many. */
export function corpRd(state: GameState): { odds: number; points: number; agendas: string[] } {
  const p = onePool(state, 'corp');
  const agendas = poolAgendas(p);
  const points = agendas.length ? agendas.reduce((n, c) => n + (getCardDefinition(c).agenda_points ?? 0), 0) / agendas.length : 0;
  return { odds: p.codes.length > 0 ? Math.min(1, agendas.length / p.codes.length) : 0, points, agendas };
}
