/* DP16 behaviour check (12-18, count only, branch ai-dp16-behaviour, never merges): the Corp's whole turn from the same
 * board played by today's 1x Corp and by the DP16 two-turn look-ahead (STAGE0 mult 16 arm D), on (a) Jeff's Corp
 * games (fixtures, config.ai === 'runner') at each Corp turn's first click and (b) hold boards from 1x self-play
 * (agenda in HQ, an iced remote with no agenda, none locked against the Runner). One JSON line per board and mode.
 *   SHARD=k/n bun scripts/dp16-1218/turns.ts -- [HOLD_GAMES=40] [ONLY=fixtures|hold] [MODES=1x,dp16]
 */
import { readFileSync, readdirSync } from 'node:fs';
import { type GameAction, type GameState, createInitialGameState, executeAction } from '../../src/core';
import { cardDef } from '../../src/core/cards';
import { deckGameSetup, type DeckList } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { HeuristicCorpAI } from '../../src/ai/corpAI';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import type { Agent } from '../../src/ai';
import { STAGE0 } from '../../src/ai/runnerReply';
import { iceCreditNeed, asRezzed } from '../../src/ai/runs';
import { ALL_DECKS as SHIPPED } from '../nsg-sample-decks';

const kv = Object.fromEntries((process.env.ARGS ?? process.argv.slice(2).filter(a => a !== '--').join(' ')).split(/\s+/).filter(x => x.includes('=')).map(x => x.split('=') as [string, string]));
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const HOLD_GAMES = Number(kv.HOLD_GAMES ?? 40);
const MODES = (kv.MODES ?? '1x,dp16').split(',');
const CLICK = ['GAIN_CREDIT', 'DRAW_CARD', 'INSTALL_CARD', 'ADVANCE_CARD', 'PLAY_OPERATION_OR_EVENT', 'USE_ABILITY', 'PURGE_VIRUS', 'TRASH_RESOURCE', 'SCORE_AGENDA'];
const CENT = new Set(['hq', 'rd', 'archives']);
const isAgenda = (c: { cardCode: string }) => cardDef(c as never)?.type_code === 'agenda';

