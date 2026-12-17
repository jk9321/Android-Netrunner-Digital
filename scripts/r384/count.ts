/* R-384 count (count-only branch ai-rd-r384-count, never merges): facedown Archives cards v the Runner's read.
   The R-379 deals (Jeff's 31 fixture decks as Runner x seeds k 1-4, seed + 7919k), beta Corp, two Runners (beta, label).
   Each facedown Archives card is tracked by instance from the step that put it there: a Corp hand-size discard (the
   discard prompt; with the HQ it came from: size, true agendas, forced = HQ only agendas, the Runner's HQ read then) or
   other (the action that did it). At each Runner turn start: per card truth and today's forecast; per turn the Archives
   read, the Archives breach worth, the Archives run's rank in the first ranking, HQ truth and read, and runs by server.
   Args (local): <beta|label> <fixture> <k> <out.jsonl>  |  human <fixture> <out.jsonl> (replay, beta Runner's ranking).
   ai-script: SHARD=<k>/<n> takes jobs j with j % n == k; rows to OUT_DIR/rows.jsonl. */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameAction, type GameState, activePrompt, createInitialGameState, executeAction, getCardDefinition } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { inDecision } from '../../tests/helpers/pricing';
import { archivesAgendaShare, centralOdds, hqKnown, onePool, zoneAgendaOdds, zoneAgendas } from '../../src/ai/hiddenPool';
import { hqAgendaOdds, serverValue } from '../../src/ai/runs';
import { certainInArchives } from '../../src/core/engine/helpers';
const dir = 'tests/fixtures/human-games';
const isAg = (c: CardInstance) => getCardDefinition(c.cardCode)?.type_code === 'agenda';
const r4 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1e4) / 1e4 : x === -Infinity ? '-Inf' : null);
type Origin = { origin: string; turn: number; hqSize?: number; hqAg?: number; forced?: boolean; hqRead?: number; hqReadPerUnseen?: number; pooledAt?: number; count?: number };
const safe = <T>(f: () => T): T | null => { try { return f(); } catch { return null; } };
/** The Runner's HQ reads on a board (Runner frame, public facts): an HQ card's agenda odds with the sure cards
 * (hqAgendaOdds over zoneAgendaOdds), the unseen card's (zoneAgendaOdds.hq), and the pool's central odds. */
const hqReads = (b: GameState) => safe(() => { const s = structuredClone(b); return inDecision(s, 'runner', () => { const z = zoneAgendaOdds(s); return { hqRead: hqAgendaOdds(s, z.hq), hqUnseen: z.hq, pooled: centralOdds(onePool(s, 'runner')).odds }; }); });

