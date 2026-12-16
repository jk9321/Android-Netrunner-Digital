/**
 * Teacher data logger, stage 2 (branch ai-tree-teacher, never merges; netrunner-ai/teacher-run/builder-step0.md section 4).
 * Plays Corp-vs-Runner games with the teacher Corp (STAGE0_MULT / STAGE0_ARM=D through scripts/reply-env.ts, plan
 * switches through PLAN_OFF) against the frozen Runner of this tree, planner on or, for a seeded RUNNER_OFF share of the
 * deals, planner off (the teacher-run opponent mix). At every Corp look-ahead decision the tree's teacher hook
 * (turnPlanner.ts teacherRecord, diagnostics onTeacherDecision) gives every line's end board, its one-turn and teacher
 * samples and the off-shortlist negatives; boards are written as snapshots (snapshot.ts: what the Corp sees).
 *
 *   ARGS="POOL=batch GAMES=1 SEED_BASE=9000000 RUNNER_OFF=0.25 PLAN_OFF=corpDebts.placementRules,+intakeEcon STAGE0_MULT=16 STAGE0_ARM=D" \
 *     SHARD=0/256 OUT_DIR=out/files/0 npx vite-node scripts/tree-teacher/log.ts
 *
 * Deals: every Corp deck v every Runner deck of POOL (batch: the shipped decks; std: STANDARD_POOL_DECKS), GAMES each
 * from GAME_FROM, seed SEED_BASE + (pairing - 1) x max(10, GAMES) + g + 1 (corp-losses' form; pick a SEED_BASE no
 * batch used). SHARD i/n plays every n-th deal (of DEALS=seed,seed only, when given: a top-up). MAX_MIN (default 100): no
 * new game starts after it (ai-script's deadline); a game the deadline stops is lost, finished ones are kept.
 * Output: OUT_DIR/teacher-<i>.jsonl.gz, one gzip member per finished game (concatenated members are one valid gzip):
 * a `game` line (seed, decks, Runner planner, winner, turns, Corp ms) then one `decision` line per logged decision.
 * Stdout: one short summary line per game.
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createInitialGameState, createRng, nextFloat } from '../../src/core';
import { deckGameSetup, type DeckList } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { HeuristicCorpAI } from '../../src/ai/corpAI';
import { HeuristicRunnerAI } from '../../src/ai/runnerAI';
import { GameRunner } from '../../src/ai/playout';
import { installDiagnostics } from '../../src/ai/diagnostics';
import type { TeacherDecision } from '../../src/ai/turnPlanner';
import { STAGE0, teacherArm } from '../../src/ai/runnerReply';
import { applyPlanOff } from '../../src/ai/synergy';
import { ALL_DECKS } from '../nsg-sample-decks';
import { aiCacheClears } from '../cache-clears';
import { applyReplyEnv } from '../reply-env';
import { readArgs } from '../untangle/trees';
import { snapshot } from '../../src/ai/teacherNet/snapshot';

readArgs();
const env = process.env;
applyReplyEnv();
if (env.PLAN_OFF) applyPlanOff(env.PLAN_OFF);
if (!teacherArm()) throw new Error(`the teacher arm is not set (STAGE0_MULT > 1 and STAGE0_ARM=D or R): mult=${STAGE0.mult} arm=${STAGE0.arm}`);
const [shard, shards] = (env.SHARD ?? '0/1').split('/').map(Number);
const POOL = env.POOL ?? 'batch';
const GAMES = Number(env.GAMES ?? 1);
const GAME_FROM = Number(env.GAME_FROM ?? 0);
const SEED_BASE = Number(env.SEED_BASE ?? 9_000_000);
const RUNNER_OFF = Number(env.RUNNER_OFF ?? 0.25);
const MAX_STEPS = Number(env.MAX_STEPS ?? 6000);
// DEALS=seed,seed: only those deals (a top-up of the deals a run's deadline skipped or stopped)
const DEALS = (env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const MAX_MIN = Number(env.MAX_MIN ?? 100);
const OUT_DIR = env.OUT_DIR ?? 'out/teacher';
const started = Date.now();
mkdirSync(OUT_DIR, { recursive: true });
const file = join(OUT_DIR, `teacher-${shard}.jsonl.gz`);

let rows: Record<string, unknown>[] = [];
// The pipeline step that took the outer decision's click (corp/core.ts tookClick: lookahead, money, lineStep, scoreNow...):
// the last onDecided before chooseAction returns (the playouts' own fire earlier, inside the look-ahead)
let lastStep: string | null = null;
const sink = installDiagnostics();
sink.onDecided = step => {
  lastStep = step;
};
sink.onTeacherDecision = (row: TeacherDecision) => {
  rows.push({
    kind: 'decision',
    i: rows.length,
    turn: row.turn,
    clicks: row.clicks,
    decisionSeed: row.decisionSeed,
    mult: row.mult,
    arm: row.arm,
    capped: row.capped,
    deep: row.deep,
    negativeMs: Math.round(row.negativeMs),
    root: snapshot(row.root),
    lines: row.lines.map(l => ({ ...l, end: l.end ? snapshot(l.end, l.redeal) : null, redeal: l.redeal.length })),
  });
};

const decks: DeckList[] = POOL === 'std' ? STANDARD_POOL_DECKS : ALL_DECKS;
const corps = decks.filter(d => d.side === 'corp');
const runners = decks.filter(d => d.side === 'runner');
const deals: { seed: number; c: DeckList; r: DeckList }[] = [];
let pairing = 0;
for (const c of corps)
  for (const r of runners) {
    pairing++;
    for (let g = GAME_FROM; g < GAMES; g++) {
      const seed = SEED_BASE + (pairing - 1) * Math.max(10, GAMES) + g + 1;
      if (!DEALS.length || DEALS.includes(seed)) deals.push({ seed, c, r });
    }
  }
const mine = deals.filter((_, k) => k % shards === shard);
console.log(JSON.stringify({ kind: 'start', shard, shards, pool: POOL, deals: mine.length, of: deals.length, mult: STAGE0.mult, arm: STAGE0.arm, planOff: env.PLAN_OFF ?? '', runnerOff: RUNNER_OFF }));

for (const d of mine) {
  if ((Date.now() - started) / 60000 > MAX_MIN) {
    console.log(JSON.stringify({ kind: 'skipped', seed: d.seed }));
    continue;
  }
  for (const clear of Object.values(aiCacheClears)) clear();
  rows = [];
  const asks: Record<string, number> = {};
  const runnerPlanner = nextFloat(createRng(d.seed * 7919 + 17)) >= RUNNER_OFF;
  let corpMs = 0;
  const corp = new HeuristicCorpAI();
  const timed = new Proxy(corp, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target) as unknown;
      if (typeof v !== 'function') return v;
      return (...args: unknown[]) => {
        const t = performance.now();
        const before = rows.length;
        lastStep = null;
        try {
          const out = (v as (...a: unknown[]) => unknown).apply(target, args);
          // The move the Corp played and the step that chose it, on the ask's last logged decision: a pipeline step outside
          // the look-ahead (money step M1, a held line's step, scoreNow, tagFirst) can play other than the planner's pick
          if (prop === 'chooseAction' && rows.length > before) Object.assign(rows[rows.length - 1], { played: out ?? null, by: lastStep });
          // Every Corp ask, by whether the teacher logged it: 'searched' (a logged decision), else the step that took it
          // (winNow, scoreNow, lineStep, heldLater: the search never ran), 'memoryStep' (onDecided 'lookahead' with no
          // logged decision: the plan memory's next step, no fresh search), 'none' (no main-phase step: a prompt answer)
          if (prop === 'chooseAction') {
            const kind = rows.length > before ? 'searched' : lastStep === 'lookahead' ? 'memoryStep' : (lastStep ?? 'none');
            asks[kind] = (asks[kind] ?? 0) + 1;
          }
          return out;
        } finally {
          corpMs += performance.now() - t;
        }
      };
    },
  });
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, d.c, d.r)), { corp: timed, runner: new HeuristicRunnerAI({ planner: runnerPlanner }) });
  let error: string | null = null;
  let steps = 0;
  const t0 = performance.now();
  try {
    while (steps < MAX_STEPS && g.step()) steps++;
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  const game = { kind: 'game', seed: d.seed, corp: d.c.id, runner: d.r.id, runnerPlanner, winner: g.state.winner ?? null, reason: g.state.winReason ?? null, turns: g.state.turnNumber, steps, error, corpMs: Math.round(corpMs), wallMs: Math.round(performance.now() - t0), decisions: rows.length, asks };
  appendFileSync(file, gzipSync([game, ...rows].map(x => JSON.stringify(x)).join('\n') + '\n'));
  console.log(JSON.stringify(game));
}
console.log(JSON.stringify({ kind: 'done', minutes: Math.round((Date.now() - started) / 6000) / 10 }));