function breakIn(state: GameState, serverId: string): number {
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
const locked = (s: GameState, id: string) => breakIn(s, id) > s.runner.credits + 3;
const emptyIcedRemotes = (s: GameState) => Object.entries(s.corp.servers).filter(([id, sv]) => !CENT.has(id) && sv.ice.length > 0 && !sv.root.some(isAgenda)).map(([id]) => id);
const holdBoard = (s: GameState) => s.turnNumber >= 3 && s.corp.hq.some(isAgenda) && emptyIcedRemotes(s).length > 0 && emptyIcedRemotes(s).every(id => !locked(s, id));
const firstClick = (s: GameState, a: GameAction) => s.activePlayer === 'corp' && a.player === 'corp' && CLICK.includes(a.type) && s.phase !== 'corp_draw' && s.corp.clicks >= 3;

const setMode = (m: string) => { if (m === 'dp16') { STAGE0.mult = 16; STAGE0.arm = 'D'; } else { STAGE0.mult = 1; STAGE0.arm = 'S'; } };
const timed = (agent: Agent, ms: { v: number; n: number }): Agent =>
  new Proxy(agent, {
    get(t, p) {
      const v = Reflect.get(t, p, t) as unknown;
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => { const t0 = performance.now(); try { return (v as (...a: unknown[]) => unknown).apply(t, args); } finally { ms.v += performance.now() - t0; if (p === 'chooseAction') ms.n++; } };
    },
  });
const title = (s: GameState, id?: string) => {
  if (!id) return '';
  for (const c of [...s.corp.hq, ...s.corp.rd, ...Object.values(s.corp.servers).flatMap(sv => [...sv.ice, ...sv.root])]) if (c.instanceId === id) return cardDef(c)?.title ?? c.cardCode;
  return id;
};

/** The Corp's turn from `board` to the Runner's turn, both sides Normal; the Corp's actions and the end board. */
function playTurn(board: GameState, mode: string) {
  setMode(mode);
  const ms = { v: 0, n: 0 };
  const gr = new GameRunner(board, { corp: timed(new HeuristicCorpAI(), ms), runner: new HeuristicRunnerAI() });
  const acts: { type: string; card: string; kind: string; target: string; targetLocked?: boolean; rc: number; cr: number }[] = [];
  const turn = board.turnNumber;
  let steps = 0;
  while (steps++ < 400 && !gr.state.winner && gr.state.turnNumber === turn && gr.state.activePlayer === 'corp') {
    const prev = gr.state;
    if (!gr.step()) break;
    const a = gr.last as GameAction & { cardInstanceId?: string; targetServerId?: string };
    if (a?.player !== 'corp' || !CLICK.includes(a.type)) continue;
    const card = prev.corp.hq.find(c => c.instanceId === a.cardInstanceId) ?? null;
    const kind = card ? (cardDef(card)?.type_code ?? '?') : '';
    const target = a.targetServerId ?? '';
    const rec: (typeof acts)[number] = { type: a.type, card: title(prev, a.cardInstanceId), kind, target, rc: prev.runner.credits, cr: prev.corp.credits };
    if (a.type === 'INSTALL_CARD' && kind === 'agenda' && target && !CENT.has(target)) {
      const sv = gr.state.corp.servers[target] ? target : Object.keys(gr.state.corp.servers).find(id => !prev.corp.servers[id]);
      rec.targetLocked = sv ? locked(gr.state, sv) : false;
    }
    acts.push(rec);
  }
  const e = gr.state;
  return { mode, ms: Math.round(ms.v), decisions: ms.n, acts, end: { credits: e.corp.credits, score: e.corp.score, hqAgendas: e.corp.hq.filter(isAgenda).length, winner: e.winner ?? null } };
}

function report(label: string, board: GameState, src: string) {
  const start = { turn: board.turnNumber, credits: board.corp.credits, rc: board.runner.credits, hqAgendas: board.corp.hq.filter(isAgenda).length, score: board.corp.score, runnerScore: board.runner.score, emptyIced: emptyIcedRemotes(board).map(id => ({ id, ice: board.corp.servers[id].ice.length, locked: locked(board, id) })) };
  for (const m of MODES) {
    const r = playTurn(structuredClone(board), m);
    console.log(JSON.stringify({ kind: 'turn', src, label, start, ...r }));
  }
}

// Items: one per fixture Corp turn, then one per hold game; piece k takes items k, k + n, ...
type Item = { kind: 'fixture'; file: string; turn: number } | { kind: 'hold'; game: number };
const items: Item[] = [];
const dir = 'tests/fixtures/human-games';
const fixtures = readdirSync(dir).filter(f => /^report-\d+\.json$/.test(f)).map(f => ({ f, r: JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')) })).filter(x => x.r.config.ai === 'runner');
function replay(r: { config: { seed: number; corpDeck: DeckList; runnerDeck: DeckList }; moves: GameAction[]; startStops?: unknown }, each: (s: GameState, a: GameAction) => boolean | void) {
  let s: GameState = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops } as GameState;
  for (const m of r.moves) {
    if (each(s, m)) return;
    try { s = executeAction(s, m); } catch { return; }
  }
}
if (kv.ONLY !== 'hold') for (const { f, r } of fixtures) {
  let last = -1;
  replay(r, (s, a) => { if (firstClick(s, a) && s.turnNumber !== last) { last = s.turnNumber; items.push({ kind: 'fixture', file: f, turn: s.turnNumber }); } });
}
if (kv.ONLY !== 'fixtures') for (let g = 0; g < HOLD_GAMES; g++) items.push({ kind: 'hold', game: g });
const corps = SHIPPED.filter(d => d.side === 'corp'), runners = SHIPPED.filter(d => d.side === 'runner');
console.error(`items ${items.length} (fixture turns ${items.filter(i => i.kind === 'fixture').length}), piece ${shard}/${shards}`);
for (let i = shard; i < items.length; i += shards) {
  const it = items[i];
  if (it.kind === 'fixture') {
    const r = fixtures.find(x => x.f === it.file)!.r;
    let last = -1;
    replay(r, (s, a) => { if (firstClick(s, a) && s.turnNumber !== last) { last = s.turnNumber; if (s.turnNumber === it.turn) { report(`${it.file} T${it.turn}`, s, 'jeff'); return true; } } });
  } else {
    // A 1x self-play game on a shipped deck pair; its first three hold boards (a Corp turn's first click)
    setMode('1x');
    const c = corps[it.game % corps.length], rr = runners[Math.floor(it.game / corps.length) % runners.length];
    const seed = 7000 + it.game;
    const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, c, rr)), { corp: new HeuristicCorpAI(), runner: new HeuristicRunnerAI() });
    let last = -1, found = 0, steps = 0;
    while (found < 3 && steps++ < 6000 && !gr.state.winner && gr.state.turnNumber <= 40) {
      const s = gr.state;
      if (s.activePlayer === 'corp' && s.phase !== 'corp_draw' && s.corp.clicks >= 3 && !s.activeRun && s.pendingPrompts.length === 0 && s.turnNumber !== last) {
        last = s.turnNumber;
        if (holdBoard(s)) { found++; report(`hold g${it.game} ${c.id} v ${rr.id} seed ${seed} T${s.turnNumber}`, s, 'hold'); setMode('1x'); }
      }
      if (!gr.step()) break;
    }
  }
}
