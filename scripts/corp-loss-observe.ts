/**
 * Corp loss review (round 1 keep, 2026-12-07): watches one game through its agents' calls (CLR=1 in corp-losses.ts).
 *
 * - holdReads: at the Runner's turn start (its first decision of the turn), the Corp's own hold read for each server
 *   (corp/hold.ts serverHold, 'runnerTurn') and the Runner's installed rig at that moment.
 * - steals: each agenda the Runner takes, with the server of the run, the turn, and the Runner cards (with whether each is
 *   an icebreaker) installed since that turn's hold read.
 * - corpCards: every Corp asset and upgrade installed: install, rez (turn and window) and leave turns; log lines naming it.
 * - trend: per Corp turn start, ice and rezzed ice on R&D, HQ and the most-iced remote; HQ agendas; Corp credits.
 * Read-only on every state it is shown (RULE-NO-MUTATE-AFTER-LEGALITY).
 */
import type { Agent } from '../src/ai/agent';
import type { CardInstance, GameState } from '../src/core';
import { cardDef } from '../src/core/cards';
import { serverHold } from '../src/ai/corp/hold';

const isState = (v: unknown): v is GameState => !!v && typeof v === 'object' && 'corp' in v && 'runner' in v && 'turnNumber' in v;
const title = (c: CardInstance) => cardDef(c).title;
const isBreaker = (c: CardInstance) => /icebreaker/i.test(cardDef(c).keywords ?? '');
const rigCards = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];

export interface CorpCardUse {
  title: string;
  type: string;
  server: string;
  installed: number;
  rezzed?: number;
  rezWindow?: string;
  left?: number;
  logLines: number;
  /** Corp log lines naming it, other than its install, rez or reveal: a use */
  corpUses: number;
  /** The Runner trashed it (a log line of the Runner's naming the trash) */
  runnerTrashed: boolean;
}

