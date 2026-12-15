/**
 * Runner pressure count (R-D brief netrunner-ai/runner-rework/r-d/ensemble/pressure-count-brief.md, 2026-12-14): one
 * row per Runner turn and one per game, from a game's states only (no AI reads), so Jeff's replayed games and AI games
 * are counted the same way. Measurement only, never merges (branch ai-pressure-count).
 */
import { CardInstance, GameAction, GameState, cardDef } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';

export type Zone = 'hq' | 'rd' | 'archives' | 'remote';
const zone = (server: string): Zone => (server === 'hq' || server === 'rd' || server === 'archives' ? server : 'remote');

export interface TurnRow {
  turn: number;
  hqSize: number;
  hqIce: number;
  runs: Record<Zone, number>;
  /** remotes holding a facedown root card with no advancement / with advancement, at turn start */
  unadvTargets: number;
  advTargets: number;
  /** runs this turn on those remotes (a remote counted per run) */
  unadvRuns: number;
  /** of unadvRuns, runs on a remote with ice at turn start */
  unadvRunsIced: number;
  advRuns: number;
  /** at least one run on a server holding a card the Runner cannot see */
  pressure: boolean;
}
export interface GameRow {
  turns: number;
  points: Record<Zone | 'other', number>;
  winner: string | null;
  /** Corp agenda installs into a remote root, by whether that remote had ice when the agenda went in */
  agendaInstalls: { iced: number; bare: number };
}

const facedownRoot = (s: GameState, id: string) => (s.corp.servers[id]?.root ?? []).filter(hiddenFromRunner);
const unseenAt = (s: GameState, id: string): boolean => {
  if (id === 'hq') return s.corp.hq.length > 0; // HQ cards are unseen unless revealed (inferred: known cards not tracked)
  if (id === 'rd') return s.corp.rd.length > 0;
  if (id === 'archives') return s.corp.archives.faceDown.length > 0;
  return facedownRoot(s, id).length > 0;
};
const points = (cards: CardInstance[]) => cards.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0);

export class PressureObserver {
  turns: TurnRow[] = [];
  game: GameRow = { turns: 0, points: { hq: 0, rd: 0, archives: 0, remote: 0, other: 0 }, winner: null, agendaInstalls: { iced: 0, bare: 0 } };
  private cur: TurnRow | null = null;
  private start: GameState | null = null;

  step(before: GameState, _action: GameAction | undefined, after: GameState) {
    if (before.activePlayer !== 'runner' && after.activePlayer === 'runner') this.open(after);
    if (!before.activeRun && after.activeRun && this.cur) {
      const id = after.activeRun.server;
      this.cur.runs[zone(id)]++;
      if (unseenAt(before, id)) this.cur.pressure = true;
      if (zone(id) === 'remote' && this.start) {
        const roots = facedownRoot(this.start, id);
        if (roots.some(c => (c.advancementCounters ?? 0) === 0)) {
          this.cur.unadvRuns++;
          if ((this.start.corp.servers[id]?.ice.length ?? 0) > 0) this.cur.unadvRunsIced++;
        }
        if (roots.some(c => (c.advancementCounters ?? 0) > 0)) this.cur.advRuns++;
      }
    }
    const had = new Set(Object.values(before.corp.servers).filter(v => v.isRemote).flatMap(v => v.root.map(c => c.instanceId)));
    for (const v of Object.values(after.corp.servers)) {
      if (!v.isRemote) continue;
      for (const c of v.root) if (!had.has(c.instanceId) && cardDef(c).type_code === 'agenda') this.game.agendaInstalls[v.ice.length > 0 ? 'iced' : 'bare']++;
    }
    const gained = points(after.runner.scoreArea) - points(before.runner.scoreArea);
    if (gained > 0) {
      const id = before.activeRun?.server ?? after.activeRun?.server ?? null;
      this.game.points[id ? zone(id) : 'other'] += gained;
    }
    if (before.activePlayer === 'runner' && after.activePlayer !== 'runner') this.close();
  }

  private open(s: GameState) {
    this.start = s;
    const remotes = Object.values(s.corp.servers).filter(v => v.isRemote);
    const roots = (adv: boolean) => remotes.filter(v => v.root.filter(hiddenFromRunner).some(c => ((c.advancementCounters ?? 0) > 0) === adv)).length;
    this.cur = {
      turn: s.turnNumber, hqSize: s.corp.hq.length, hqIce: s.corp.servers.hq.ice.length,
      runs: { hq: 0, rd: 0, archives: 0, remote: 0 }, unadvTargets: roots(false), advTargets: roots(true), unadvRuns: 0, unadvRunsIced: 0, advRuns: 0, pressure: false,
    };
  }
  private close() {
    if (this.cur) this.turns.push(this.cur);
    this.cur = null;
  }
  finish(s: GameState) {
    this.close();
    this.game.turns = this.turns.length;
    this.game.winner = s.winner ?? null;
  }
}
