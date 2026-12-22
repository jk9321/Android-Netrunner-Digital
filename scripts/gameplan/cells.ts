/**
 * Corp gameplan counts, the big-rig cell (brief "Big-rig cell", Jeff 20:28Z: the hold loop starts once the Runner has a big
 * rig). A Corp turn is in the cell when the Corp has rezzed central ice and the Runner's installed breakers (rigCoverage, the
 * Runner's own count of what its rig breaks) cover every subtype on it. Per Corp turn (the turn and the Runner turn after
 * it): agendas in HQ at the start, a locked window at the start (an agenda in HQ and an iced empty remote whose break-in,
 * every ice read as rezzed with the Runner at 4 clicks, exceeds the Runner's credits + 3: window-count-1216's definition),
 * agendas installed and scored, the Runner's credits at each score, steals by server, agendas discarded from HQ.
 * Read by fork.ts and why-hold.ts; cells.py splits their JSON by the cell.
 */
import type { CardInstance, GameAction, GameState } from '../../src/core';
import { cardDef } from '../../src/core';
import { iceSubtypes } from '../../src/core/engine/ice';
import { rigCoverage } from '../../src/ai/evaluate';
import { iceCreditNeed } from '../../src/ai/iceCosts';
import { asRezzed } from '../../src/ai/subroutineCosts';
import { stealOdds } from '../../src/ai/effectValues';
import { inDecision } from '../../src/ai/handValues';

const CENTRAL = ['hq', 'rd', 'archives'] as const;
const isAgenda = (c: { cardCode: string }) => cardDef(c as never).type_code === 'agenda';

/** The Runner's installed breakers cover every subtype of the Corp's rezzed central ice (and there is some). */
export function bigRig(s: GameState): boolean {
  const ice = CENTRAL.flatMap(id => s.corp.servers[id]?.ice ?? []).filter(c => c.isRezzed);
  if (!ice.length) return false;
  const { covered, anyBreakers } = rigCoverage(s, s.runner.rig.programs, s.runner.grip);
  return ice.every(c => iceSubtypes(c, s).every(t => covered.has(t) || anyBreakers > 0));
}

/** Credits the Runner needs on its next turn to get through every ice on the server, all read as rezzed; Infinity if it can't. */
export function breakIn(state: GameState, serverId: string): number {
  const sv = state.corp.servers[serverId];
  if (!sv) return Infinity;
  const s: GameState = { ...state, activePlayer: 'runner', activeRun: null, runsThisTurn: [], turnFlags: {}, runner: { ...state.runner, clicks: 4 } };
  let sum = 0;
  for (const ice of sv.ice) {
    let n: number;
    try { n = iceCreditNeed(s, asRezzed(s, ice)); } catch { n = Infinity; }
    if (!Number.isFinite(n)) return Infinity;
    sum += n;
  }
  return sum;
}

/** A locked window: an agenda in HQ and an iced remote with an empty root the Runner can't afford to break into. */
export const lockedWindow = (s: GameState): boolean =>
  s.corp.hq.some(isAgenda) && Object.values(s.corp.servers).some(v => v.isRemote && v.ice.length > 0 && v.root.length === 0 && breakIn(s, v.id) > s.runner.credits + 3);

/** A steal: the server kind, its ice and rezzed ice as the run began, and for a remote the Corp turn its agenda went in. */
export interface Steal { k: string; ice: number; rez: number; since?: number }
export interface TurnCell {
  t: number; big: boolean; hqAg: number; win: boolean; inst: number; scored: number; rcAtScore: number[]; stolen: Record<string, number>; disc: number;
  /** Ice at the Corp turn's start: HQ, R&D, Archives (count and rezzed), iced remotes and the most ice on one remote. */
  ice: { hq: number; rd: number; arch: number; hqRez: number; rdRez: number; remotes: number; remoteMax: number };
  steals: Steal[];
}

/** An agenda install into a remote: the Corp's own steal odds for the Runner's next turn as it went in, the break-in, the
 * Runner's credits, its ice (rezzed), and how it ended (stolen or scored, and the turn). */
export interface Install { t: number; ice: number; rez: number; pred: number; breakIn: number; rc: number; end?: 'stolen' | 'scored'; at?: number }

