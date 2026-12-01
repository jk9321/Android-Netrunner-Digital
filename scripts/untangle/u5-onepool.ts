/**
 * Untangle U5 step 0 (brief netrunner-ai/untangle/briefs/u5-shared-pools-count.md rev 0): the one pool of the Corp's
 * hidden cards, built once, and the site hook every counted reader goes through in the script's trees. Measurement only:
 * this file is copied into each scratch tree as `src/ai/u5onepool.ts` (its `../../src/` imports rewritten), never into
 * the repo's src, and `ARM` is set per tree (u5-arms.ts).
 *
 * The one pool, per viewer (brief, step 0b):
 *  - Runner: the decklist less what is open to the Runner (scored, Archives faceup, rezzed or faceup or known installed
 *    cards; installed ice by position is counted apart as `hiddenIce`), less what the engine's marks hold certain: the
 *    facedown Archives cards (certainInArchives), the HQ cards surely there (sureInHand per class, as runs.ts hqKnown and
 *    sureHqAgendas read them: agendas and the rest), the R&D marks still certain (certainRdMarks). Built as the codes of the
 *    hidden zones less those marks: the same multiset as the decklist less the public cards, so no hidden card is read
 *    (rule 10.2.2a), and inside a reply sample it is the sample's own deal.
 *  - Corp: its R&D (the Corp knows HQ, its installed cards and Archives; never R&D's order). As a multiset R&D is the
 *    decklist less every card the Corp knows is elsewhere, the pool corp/pools.ts rdAgendas reads.
 * An unseen central card is an agenda at A / (pool - hiddenIce): installed ice is ice by its position (countAgendaOdds'
 * plan.unseenOdds shape), the facedown root cards stay in (they may be agendas).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { CardInstance, GameState, SideCode } from '../../src/core';
import { getCardDefinition } from '../../src/core';
import { certainInArchives, hiddenFromRunner, runnerRootKinds, seenInHand, sureInHand } from '../../src/core/engine/helpers';
import { certainRdMarks } from '../../src/core/engine/rdKnowledge';
import { pricing } from '../../src/ai/pricing';

/**
 * The tree's arm (u5-arms.ts writes it): 'Bp' records every site, an arm name reads the pool at its sites, and 'X' (the
 * shared arms tree) reads the arm the script sets in `globalThis.__u5arm` before each ask (one tree for every arm: memory).
 */
export const ARM: string = 'U5_ARM';
const G = globalThis as any;
const armNow = (): string => (ARM === 'X' ? (G.__u5arm ?? '') : ARM);
const typeOf = (code: string): string => getCardDefinition(code).type_code;
const isAgenda = (code: string): boolean => typeOf(code) === 'agenda';

export interface OnePool {
  codes: string[];
  /** Installed ice the viewer can't see: ice by position, so out of a central card's odds. */
  hiddenIce: number;
  /** The codes the engine's marks took out (Runner view): surely in HQ, R&D or facedown Archives. */
  removed: string[];
  viewer: SideCode;
}

const pools = new WeakMap<GameState, Partial<Record<SideCode, OnePool>>>();

export function onePool(state: GameState, viewer: SideCode): OnePool {
  let m = pools.get(state);
  if (!m) pools.set(state, (m = {}));
  return (m[viewer] ??= build(state, viewer));
}

/** The HQ cards the Runner surely knows are there, by code (runs.ts sureHqAgendas, and the rest the same way: hqKnown's classes). */
export function sureHqCodes(state: GameState): string[] {
  const seen = seenInHand(state, 'corp').map(e => e.code);
  const agendas = seen.filter(isAgenda).slice(0, sureInHand(state, 'corp', isAgenda));
  const rest = seen.filter(c => !isAgenda(c)).slice(0, sureInHand(state, 'corp', c => !isAgenda(c)));
  return [...agendas, ...rest];
}

