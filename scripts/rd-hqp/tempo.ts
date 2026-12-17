/* R-379 tempo count (count-only branch ai-rd-hq-pressure-count, never merges); same games as count.ts / edge.ts.
   (1) Early installs offered v taken: at every Runner main-action decision on turns 1-6 where the grip holds a card with
   a legal install that is hardware, an economy card (text match) or an icebreaker: its row's rank and score in the
   decision's first ranking (rankMainActions), whether the planner shortlisted it (beta), whether it was picked, and the
   rows that beat it. (2) Flatlines: the run (or Corp turn) that flatlined the Runner, the line the Runner priced for that
   run when it started it (end kind, damage part, win share), grip, credits, tags, the server's ice.
   (3) Step 0 of fix A: the Runner's chosen main actions by type (T1-6 / T7+) and its end-of-turn discards.
   Args: <beta|label> <fixture> <k> <out.jsonl>; SHARD=<k>/<n> as count.ts. */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameAction, type GameState, activePrompt, createInitialGameState, getCardDefinition, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { inDecision } from '../../tests/helpers/pricing';
import { runnerDecisionView } from '../../src/ai/turnPlanner';
import { runLine } from '../../src/ai/runner/runLine';
const def = (c: CardInstance) => getCardDefinition(c.cardCode);
const kwOf = (c: CardInstance) => (def(c)?.keywords ?? '').toLowerCase();
const ECON = /\b(gain|take|place|load) \d+ ?(\[credit\]|credits?)|recurring[- ]credit|spend hosted credits/i;
const classes = (c: CardInstance): string[] => {
  const out: string[] = [];
  if (def(c)?.type_code === 'hardware') out.push('hardware');
  if (ECON.test(def(c)?.stripped_text ?? '')) out.push('econ');
  if (kwOf(c).includes('icebreaker')) out.push('breaker');
  return out;
};
type Row = { action: GameAction & { targetServerId?: string; cardInstanceId?: string }; score: number };
function game(arm: string, file: string, k: number, OUT: string) {
  const report = JSON.parse(readFileSync(join('tests/fixtures/human-games', file), 'utf8'));
  const seed = report.config.seed + 7919 * k;
  const runner = arm === 'label' ? new HeuristicRunnerAI({ planner: false }) : (createAgent('runner', 'normal') as HeuristicRunnerAI);
  let ranking: Row[] | null = null;
  let capture = false;
  const own = runner.rankMainActions.bind(runner);
  (runner as unknown as { rankMainActions: unknown }).rankMainActions = (s: GameState, legal?: never) => {
    const rows = own(s, legal);
    if (capture && !ranking) ranking = (rows as unknown as Row[]).map(r => ({ action: r.action, score: r.score }));
    return rows;
  };
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, report.config.corpDeck, report.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner });
  const diag = installDiagnostics();
  let cands: GameAction[] | null = null;
  diag.onCandidates = (side, _v, actions) => { if (capture && side === 'runner' && !cands) cands = [...actions]; };
  const lab = (s: GameState, a: Row['action']) => {
    if (a.type === 'INITIATE_RUN') return `RUN ${a.targetServerId?.startsWith('remote') ? 'remote' : a.targetServerId}`;
    const c = a.cardInstanceId ? s.runner.grip.find(x => x.instanceId === a.cardInstanceId) : undefined;
    return a.type.replace('_CARD', '').replace('PLAY_OPERATION_OR_EVENT', 'PLAY') + (c ? ` ${def(c)?.title}` : '');
  };
  const sc = (x: number) => (x === -Infinity ? '-Inf' : +x.toFixed(3));
  const installs: Record<string, unknown>[] = [];
  let lastRun: Record<string, unknown> | null = null;
  let flat: Record<string, unknown> | null = null;
  const mix: Record<string, Record<string, number>> = { early: {}, late: {} };
  let n = 0;
  while (n++ < 12000 && !gr.state.winner && gr.state.turnNumber <= 60) {
    const b = gr.state;
    const main = b.activePlayer === 'runner' && !b.activeRun && !activePrompt(b) && b.pendingPrompts.length === 0 && b.runner.clicks > 0;
    const legal = main ? getLegalActions(b, 'runner') : [];
    const offered = main && b.turnNumber <= 6 ? b.runner.grip.filter(c => classes(c).length && legal.some(a => a.type === 'INSTALL_CARD' && (a as Row['action']).cardInstanceId === c.instanceId)) : [];
    capture = main && (offered.length > 0);
    ranking = null; cands = null;
    if (!gr.step()) break;
    const a = gr.last as Row['action'];
    const s = gr.state;
    if (main && a) { const m = mix[b.turnNumber <= 6 ? 'early' : 'late']; const t = a.type.replace('_CARD', '').replace('PLAY_OPERATION_OR_EVENT', 'PLAY').replace('INITIATE_RUN', 'RUN'); m[t] = (m[t] ?? 0) + 1; }
    if (main && a?.type === 'INITIATE_RUN') {
      let line: unknown = null;
      try { line = inDecision(structuredClone(b), 'runner', () => { const v = arm === 'label' ? structuredClone(b) : runnerDecisionView(structuredClone(b)); const l = inDecision(v, 'runner', () => runLine(v, a.targetServerId!)); const p = (l.parts ?? {}) as Record<string, number>; return { kind: l.refused ? 'refused' : ((l.end as { kind?: string } | null)?.kind ?? null), worth: +(l.worth ?? 0).toFixed(3), damage: p.damage ?? null, win: p.win ?? null }; }); } catch (e) { line = 'err ' + String(e).slice(0, 60); }
      const sv = b.corp.servers[a.targetServerId!];
      lastRun = { turn: b.turnNumber, server: a.targetServerId, grip: b.runner.grip.length, credits: b.runner.credits, tags: b.runner.tags, clicks: b.runner.clicks, ice: sv?.ice.map(i => [def(i)?.title, i.isRezzed]) ?? [], line };
    }
    if (s.winner === 'corp' && /flatlined/.test(s.winReason ?? '') && !flat) {
      flat = { turn: s.turnNumber, activePlayer: b.activePlayer, inRun: b.activeRun ? { server: b.activeRun.server } : null, lastRun: b.activeRun ? lastRun : null, lastRunAny: lastRun, gripBefore: b.runner.grip.length, tags: b.runner.tags, credits: b.runner.credits, corpAction: b.activePlayer === 'corp' ? lab(b, a) : null, brainDamage: (b.runner as { brainDamage?: number }).brainDamage ?? null };
    }
    if (!capture) continue;
    capture = false;
    const rows = (ranking ?? []) as Row[];
    const open = rows.filter(r => r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN');
    for (const c of offered) {
      const i = open.findIndex(r => r.action.type === 'INSTALL_CARD' && r.action.cardInstanceId === c.instanceId);
      installs.push({ turn: b.turnNumber, clicks: b.runner.clicks, credits: b.runner.credits, title: def(c)?.title, cost: def(c)?.cost ?? 0, cls: classes(c),
        rank: i, score: i >= 0 ? sc(open[i].score) : null, nOpen: open.length,
        short: cands ? (cands as Row['action'][]).some(x => x.type === 'INSTALL_CARD' && (x as Row['action']).cardInstanceId === c.instanceId) : null,
        picked: a?.type === 'INSTALL_CARD' && a.cardInstanceId === c.instanceId, pick: a ? lab(b, a) : null,
        above: i > 0 ? open.slice(0, Math.min(i, 3)).map(r => [lab(b, r.action), sc(r.score)]) : [] });
    }
  }
  appendFileSync(OUT, JSON.stringify({ arm, game: file, k, seed, winner: gr.state.winner ?? null, winReason: gr.state.winReason ?? null, turns: gr.state.turnNumber, installs, flat, mix,
    discards: ((gr.state as unknown as { log?: { message?: string }[] }).log ?? []).filter(e => /^Runner discarded/.test(e.message ?? '')).length }) + '\n');
}
const FIXTURES = ["report-101.json", "report-102.json", "report-103.json", "report-105.json", "report-106.json", "report-107.json", "report-33.json", "report-34.json", "report-35.json", "report-36.json", "report-37.json", "report-38.json", "report-39.json", "report-40.json", "report-41.json", "report-42.json", "report-43.json", "report-44.json", "report-45.json", "report-47.json", "report-48.json", "report-49.json", "report-50.json", "report-51.json", "report-52.json", "report-53.json", "report-56.json", "report-92.json", "report-93.json", "report-94.json", "report-99.json"];
if (process.env.SHARD) {
  const [shard, shards] = process.env.SHARD.split('/').map(Number);
  const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
  let j = 0;
  for (const k of [1, 2, 3, 4]) for (const file of FIXTURES) for (const arm of ['beta', 'label']) {
    if (j++ % shards === shard) { for (const clear of Object.values(aiCacheClears)) clear(); game(arm, file, k, outFile); }
  }
} else {
  const a = process.argv.slice(2).filter(x => x !== '--');
  game(a[0], a[1], Number(a[2]), a[3]);
}