export function makeObserver() {
  let last: GameState | null = null;
  const holdReads: Record<number, { rig: string[]; reads: Record<string, { holds: boolean; need: number; budget: number; agenda: boolean; ice: number; rezzed: number }>; corpCredits: number; hqIce: number; hqIceCheapest: number | null; hqAgendas: number }> = {};
  const rigAtRead = new Map<number, Set<string>>();
  const steals: { turn: number; server: string; title: string; newSinceRead: { title: string; breaker: boolean }[]; heldAtRead?: boolean }[] = [];
  const corpCards = new Map<string, CorpCardUse>();
  const trend: { turn: number; rdIce: number; rdRez: number; hqIce: number; hqRez: number; maxRemoteIce: number; hqAgendas: number; credits: number }[] = [];
  let corpTurnSeen = -1;
  let runServer: string | null = null;

  const see = (s: GameState) => {
    const t = s.turnNumber;
    if (s.activePlayer === 'corp' && t !== corpTurnSeen) {
      corpTurnSeen = t;
      const sv = s.corp.servers;
      const rem = Object.values(sv).filter(v => v.isRemote);
      trend.push({
        turn: t,
        rdIce: sv.rd?.ice.length ?? 0,
        rdRez: sv.rd?.ice.filter(i => i.isRezzed).length ?? 0,
        hqIce: sv.hq?.ice.length ?? 0,
        hqRez: sv.hq?.ice.filter(i => i.isRezzed).length ?? 0,
        maxRemoteIce: Math.max(0, ...rem.map(r => r.ice.length)),
        hqAgendas: s.corp.hq.filter(c => cardDef(c).type_code === 'agenda').length,
        credits: s.corp.credits,
      });
    }
    if (s.activePlayer === 'runner' && !holdReads[t]) {
      const reads: (typeof holdReads)[number]['reads'] = {};
      for (const v of Object.values(s.corp.servers)) {
        try {
          const h = serverHold(s, v.id, { when: 'runnerTurn' });
          reads[v.id] = { holds: h.holds, need: h.need, budget: h.budget, agenda: v.root.some(c => cardDef(c).type_code === 'agenda'), ice: v.ice.length, rezzed: v.ice.filter(i => i.isRezzed).length };
        } catch {
          /* a read that throws is left out */
        }
      }
      const hqIce = s.corp.hq.filter(c => cardDef(c).type_code === 'ice');
      holdReads[t] = {
        rig: rigCards(s).map(title),
        reads,
        corpCredits: s.corp.credits,
        hqIce: hqIce.length,
        hqIceCheapest: hqIce.length ? Math.min(...hqIce.map(c => cardDef(c).cost ?? 0)) : null,
        hqAgendas: s.corp.hq.filter(c => cardDef(c).type_code === 'agenda').length,
      };
      rigAtRead.set(t, new Set(rigCards(s).map(c => c.instanceId)));
    }
    // steals: the Runner's score area grew since the last state seen
    if (last && s.runner.scoreArea.length > last.runner.scoreArea.length) {
      const before = new Set(last.runner.scoreArea.map(c => c.instanceId));
      const read = rigAtRead.get(t);
      for (const c of s.runner.scoreArea.filter(c => !before.has(c.instanceId))) {
        const server = s.activeRun?.server ?? last.activeRun?.server ?? runServer ?? '?';
        steals.push({
          turn: t,
          server,
          title: title(c),
          newSinceRead: read ? rigCards(s).filter(r => !read.has(r.instanceId)).map(r => ({ title: title(r), breaker: isBreaker(r) })) : [],
          heldAtRead: holdReads[t]?.reads[server]?.holds,
        });
      }
    }
    if (s.activeRun) runServer = s.activeRun.server;
    // Corp assets and upgrades
    const present = new Set<string>();
    for (const v of Object.values(s.corp.servers))
      for (const c of v.root) {
        const type = cardDef(c).type_code;
        if (type !== 'asset' && type !== 'upgrade') continue;
        present.add(c.instanceId);
        let u = corpCards.get(c.instanceId);
        if (!u) corpCards.set(c.instanceId, (u = { title: title(c), type, server: v.id, installed: t, logLines: 0, corpUses: 0, runnerTrashed: false }));
        if (c.isRezzed && u.rezzed === undefined) {
          u.rezzed = t;
          u.rezWindow = s.activeRun ? `${s.activePlayer} turn, run (${s.activeRun.phase})` : `${s.activePlayer} turn`;
        }
      }
    for (const [id, u] of corpCards) if (u.left === undefined && !present.has(id)) u.left = t;
    last = s;
  };

  const wrap = (agent: Agent): Agent =>
    new Proxy(agent, {
      get(target, prop) {
        const v = Reflect.get(target, prop, target) as unknown;
        if (typeof v !== 'function') return v;
        return (...args: unknown[]) => {
          if (isState(args[0])) see(args[0]);
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });

  const result = () => {
    const log = last?.log ?? [];
    for (const u of corpCards.values()) {
      const named = log.filter(l => l.turnNumber >= u.installed && (u.left === undefined || l.turnNumber <= u.left) && l.message.includes(u.title));
      u.logLines = named.filter(l => !/\binstall|\brez(zes|zed)?\b|trash/i.test(l.message)).length;
      u.corpUses = named.filter(l => l.player === 'corp' && !/\binstall|\brez|revealed/i.test(l.message)).length;
      u.runnerTrashed = named.some(l => l.player === 'runner' && /trash/i.test(l.message));
    }
    const lines = (u: CorpCardUse) =>
      log.filter(l => l.turnNumber >= u.installed && (u.left === undefined || l.turnNumber <= u.left) && l.message.includes(u.title)).map(l => `${l.turnNumber} ${l.player}: ${l.message}`).slice(0, 12);
    return { holdReads, steals, corpCards: [...corpCards.values()].map(u => ({ ...u, lines: lines(u) })), trend };
  };
  return { wrap, result };
}