function build(state: GameState, viewer: SideCode): OnePool {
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

/** The viewer by the pricing frame: the deciding side (the Corp's own twin under the Corp's decision), the Runner outside one. */
export const sideViewer = (): SideCode => (pricing().side === 'corp' ? 'corp' : 'runner');

// ------------------------------------------------------------------------------------------------ the pool's readings
/** An unseen central card: the agenda odds and the count they divide by. */
export function central(p: OnePool): { odds: number; unseen: number; agendas: number } {
  const agendas = p.codes.filter(isAgenda).length;
  const unseen = Math.max(0, p.codes.length - p.hiddenIce);
  return { odds: unseen > 0 ? agendas / unseen : 0, unseen, agendas };
}
/** The mean points of the pool's agendas (2 with none, as countAgendaOdds). */
export function points(p: OnePool): number {
  const a = p.codes.filter(isAgenda);
  return a.length ? a.reduce((n, c) => n + (getCardDefinition(c).agenda_points ?? 0), 0) / a.length : 2;
}
/** effectValues agendaOdds read from the whole pool: odds and unseen (arm Ab: the marks and the open board out), or points only (arm Apts). */
export function agendaOddsOf<T extends { odds: number; points: number; unseen: number }>(p: OnePool, own: T, withPoints: boolean): T {
  const c = central(p);
  return withPoints ? { ...own, points: points(p) } : { ...own, odds: c.odds, unseen: c.unseen };
}
/**
 * effectValues agendaOdds with only the engine's marks taken out of today's count (arm A: R-178, R-98), the rest of its
 * shape kept (the decklist less scored and Archives faceup; installed cards in, plan.unseenOdds off). The Corp's pool
 * (arm Ac under the Corp's own decision) is its R&D, whole.
 */
export function marksOut<T extends { odds: number; points: number; unseen: number }>(p: OnePool, own: T): T {
  if (p.viewer === 'corp') {
    const c = central(p);
    return { ...own, odds: c.odds, unseen: c.unseen };
  }
  const left = own.odds * own.unseen;
  const unseen = Math.max(0, own.unseen - p.removed.length);
  const agendas = Math.max(0, left - p.removed.filter(isAgenda).length);
  return { ...own, odds: unseen > 0 ? agendas / unseen : 0, unseen };
}
/** A facedown remote root card: remoteAgendaOdds' joint shape A / (U + k (A + S)) over the pool (rule 4.6.6e). */
export function rootOdds(state: GameState, p: OnePool, card: CardInstance): number {
  const fact = runnerRootKinds(state, card);
  if (fact?.upgradeOnly) return 0;
  const kinds = p.codes.map(typeOf);
  const agendas = kinds.filter(t => t === 'agenda').length;
  const k = 1 + (fact?.joint.length ?? 0);
  const share = kinds.filter(t => t === 'upgrade').length + k * kinds.filter(t => t === 'agenda' || t === 'asset').length;
  return share > 0 ? agendas / share : 0;
}
/** runs.ts iceBump, copied (measurement only): the Corp guards agendas more than assets. */
export const iceBump = (base: number, server: { ice: CardInstance[] }): number => Math.min(0.9, base + (1 - base) * Math.min(0.45, 0.15 * server.ice.length));
/** evaluate hiddenCardOdds read from the pool. */
export function hiddenOdds(p: OnePool, keep: (code: string) => number): { agenda: number; agendaCost: number; agendaPoints: number; other: number } {
  const defs = p.codes.map(c => getCardDefinition(c)).filter(d => d.type_code === 'agenda' || d.type_code === 'asset' || d.type_code === 'upgrade');
  const agendas = defs.filter(d => d.type_code === 'agenda');
  const others = defs.filter(d => d.type_code !== 'agenda');
  const mean = (xs: number[], f: number) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : f);
  return {
    agenda: defs.length > 0 ? agendas.length / defs.length : 0,
    agendaCost: Math.round(mean(agendas.map(d => d.advancement_cost ?? 3), 3)),
    agendaPoints: mean(agendas.map(d => d.agenda_points ?? 2), 2),
    other: mean(others.map(d => keep(d.code)), 1),
  };
}
/** runs.ts unseenTraps read from the pool. */
export function traps(p: OnePool, isTrap: (code: string) => boolean): { traps: string[]; agendas: number } {
  return { traps: p.codes.filter(isTrap), agendas: p.codes.filter(isAgenda).length };
}
export const trapOddsOf = (t: { traps: string[]; agendas: number }): number => (t.traps.length + t.agendas > 0 ? t.traps.length / (t.traps.length + t.agendas) : 0);
/** runs.ts unseenIcePool read from the pool (by code: its readers read cardCode only). */
export function icePool(p: OnePool): CardInstance[] {
  return p.codes.filter(c => typeOf(c) === 'ice').map(c => ({ instanceId: '', cardCode: c }) as CardInstance);
}
/** The tag punisher share of an unseen HQ card (evaluate.ts tagLoss's Runner branch) from the pool. */
export function tagShare(p: OnePool, punishes: (code: string) => boolean): number {
  const n = Math.max(0, p.codes.length - p.hiddenIce);
  return n ? p.codes.filter(punishes).length / n : 0;
}
/** corp/pools.ts rdAgendaOdds read from the Corp's pool. */
export function corpRd(p: OnePool): { odds: number; points: number } {
  const a = p.codes.filter(isAgenda);
  const pts = a.length ? a.reduce((n, c) => n + (getCardDefinition(c).agenda_points ?? 0), 0) / a.length : 0;
  return { odds: p.codes.length > 0 ? Math.min(1, a.length / p.codes.length) : 0, points: pts };
}
/** V2: one owner of a remote root card's agenda odds: the pool's joint odds, the trap share from the pool, the ice bump. */
export function remoteOwner(state: GameState, p: OnePool, server: { ice: CardInstance[] }, card: CardInstance, isTrap: (code: string) => boolean): number {
  const fact = runnerRootKinds(state, card);
  if (fact?.upgradeOnly) return 0;
  if (card.advancementCounters > 0) return Math.max(0, 1 - trapOddsOf(traps(p, isTrap)));
  return iceBump(rootOdds(state, p, card), server);
}

