/* R-376 step 0 count (count-only branch ai-rd-hq-pressure-count, never merges): HQ pressure by TRUE HQ agendas at each Runner turn start, three arms.
   Args: human <out.jsonl>            Jeff's saved games as Runner (tests/fixtures/human-games, config.ai === 'corp')
         ai <beta|label> <file> <k> <out.jsonl>   that fixture's decks, seed + 7919*k, beta Corp v the arm's Runner.
   One JSON line per game: per board {turn, hqAg, hqSize, hqIce, credits, grip, canIn, missing, acts, runs, steals}. */
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { type CardInstance, type GameAction, type GameState, activePrompt, createInitialGameState, executeAction, getCardDefinition } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent, GameRunner } from '../../src/ai';
import '../../src/ai';
import { aiCacheClears } from '../cache-clears';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { inDecision } from '../../tests/helpers/pricing';
import { runnerDecisionView } from '../../src/ai/turnPlanner';
import { runLine } from '../../src/ai/runner/runLine';
import { applyPlanOff } from '../../src/ai/synergy';
applyPlanOff(process.env.PLAN_OFF ?? '');
const TAG = process.env.PLAN_OFF ? '+off:' + process.env.PLAN_OFF : '';
const args = process.argv.slice(2).filter(a => a !== '--');
const dir = 'tests/fixtures/human-games';
const kwOf = (c: CardInstance) => (getCardDefinition(c.cardCode)?.keywords ?? '').toLowerCase();
const isAgenda = (c: CardInstance) => getCardDefinition(c.cardCode)?.type_code === 'agenda';
const NEED: Record<string, string> = { barrier: 'fracter', 'code gate': 'decoder', sentry: 'killer' };
function breakerTypes(s: GameState): Set<string> {
  const out = new Set<string>();
  for (const p of s.runner.rig.programs) { const k = kwOf(p); if (!k.includes('icebreaker')) continue; for (const t of ['fracter', 'decoder', 'killer']) if (k.includes(t)) out.add(t); if (/\bai\b/.test(k)) out.add('ai'); }
  return out;
}
/** Breaker types HQ's rezzed ice needs that the rig lacks (keyword check; an AI breaker counts for all). */
function missing(s: GameState): string[] {
  const have = breakerTypes(s);
  if (have.has('ai')) return [];
  const need = new Set<string>();
  for (const ice of s.corp.servers.hq.ice) { if (!ice.isRezzed) continue; const k = kwOf(ice); for (const [t, b] of Object.entries(NEED)) if (k.includes(t) && !have.has(b)) need.add(b); }
  return [...need];
}
function canIn(s: GameState): string {
  try {
    const c = structuredClone(s);
    return inDecision(c, 'runner', () => { const v = runnerDecisionView(c); const l = inDecision(v, 'runner', () => runLine(v, 'hq')); return l.refused ? 'refused' : (l.end as { kind?: string } | null)?.kind ?? 'none'; });
  } catch (e) { return 'error'; }
}
type Board = { turn: number; hqAg: number; hqSize: number; hqIce: number; hqIceRezzed: number; credits: number; grip: number; canIn: string | null; missing: string[]; acts: Record<string, number>; runs: Record<string, number>; steals: number };
class Track {
  boards: Board[] = [];
  private last = -1;
  private cur: Board | null = null;
  private openStreak = false;
  before(s: GameState) {
    if (s.activePlayer === 'runner' && !s.activeRun && !activePrompt(s) && s.pendingPrompts.length === 0 && s.runner.clicks > 0 && s.turnNumber !== this.last) {
      this.last = s.turnNumber;
      const hqAg = s.corp.hq.filter(isAgenda).length;
      const ci = hqAg >= 2 || this.openStreak ? canIn(s) : null;
      if (hqAg >= 2 && (ci === 'out' || ci === 'refused')) this.openStreak = true;
      this.cur = { turn: s.turnNumber, hqAg, hqSize: s.corp.hq.length, hqIce: s.corp.servers.hq.ice.length, hqIceRezzed: s.corp.servers.hq.ice.filter(i => i.isRezzed).length, credits: s.runner.credits, grip: s.runner.grip.length, canIn: ci, missing: missing(s), acts: {}, runs: {}, steals: 0 };
      this.boards.push(this.cur);
    }
  }
  step(b: GameState, a: GameAction, s: GameState) {
    const cur = this.cur;
    if (!cur || b.turnNumber !== cur.turn) return;
    const runner = (a as { player?: string }).player === 'runner' && b.activePlayer === 'runner';
    if (runner && !b.activeRun && !activePrompt(b)) {
      let k: string = a.type;
      const id = (a as { cardInstanceId?: string }).cardInstanceId;
      if (a.type === 'INSTALL_CARD' && id) {
        const c = b.runner.grip.find(x => x.instanceId === id);
        const kw = c ? kwOf(c) : '';
        const miss = missing(b);
        k = !kw.includes('icebreaker') ? 'INSTALL other' : miss.some(t => kw.includes(t)) || (miss.length > 0 && /\bai\b/.test(kw)) ? 'INSTALL missing breaker' : 'INSTALL breaker';
      } else if (a.type === 'DRAW_CARD') {
        const miss = missing(b);
        const held = b.runner.grip.some(c => { const kw = kwOf(c); return kw.includes('icebreaker') && (miss.some(t => kw.includes(t)) || /\bai\b/.test(kw)); });
        k = miss.length > 0 && !held ? 'DRAW dig' : 'DRAW_CARD';
      } else if (a.type === 'INITIATE_RUN') {
        const t = (a as { targetServerId?: string }).targetServerId ?? '?';
        k = 'RUN ' + (t.startsWith('remote') ? 'remote' : t);
      } else if (a.type === 'PLAY_OPERATION_OR_EVENT') k = s.activeRun && !b.activeRun ? 'EVENT run' : 'EVENT other';
      cur.acts[k] = (cur.acts[k] ?? 0) + 1;
    }
    if (s.activeRun && (!b.activeRun || b.activeRun !== s.activeRun && b.activeRun.server !== s.activeRun.server) && s.activePlayer === 'runner') {
      const t = s.activeRun.server;
      const key = t.startsWith('remote') ? 'remote' : t;
      if (!b.activeRun) cur.runs[key] = (cur.runs[key] ?? 0) + 1;
    }
    const onHq = b.activeRun?.server === 'hq' || s.activeRun?.server === 'hq';
    const gained = s.runner.scoreArea.filter(isAgenda).length - b.runner.scoreArea.filter(isAgenda).length;
    if (onHq && gained > 0) cur.steals += gained;
  }
  close() { if (this.cur && this.cur.canIn !== null) { /* streak bookkeeping is in the aggregate */ } }
  streakOpen(ci: string | null) { if (ci && ci !== 'out' && ci !== 'refused') this.openStreak = false; }
}
function playHuman(out: string) {
  for (const file of readdirSync(dir).filter(x => x.endsWith('.json')).sort()) {
    const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    if (!report.moves?.length || !report.config || report.config.ai !== 'corp') continue;
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const t = new Track();
    let err: string | null = null;
    try {
      for (const move of report.moves as GameAction[]) { t.before(s); const b = s; s = executeAction(s, move); t.step(b, move, s); const last = t.boards.at(-1); if (last) t.streakOpen(last.canIn); }
    } catch (e) { err = String(e).slice(0, 120); }
    appendFileSync(out, JSON.stringify({ arm: 'jeff', game: file, corpDeck: report.config.corpDeck?.id ?? report.config.corpDeck?.name, runnerDeck: report.config.runnerDeck?.id ?? report.config.runnerDeck?.name, winner: s.winner ?? null, err, boards: t.boards }) + '\n');
    console.log(file, t.boards.length, s.winner, err ?? '');
  }
}
function playAi(arm: string, file: string, k: number, out: string) {
  const report = JSON.parse(readFileSync(join(dir, file), 'utf8'));
  const seed = report.config.seed + 7919 * k;
  const runner = arm === 'label' ? new HeuristicRunnerAI({ planner: false }) : createAgent('runner', 'normal');
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, report.config.corpDeck, report.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner });
  const t = new Track();
  let n = 0;
  while (n++ < 12000 && !gr.state.winner && gr.state.turnNumber <= 60) {
    t.before(gr.state);
    const b = gr.state;
    if (!gr.step()) break;
    t.step(b, gr.last!, gr.state);
    const last = t.boards.at(-1); if (last) t.streakOpen(last.canIn);
  }
  appendFileSync(out, JSON.stringify({ arm: arm + TAG, game: file, k, seed, winner: gr.state.winner ?? null, turns: gr.state.turnNumber, boards: t.boards }) + '\n');
}
const FIXTURES = ["report-101.json", "report-102.json", "report-103.json", "report-105.json", "report-106.json", "report-107.json", "report-33.json", "report-34.json", "report-35.json", "report-36.json", "report-37.json", "report-38.json", "report-39.json", "report-40.json", "report-41.json", "report-42.json", "report-43.json", "report-44.json", "report-45.json", "report-47.json", "report-48.json", "report-49.json", "report-50.json", "report-51.json", "report-52.json", "report-53.json", "report-56.json", "report-92.json", "report-93.json", "report-94.json", "report-99.json"];
const RUN = playAi;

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
if (!process.env.SHARD) { if (args[0] === 'human') playHuman(args[1]); else playAi(args[1], args[2], Number(args[3]), args[4]); }
