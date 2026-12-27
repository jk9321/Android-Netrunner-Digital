/**
 * R-502 script test: the Umbrella plan (plan.ts) against the same tree's Runner on the same deals, one JSON line a pair.
 *   ARGS="from=50080000 n=96 games=1" SHARD=0/64 bun scripts/r502/pair.ts     games: moves of the plan's game kept
 * An agenda counts when it sat in an iced remote at the start of a Runner turn: ice then, ready at some turn (strict, loose), its fate.
 */
import { cardDef, createInitialGameState, findCardAnywhere, activePrompt, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { Plan } from './plan';
import { check } from './reader';
/* eslint-disable @typescript-eslint/no-explicit-any */
const HELD = ['std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool'];
const a = Object.fromEntries((process.env.ARGS ?? '').split(' ').filter(Boolean).map(x => x.split('=')));
const [k, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp' && !HELD.includes(d.id));
const deck = STANDARD_POOL_DECKS.find(d => d.id === 'std-umbrella-supremacy')!;
const T = (s: GameState, id: string) => { const c = findCardAnywhere(s, id); return c ? cardDef(c).title : ''; };
const ok = (c: any) => !c.lacks.length && !c.lackUmb && !c.short;
export function play(seed: number, corp: any, plan: boolean, keep = false): any {
  const s0 = { ...createInitialGameState(deckGameSetup(seed, corp, deck)), stops: { corp: 'ai', runner: 'ai' } } as GameState;
  const agent: any = plan ? new Plan() : createAgent('runner', 'normal');
  const g = new GameRunner(s0, { corp: createAgent('corp', 'normal'), runner: agent });
  const t0 = performance.now(), sat = new Map<string, any>(), moves: any[] = []; let turn = 0, runs = 0, down = 0, broke = 0, draws = 0, clicksCr = 0;
  const pts: Record<string, number> = { remote: 0, hq: 0, rd: 0, other: 0 }, ran: Record<string, number> = { remote: 0, hq: 0, rd: 0, archives: 0 };
  for (let n = 0; n < 20000 && !g.state.winner; n++) {
    const b = g.state;
    if (b.activePlayer === 'runner' && b.turnNumber !== turn && b.runner.clicks > 0 && !b.activeRun && !activePrompt(b)) {
      turn = b.turnNumber;
      for (const v of Object.values(b.corp.servers)) { const ag = v.isRemote && v.ice.length ? v.root.find(c => cardDef(c).type_code === 'agenda') : undefined; if (!ag) continue; const r = sat.get(ag.instanceId) ?? { ice: 0, ready: 0, loose: 0, turns: [], pts: cardDef(ag).agenda_points }; r.ice = v.ice.length; if (ok(check(b, v.id))) r.ready = 1; if (ok(check(b, v.id, true))) r.loose = 1; r.turns.push(turn); sat.set(ag.instanceId, r); }
    }
    if (!g.step()) break;
    const m: any = g.last, s = g.state; if (keep) moves.push(m);
    if (!down && s.runner.rig.programs.some(c => T(s, c.instanceId) === 'Umbrella')) down = s.turnNumber;
    if (m.type === 'BREAK_SUBROUTINE' && T(b, m.breakerInstanceId) === 'Umbrella') broke = 1;
    if (m.player === 'runner' && m.type === 'DRAW_CARD') draws++; if (m.player === 'runner' && m.type === 'GAIN_CREDIT') clicksCr++;
    if (s.activeRun && !b.activeRun) { runs++; const id = s.activeRun.server, key = s.corp.servers[id]?.isRemote ? 'remote' : id; ran[key] = (ran[key] ?? 0) + 1; }
    const got = s.runner.score - b.runner.score; if (got) { const id = b.activeRun?.server ?? '', key = id === 'hq' || id === 'rd' ? id : b.corp.servers[id]?.isRemote ? 'remote' : 'other'; pts[key] += got; }
  }
  const s = g.state;
  const agendas = [...sat].map(([id, r]) => ({ ...r, fate: s.runner.scoreArea.some(c => c.instanceId === id) ? 'stolen' : s.corp.scoreArea.some(c => c.instanceId === id) ? 'scored' : 'other' }));
  return { win: s.winner === 'runner' ? 1 : 0, dead: /flatline/i.test(s.winReason ?? '') ? 1 : 0, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, runs, ran, pts, down, broke, draws, clicksCr, agendas, ms: Math.round(performance.now() - t0), ...(plan ? { stats: agent.stats, chances: agent.chances } : {}), ...(keep ? { moves } : {}) };
}
if (process.env.ARGS) for (let x = k; x < Number(a.n); x += of) {
  const seed = Number(a.from) + x, corp = corps[x % corps.length], first = x % 2 ? play(seed, corp, true, !!a.games) : undefined;
  const base = play(seed, corp, false, !!a.games), made = first ?? play(seed, corp, true, !!a.games);
  console.log(JSON.stringify({ seed, corp: corp.id, base, made }));
}
