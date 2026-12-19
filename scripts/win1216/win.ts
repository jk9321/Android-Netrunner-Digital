/* Scratch (window count 12-16): break-in cost of a server for the Runner's next turn, and per-Corp-turn records. */
import type { CardInstance, GameState } from '../../src/core';
import { cardDef } from '../../src/core/cards';
import { iceCreditNeed, asRezzed } from '../../src/ai/runs';
import { snapshot, type Snapshot } from '../tree-teacher/snapshot';

/** Credits the Runner needs next turn to get through every ice on the server (all read as rezzed), Infinity if it can't. */
export function breakIn(state: GameState, serverId: string): number {
  const sv = state.corp.servers[serverId];
  if (!sv) return Infinity;
  const s: GameState = { ...state, activePlayer: 'runner', activeRun: null, runsThisTurn: [], turnFlags: {}, runner: { ...state.runner, clicks: 4 } };
  let sum = 0;
  for (const ice of sv.ice) {
    let n: number;
    try { n = iceCreditNeed(s, asRezzed(s, ice)); } catch { n = NaN; }
    if (!Number.isFinite(n)) return Number.isNaN(n) ? NaN : Infinity;
    sum += n;
  }
  return sum;
}

export interface TurnRec { snap: Snapshot; cost: Record<string, number> }
export function record(state: GameState): TurnRec {
  const cost: Record<string, number> = {};
  for (const id of Object.keys(state.corp.servers)) { const c = breakIn(state, id); cost[id] = Number.isNaN(c) ? -1 : Number.isFinite(c) ? c : 999; }
  return { snap: snapshot(state), cost };
}

type SnapCard = [string | null, 0 | 1, number, Record<string, number>?, SnapCard[]?];
/** Rebuild a GameState from a teacher snapshot on its deal's starting state (cards taken from the decks by code). */
export function rebuild(start: GameState, snap: Snapshot): GameState {
  const pool = new Map<string, CardInstance[]>();
  const add = (c: CardInstance) => { const l = pool.get(c.cardCode) ?? []; l.push(c); pool.set(c.cardCode, l); };
  [...start.corp.rd, ...start.corp.hq, ...start.runner.stack, ...start.runner.grip].forEach(add);
  const take = (x: SnapCard): CardInstance | null => {
    if (!x[0]) return null;
    const l = pool.get(x[0]);
    const base = l?.shift();
    if (!base) return null;
    const c: CardInstance = { ...base, isRezzed: !!x[1], faceUp: !!x[1], advancementCounters: x[2], tokens: { ...(x[3] ?? {}) } };
    if (x[4]) c.hostedCards = x[4].map(take).filter(Boolean) as CardInstance[];
    return c;
  };
  const many = (xs: SnapCard[]) => xs.map(take).filter(Boolean) as CardInstance[];
  const servers: GameState['corp']['servers'] = {};
  for (const [id, sv] of Object.entries(start.corp.servers)) servers[id] = { ...sv, ice: [], root: [] };
  for (const [id, sv] of Object.entries(snap.corp.servers)) servers[id] = { id, name: id, isRemote: !['hq', 'rd', 'archives'].includes(id), ice: many(sv.ice as SnapCard[]), root: many(sv.root as SnapCard[]) };
  const programs = many(snap.runner.programs as SnapCard[]);
  const hardware = many(snap.runner.hardware as SnapCard[]);
  const resources = many(snap.runner.resources as SnapCard[]);
  return {
    ...start,
    turnNumber: snap.turn,
    activePlayer: 'corp',
    corp: { ...start.corp, credits: snap.corp.credits, servers },
    runner: { ...start.runner, credits: snap.runner.credits, rig: { ...start.runner.rig, programs, hardware, resources } },
  };
}

export const typeOf = (code: string | null): string => (code ? (cardDef({ cardCode: code } as CardInstance)?.type_code ?? '?') : '?');
export const pointsOf = (code: string | null): number => (code ? (cardDef({ cardCode: code } as CardInstance)?.agenda_points ?? 0) : 0);
