/* R-376 step 0 trace (count-only branch ai-rd-hq-pressure-count, never merges): why each Runner arm runs HQ or not on hoarding boards (true HQ agendas >= 2,
   Runner turn start). Args: <beta|label> <fixture> <k> <out.jsonl>; same deals as count.ts. Per board: the arm's first
   ranking (HQ row score, rank, cut), top rows, the pick, the planner's shortlist (beta), the HQ line on the arm's own
   view (end kind, worth, parts), and for each grip breaker of a type HQ's rezzed ice needs: its install row's score and
   rank, and the HQ line on a copy with it installed (does the install open HQ, and is that in its row?). */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameAction, type GameState, activePrompt, createInitialGameState, executeAction, getCardDefinition, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../tests/helpers/pricing';
import { runnerDecisionView } from '../../src/ai/turnPlanner';
import { runLine } from '../../src/ai/runner/runLine';
import { runClick } from '../../src/ai/runs';
import { runSpendSurcharge } from '../../src/ai/runner/walkWorth';
import R0 from '../../src/ai/params/round-0.json';
import R1 from '../../src/ai/params/round-1.json';
import { makeTable, PLAY_TABLES } from '../../src/ai/params';
import { agentDecision, withParams } from '../../src/ai/pricing';
// R-D 04:19Z item 2 (information only): the Runner's table with round-0's point values (pointStep*, denyCentral, denyRemote)
const r0 = R0 as unknown as Record<string, number>;
const T_PTS = makeTable({ ...R1.runner, ...Object.fromEntries(Object.keys(R1.runner).filter(k => /^pointStep|^deny/.test(k)).map(k => [k, r0[k]])) });
const T_R0RUN = makeTable({});
const kwOf = (c: CardInstance) => (getCardDefinition(c.cardCode)?.keywords ?? '').toLowerCase();
const isAgenda = (c: CardInstance) => getCardDefinition(c.cardCode)?.type_code === 'agenda';
const NEED: Record<string, string> = { barrier: 'fracter', 'code gate': 'decoder', sentry: 'killer' };
function missing(s: GameState): string[] {
  const have = new Set<string>();
  for (const p of s.runner.rig.programs) { const k = kwOf(p); if (!k.includes('icebreaker')) continue; for (const t of ['fracter', 'decoder', 'killer']) if (k.includes(t)) have.add(t); if (/\bai\b/.test(k)) have.add('ai'); }
  if (have.has('ai')) return [];
  const need = new Set<string>();
  for (const ice of s.corp.servers.hq.ice) { if (!ice.isRezzed) continue; const k = kwOf(ice); for (const [t, b] of Object.entries(NEED)) if (k.includes(t) && !have.has(b)) need.add(b); }
  return [...need];
}
function traceGame(arm: string, file: string, kArg: string, OUT: string) {
const report = JSON.parse(readFileSync(join('tests/fixtures/human-games', file), 'utf8'));
const seed = report.config.seed + 7919 * Number(kArg);
const runner = arm === 'label' ? new HeuristicRunnerAI({ planner: false }) : (createAgent('runner', 'normal') as HeuristicRunnerAI);
type Row = { action: GameAction & { targetServerId?: string; cardInstanceId?: string }; score: number };
let ranking: Row[] | null = null;
let capture = false;
{
  const own = runner.rankMainActions.bind(runner);
  (runner as unknown as { rankMainActions: unknown }).rankMainActions = (s: GameState, legal?: never) => {
    const rows = own(s, legal);
    if (capture && !ranking) ranking = (rows as unknown as Row[]).map(r => ({ action: r.action, score: r.score }));
    return rows;
  };
}
const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, report.config.corpDeck, report.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner });
const diag = installDiagnostics();
let cands: GameAction[] | null = null;
diag.onCandidates = (side, _v, actions) => { if (capture && side === 'runner' && !cands) cands = [...actions]; };
const lab = (s: GameState, a: Row['action']) => {
  if (a.type === 'INITIATE_RUN') return `RUN ${a.targetServerId?.startsWith('remote') ? 'remote' : a.targetServerId}`;
  const c = a.cardInstanceId ? s.runner.grip.find(x => x.instanceId === a.cardInstanceId) : undefined;
  return a.type.replace('_CARD', '').replace('PLAY_OPERATION_OR_EVENT', 'PLAY') + (c ? ` ${getCardDefinition(c.cardCode)?.title}` : '');
};
const lineAt = (s: GameState) => {
  try {
    const c = structuredClone(s);
    return inDecision(c, 'runner', () => {
      const v = arm === 'label' ? c : runnerDecisionView(c);
      const l = inDecision(v, 'runner', () => runLine(v, 'hq'));
      const p = (l.parts ?? {}) as Record<string, number | boolean>;
      // E (R-D 05:55Z): every end part, the click and the start-of-run surcharge, so a cut row can be split by term
      const parts = Object.fromEntries(Object.entries(p).map(([k, x]) => [k, typeof x === 'number' ? +x.toFixed(3) : x]));
      const click = inDecision(v, 'runner', () => runClick(v));
      const surcharge = l.parts ? runSpendSurcharge(l.parts as never) : 0;
      return { kind: l.refused ? 'refused' : ((l.end as { kind?: string } | null)?.kind ?? null), worth: +(l.worth ?? 0).toFixed(3), breach: p.breach ?? null, outside: p.outside ?? null, money: p.money ?? null, parts, click: +click.toFixed(3), surcharge: +surcharge.toFixed(3) };
    });
  } catch (e) { return { kind: 'error', err: String(e).slice(0, 80) }; }
};
const line = (s: GameState) => {
  const play = lineAt(s);
  // the same line at round-0 point values and at the whole round-0 Runner table (information only: learned numbers)
  const at = (t: typeof T_PTS) => withParams({ corp: PLAY_TABLES.corp, runner: t }, () => lineAt(s));
  return { ...play, r0points: at(T_PTS), r0runner: at(T_R0RUN) };
};
const rerank = (b: GameState) => {
  const out: Record<string, unknown> = {};
  for (const [name, t] of [['play', PLAY_TABLES.runner], ['r0points', T_PTS], ['r0runner', T_R0RUN]] as const) {
    try {
      const fresh = new HeuristicRunnerAI({ planner: arm !== 'label' });
      (fresh as unknown as { memory: Map<string, string> }).memory = new Map((runner as unknown as { memory: Map<string, string> }).memory);
      const rows = withParams({ corp: PLAY_TABLES.corp, runner: t }, () => agentDecision('runner', () => fresh.rankMainActions(structuredClone(b)))) as unknown as Row[];
      const open = rows.filter(r => r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN');
      const i = open.findIndex(r => r.action.type === 'INITIATE_RUN' && r.action.targetServerId === 'hq');
      out[name] = { hqRank: i, hqScore: i >= 0 ? (open[i].score === -Infinity ? '-Inf' : +open[i].score.toFixed(3)) : null, top: open.slice(0, 3).map(r => [lab(b, r.action), +r.score.toFixed(3)]) };
    } catch (e) { out[name] = 'err ' + String(e).slice(0, 80); }
  }
  return out;
};
const boards: Record<string, unknown>[] = [];
let last = -1, n = 0;
while (n++ < 12000 && !gr.state.winner && gr.state.turnNumber <= 60) {
  const b = gr.state;
  const main = b.activePlayer === 'runner' && !b.activeRun && !activePrompt(b) && b.pendingPrompts.length === 0 && b.runner.clicks > 0;
  const start = main && b.turnNumber !== last;
  if (start) last = b.turnNumber;
  const hqAg = b.corp.hq.filter(isAgenda).length;
  capture = start && hqAg >= 2;
  ranking = null; cands = null;
  if (!gr.step()) break;
  if (!capture) continue;
  capture = false;
  const rows = (ranking ?? []) as Row[];
  const open = rows.filter(r => r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN');
  const hqI = open.findIndex(r => r.action.type === 'INITIATE_RUN' && r.action.targetServerId === 'hq');
  const miss = missing(b);
  const fixes = b.runner.grip.filter(c => { const kw = kwOf(c); return kw.includes('icebreaker') && (miss.some(t => kw.includes(t)) || (miss.length > 0 && /\bai\b/.test(kw))); });
  const fixRows = fixes.map(c => {
    const i = open.findIndex(r => r.action.type === 'INSTALL_CARD' && r.action.cardInstanceId === c.instanceId);
    const act = getLegalActions(b, 'runner').find(a => a.type === 'INSTALL_CARD' && (a as Row['action']).cardInstanceId === c.instanceId);
    let after: unknown = 'no install action';
    if (act) { try { after = line(executeAction(structuredClone(b), act)); } catch (e) { after = 'err ' + String(e).slice(0, 60); } }
    return { title: getCardDefinition(c.cardCode)?.title, cost: getCardDefinition(c.cardCode)?.cost, rank: i, score: i >= 0 ? +open[i].score.toFixed(3) : null, hqAfter: after };
  });
  boards.push({
    turn: b.turnNumber, hqAg, hqSize: b.corp.hq.length, hqIce: b.corp.servers.hq.ice.length, hqIceRezzed: b.corp.servers.hq.ice.filter(i => i.isRezzed).length,
    clicks: b.runner.clicks, credits: b.runner.credits, grip: b.runner.grip.length, missing: miss,
    pick: lab(b, gr.last as Row['action']), nOpen: open.length,
    top: open.slice(0, 5).map(r => [lab(b, r.action), +r.score.toFixed(3)]),
    hqRank: hqI, hqScore: hqI >= 0 ? (open[hqI].score === -Infinity ? '-Inf' : +open[hqI].score.toFixed(3)) : null,
    hqShort: cands ? (cands as Row['action'][]).some(a => a.type === 'INITIATE_RUN' && a.targetServerId === 'hq') : null,
    shortlist: cands ? (cands as Row['action'][]).map(a => lab(b, a)) : null,
    hqLine: line(b), fixRows, rerank: rerank(b),
  });
}
appendFileSync(OUT, JSON.stringify({ arm, game: file, k: Number(kArg), seed, winner: gr.state.winner ?? null, turns: gr.state.turnNumber, boards }) + '\n');
console.log(arm, file, kArg, gr.state.winner, boards.length);
}
const cli = process.argv.slice(2).filter(a => a !== '--');
const FIXTURES = ["report-101.json", "report-102.json", "report-103.json", "report-105.json", "report-106.json", "report-107.json", "report-33.json", "report-34.json", "report-35.json", "report-36.json", "report-37.json", "report-38.json", "report-39.json", "report-40.json", "report-41.json", "report-42.json", "report-43.json", "report-44.json", "report-45.json", "report-47.json", "report-48.json", "report-49.json", "report-50.json", "report-51.json", "report-52.json", "report-53.json", "report-56.json", "report-92.json", "report-93.json", "report-94.json", "report-99.json"];
const RUN = (arm: string, file: string, k: number, out: string) => traceGame(arm, file, String(k), out);

// ai-script: SHARD=<k>/<n> takes jobs j with j % n == k of (arm, fixture, k): arms beta and label, seeds k = 1..4
// (the local count's 248 games); output one JSON line a game to OUT_DIR/rows.jsonl.
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  let j = 0;
  for (const k of [1, 2, 3, 4]) for (const file of FIXTURES) for (const arm of ['beta', 'label']) {
    if (j++ % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); RUN(arm, file, k, outFile); }
  }
}
if (!process.env.SHARD) traceGame(cli[0], cli[1], cli[2], cli[3]);