// ------------------------------------------------------------------------------------------------ differences
export const num = (a: number, b: number): number => Math.abs(a - b);
export const dOdds = (a: { odds: number; points: number }, b: { odds: number; points: number }): number => Math.abs(a.odds - b.odds) + Math.abs(a.points - b.points);
export const dHidden = (a: { agenda: number }, b: { agenda: number }): number => Math.abs(a.agenda - b.agenda);
export const dTraps = (a: { traps: string[]; agendas: number }, b: { traps: string[]; agendas: number }): number => Math.abs(trapOddsOf(a) - trapOddsOf(b));
/** Two pools of cards by code: the total variation distance of their code shares. */
export function dCodes(a: CardInstance[], b: CardInstance[]): number {
  const share = (xs: CardInstance[]) => {
    const m = new Map<string, number>();
    for (const x of xs) m.set(x.cardCode, (m.get(x.cardCode) ?? 0) + 1 / xs.length);
    return m;
  };
  const sa = share(a);
  const sb = share(b);
  let d = 0;
  for (const k of new Set([...sa.keys(), ...sb.keys()])) d += Math.abs((sa.get(k) ?? 0) - (sb.get(k) ?? 0));
  return a.length === 0 && b.length === 0 ? 0 : d / 2;
}

// ------------------------------------------------------------------------------------------------ the site hook
/**
 * A counted reader's site: in an arm tree whose arm is one of `arms`, the pool's reading; in the Bp tree, while the script
 * listens (`globalThis.__u5`), today's value is returned and each arm's reading is worked out beside it and reported with
 * its difference, its ms and where the call is (top: the deciding side's own board; po: a planner playout, frozen; rp: the
 * other side's turn modelled, the Corp's Runner reply). Everywhere else today's value.
 */
export function u5<T>(site: string, own: () => T, arms: Record<string, () => T>, diff: (a: T, b: T) => number): T {
  const mine = arms[armNow()];
  if (mine) return mine();
  const rec = G.__u5;
  if (ARM !== 'Bp' || !rec) return own();
  const t0 = performance.now();
  const v = own();
  const ownMs = performance.now() - t0;
  const p = pricing();
  const where = p.frozen ? 'po' : G.__u5side && p.side && p.side !== G.__u5side ? 'rp' : 'top';
  for (const arm of Object.keys(arms)) {
    const t1 = performance.now();
    const w = arms[arm]();
    rec(site, arm, diff(v, w), ownMs, performance.now() - t1, where);
  }
  return v;
}