class Track {
  origins = new Map<string, Origin>();
  rows: Record<string, unknown>[] = [];
  runs = new Map<number, Record<string, number>>();
  lastTurn = -1;
  constructor(public meta: Record<string, unknown>, public out: string) {}
  emit(r: Record<string, unknown>) { appendFileSync(this.out, JSON.stringify({ ...this.meta, ...r }) + '\n'); }
  step(b: GameState, a: GameAction | undefined, s: GameState) {
    const before = new Set(b.corp.archives.faceDown.map(c => c.instanceId));
    const added = s.corp.archives.faceDown.filter(c => !before.has(c.instanceId));
    if (added.length) {
      const p = activePrompt(b);
      const handSize = p?.kind === 'discard' && p.side === 'corp';
      let o: Origin;
      if (handSize) {
        const r = hqReads(b);
        const hq = b.corp.hq;
        o = { origin: 'handSize', turn: b.turnNumber, hqSize: hq.length, hqAg: hq.filter(isAg).length, forced: hq.length > 0 && hq.every(isAg), hqRead: r?.hqRead, hqReadPerUnseen: r?.hqUnseen, pooledAt: r?.pooled, count: added.length };
      } else {
        o = { origin: 'other:' + (b.activePlayer ?? '?') + ':' + (b.activeRun ? 'run' : 'norun') + ':' + (a?.type ?? '?') + (p ? ':' + p.kind : ''), turn: b.turnNumber, count: added.length };
      }
      for (const c of added) { this.origins.set(c.instanceId, o); this.emit({ kind: 'discard', turn: b.turnNumber, agenda: isAg(c), ...o }); }
    }
    if (s.activeRun && !b.activeRun && s.activePlayer === 'runner') {
      const t = s.turnNumber, sv = (s.activeRun as { server?: string; serverId?: string }).server ?? (s.activeRun as { serverId?: string }).serverId ?? '?';
      const k = sv.startsWith('remote') ? 'remote' : sv;
      const m = this.runs.get(t) ?? {};
      m[k] = (m[k] ?? 0) + 1;
      this.runs.set(t, m);
    }
  }
  turnStart(s: GameState, ranking: { action: GameAction & { targetServerId?: string }; score: number }[] | null) {
    const fd = s.corp.archives.faceDown;
    const known = safe(() => certainInArchives(s).reduce((n, [, k]) => n + k, 0)) ?? 0;
    const st = structuredClone(s);
    const reads = safe(() => inDecision(st, 'runner', () => {
      const z = zoneAgendas(st);
      return { share: archivesAgendaShare(st), zArch: z.archives, zHq: z.hq, hqUnseen: z.hqUnseen, hqKnownAg: hqKnown(st).agendas, worth: serverValue(st, 'archives'), pooled: centralOdds(onePool(st, 'runner')).odds };
    }));
    let rank: number | null = null, score: number | null = null, top: number | null = null;
    if (ranking?.length) {
      const sorted = [...ranking].sort((x, y) => y.score - x.score);
      const i = sorted.findIndex(r => r.action.type === 'INITIATE_RUN' && r.action.targetServerId === 'archives');
      rank = i < 0 ? null : i + 1; score = i < 0 ? null : (sorted[i].score as number); top = sorted[0].score;
    }
    const cards = fd.map(c => { const o = this.origins.get(c.instanceId); return { ag: isAg(c) ? 1 : 0, o: o?.origin ?? 'start', ot: o?.turn ?? null, f: o?.forced ?? null, hr: o?.hqRead ?? null, hu: o?.hqReadPerUnseen ?? null, pa: o?.pooledAt ?? null, hs: o?.hqSize ?? null, ha: o?.hqAg ?? null }; });
    this.rows.push({ kind: 'turn', turn: s.turnNumber, fd: fd.length, fu: s.corp.archives.faceUp.length, known, fdAg: fd.filter(isAg).length, iced: s.corp.servers.archives.ice.length > 0,
      hqSize: s.corp.hq.length, hqAg: s.corp.hq.filter(isAg).length, score: [s.corp.score ?? 0, s.runner.score ?? 0],
      share: r4(reads?.share ?? NaN), zArch: r4(reads?.zArch ?? NaN), zHq: r4(reads?.zHq ?? NaN), hqUnseen: reads?.hqUnseen ?? null, hqKnownAg: reads?.hqKnownAg ?? null, worth: r4(reads?.worth ?? NaN), pooled: r4(reads?.pooled ?? NaN),
      rank, rowScore: score === null ? null : r4(score), topScore: top === null ? null : r4(top), nRows: ranking?.length ?? null, cards });
  }
  close(extra: Record<string, unknown>) {
    for (const r of this.rows) {
      const t = r.turn as number;
      r.runs = this.runs.get(t) ?? {};
      r.arch2 = [t, t + 1, t + 2].reduce((n, u) => n + ((this.runs.get(u) ?? {}).archives ?? 0), 0); // this and the next 2 Runner turns (turnNumber counts rounds)
      this.emit(r);
    }
    this.emit({ kind: 'game', ...extra });
  }
}
type Row = { action: GameAction & { targetServerId?: string }; score: number };
const turnStartBoard = (b: GameState, last: number) => b.activePlayer === 'runner' && b.turnNumber !== last && !b.activeRun && !activePrompt(b) && b.pendingPrompts.length === 0 && b.runner.clicks > 0;
function playAi(arm: string, file: string, k: number, out: string) {
  const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const seed = report.config.seed + 7919 * k;
  const runner = arm === 'label' ? new HeuristicRunnerAI({ planner: false }) : (createAgent('runner', 'normal') as HeuristicRunnerAI);
  let ranking: Row[] | null = null, capture = false;
  const own = runner.rankMainActions.bind(runner);
  (runner as unknown as { rankMainActions: unknown }).rankMainActions = (s: GameState, legal?: never) => {
    const rows = own(s, legal);
    if (capture && !ranking) ranking = (rows as unknown as Row[]).map(r => ({ action: r.action, score: r.score }));
    return rows;
  };
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, report.config.corpDeck, report.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner });
  const t = new Track({ arm, game: file, k, seed }, out);
  let n = 0, pend: GameState | null = null;
  while (n++ < 12000 && !gr.state.winner && gr.state.turnNumber <= 60) {
    const b = gr.state;
    const start = turnStartBoard(b, t.lastTurn);
    if (start) { t.lastTurn = b.turnNumber; capture = true; ranking = null; pend = b; }
    if (!gr.step()) break;
    if (pend) { t.turnStart(pend, ranking); pend = null; capture = false; }
    t.step(b, gr.last as GameAction, gr.state);
  }
  t.close({ winner: gr.state.winner ?? null, reason: gr.state.winReason ?? null, turns: gr.state.turnNumber, score: [gr.state.corp.score, gr.state.runner.score] });
}
/** Jeff's game replayed move by move; at each Runner turn start the beta Runner's first ranking of that board. */
function playHuman(file: string, out: string) {
  const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  const t = new Track({ arm: 'jeff', game: file, k: 0 }, out);
  let err: string | null = null;
  try {
    for (const move of report.moves as GameAction[]) {
      if (turnStartBoard(s, t.lastTurn)) {
        t.lastTurn = s.turnNumber;
        const r = safe(() => (createAgent('runner', 'normal') as HeuristicRunnerAI).rankMainActions(structuredClone(s)) as unknown as Row[]);
        t.turnStart(s, r);
      }
      const b = s;
      s = executeAction(s, move);
      t.step(b, move, s);
    }
  } catch (e) { err = String(e).slice(0, 120); }
  t.close({ winner: s.winner ?? null, reason: s.winReason ?? null, turns: s.turnNumber, err });
}
const FIXTURES = ["report-101.json", "report-102.json", "report-103.json", "report-105.json", "report-106.json", "report-107.json", "report-33.json", "report-34.json", "report-35.json", "report-36.json", "report-37.json", "report-38.json", "report-39.json", "report-40.json", "report-41.json", "report-42.json", "report-43.json", "report-44.json", "report-45.json", "report-47.json", "report-48.json", "report-49.json", "report-50.json", "report-51.json", "report-52.json", "report-53.json", "report-56.json", "report-92.json", "report-93.json", "report-94.json", "report-99.json"];
const args = process.argv.slice(2).filter(a => a !== '--');
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  let j = 0;
  for (const k of [1, 2, 3, 4]) for (const file of FIXTURES) for (const arm of ['beta', 'label']) {
    if (j++ % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); playAi(arm, file, k, outFile); }
  }
} else if (args[0] === 'human') playHuman(args[1], args[2]);
else playAi(args[0], args[1], Number(args[2]), args[3]);