/** Per Corp turn tally; call `step(before, after, action)` around every game step. */
export class CellTrack {
  turns: TurnCell[] = [];
  private cur: TurnCell | null = null;
  private lastTurn = -1;
  private placed = new Map<string, number>();
  installs = new Map<string, Install>();
  step(s: GameState, a: GameState, act: GameAction | null | undefined): void {
    if (s.activePlayer === 'corp' && s.phase === 'corp_turn' && s.turnNumber !== this.lastTurn) {
      this.lastTurn = s.turnNumber;
      const sv = (id: string) => s.corp.servers[id]?.ice ?? [];
      const remotes = Object.values(s.corp.servers).filter(v => v.isRemote && v.ice.length > 0);
      const ice = { hq: sv('hq').length, rd: sv('rd').length, arch: sv('archives').length, hqRez: sv('hq').filter(c => c.isRezzed).length, rdRez: sv('rd').filter(c => c.isRezzed).length, remotes: remotes.length, remoteMax: Math.max(0, ...remotes.map(v => v.ice.length)) };
      this.cur = { t: s.turnNumber, big: bigRig(s), hqAg: s.corp.hq.filter(isAgenda).length, win: lockedWindow(s), inst: 0, scored: 0, rcAtScore: [], stolen: {}, disc: 0, ice, steals: [] };
      this.turns.push(this.cur);
    }
    const c = this.cur;
    if (!c) return;
    const rootAgendas = (x: GameState) => Object.values(x.corp.servers).flatMap(v => v.root).filter(isAgenda).length;
    if (act?.type === 'INSTALL_CARD' && rootAgendas(a) > rootAgendas(s)) c.inst++;
    for (const v of Object.values(a.corp.servers)) for (const x of v.root) if (isAgenda(x) && !this.placed.has(x.instanceId)) {
      this.placed.set(x.instanceId, c.t);
      if (!v.isRemote) continue;
      let pred = NaN;
      const copy = structuredClone(a); // priced on a copy: the value caches live on the state object
      try { pred = inDecision(copy, 'corp', () => stealOdds(copy, v.id)); } catch { /* measurement only */ }
      const b = breakIn(a, v.id);
      this.installs.set(x.instanceId, { t: c.t, ice: v.ice.length, rez: v.ice.filter(i => i.isRezzed).length, pred: Math.round(pred * 1000) / 1000, breakIn: Number.isFinite(b) ? b : 999, rc: a.runner.credits });
    }
    for (const x of a.corp.scoreArea) { const r = this.installs.get(x.instanceId); if (r && !r.end) { r.end = 'scored'; r.at = c.t; } }
    for (const x of a.runner.scoreArea) { const r = this.installs.get(x.instanceId); if (r && !r.end) { r.end = 'stolen'; r.at = c.t; } }
    const scored = a.corp.scoreArea.filter(isAgenda).length - s.corp.scoreArea.filter(isAgenda).length;
    if (scored > 0) { c.scored += scored; c.rcAtScore.push(s.runner.credits); }
    const stolen = a.runner.scoreArea.length - s.runner.scoreArea.length;
    if (stolen > 0) {
      const run = s.activeRun?.server;
      const k = run ? ((CENTRAL as readonly string[]).includes(run) ? run : 'remote') : 'other';
      c.stolen[k] = (c.stolen[k] ?? 0) + stolen;
      const ice = run ? (s.corp.servers[run]?.ice ?? []) : [];
      const took = a.runner.scoreArea.filter(x => !s.runner.scoreArea.some(y => y.instanceId === x.instanceId));
      for (const x of took) c.steals.push({ k, ice: ice.length, rez: ice.filter(i => i.isRezzed).length, since: this.placed.get(x.instanceId) });
    }
    const arch = new Set([...a.corp.archives.faceDown, ...a.corp.archives.faceUp].map((x: CardInstance) => x.instanceId));
    c.disc += s.corp.hq.filter(x => isAgenda(x) && arch.has(x.instanceId) && !a.corp.hq.some(y => y.instanceId === x.instanceId)).length;
  }
  /** The game's cell record: the first big-rig Corp turn (null if never) and every turn's tally. */
  summary(): { bigFrom: number | null; cells: TurnCell[]; installs: Install[] } {
    return { bigFrom: this.turns.find(x => x.big)?.t ?? null, cells: this.turns, installs: [...this.installs.values()] };
  }
}
