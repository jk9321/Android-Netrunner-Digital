/**
 * Tree search stage 0 lockstep (brief netrunner-ai/tree-search/stage0-brief.md rev 1.2: commit 1's gate, each arm's
 * plumbing check and fire count). Measurement only; branch ai-tree-stage0 (never merges).
 *
 * Trees, each its own module graph: `base` plays the deals (BASE=<full sha>, git archive of its src; BASE=self, a copy
 * of this checkout's src with every stage 0 switch off). Each arm of ARMS is a copy of this checkout's src with its
 * switches set in its own runnerReply.ts STAGE0 (name:mult:arm, e.g. off:1:S,S4:4:S,S16:16:S), and its own PLAN_OFF keys in an
 * optional fourth field, '/'-separated (D16p:16:D:corpDebts.placementRules/+intakeEcon). At every decision of a side
 * in SIDES (default corp) each arm is asked the same board with a fresh agent holding the playing agent's fields from
 * before the ask (its plan memory and held line), so a moved pick does not carry into later asks; whether the arms
 * are asked before or after the base alternates. A moved pick is an arm's answer that differs from the base's.
 *
 * Per deal and tree, by side: decisions and their ms; Corp look-ahead decisions, capped ones and their work (the
 * planner's onWork), their ms inside planTurn, the reply calls' samples and ms (searchClock.replyMs), the lines played
 * (onCandidates); and the tree's stage0Stats (W0, phase 2 samples, decisions that reached their target). These give
 * the fire count (moved Corp picks a game, paired ms, work ratio, capped share, samples a decision) and the stale numbers
 * (ms per reply sample, the reply's share of Corp time, a line playout's cost in samples).
 *
 *   ARGS="BASE=<full sha>|self ARMS=off:1:S SIDES=corp,runner POOL=batch" SHARD=0/256 npx vite-node scripts/tree-stage0/lockstep.ts
 * POOL: batch (the shipped decks: corp-losses' and head-to-head's), std (STANDARD_POOL_DECKS). GAMES per pairing (default
 * 1), seeds as corp-losses' (1000 + (p - 1) * max(10, GAMES) + g + 1). DEALS=seed,seed (only those). MAX_STEPS (default
 * 6000). MAX_MIN (default 100): once a piece's wall clock passes it, the deal under way stops asking the arms and its
 * record says `cut` at the step it reached (ai-script's 108-minute deadline). A `part` record is printed at the start
 * of every Corp turn, so a piece stopped by the deadline still shows its first decisions.
 * Summed by scripts/tree-stage0/lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { readArgs } from '../untangle/trees';

readArgs();
const env = process.env;
const BASE = env.BASE ?? '';
if (BASE !== 'self' && !/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> or BASE=self is required');
const ARMS = (env.ARMS ?? '').split(',').filter(Boolean).map(x => {
  const [name, mult, arm, off = '', log = ''] = x.split(':');
  if (!name || !Number.isInteger(Number(mult)) || Number(mult) < 1 || !arm) throw new Error(`ARMS: ${x} needs name:mult:arm[:planOff[:log]]`);
  if (log && log !== 'log' && log !== 'race') throw new Error(`ARMS: ${x}: the fifth field is 'log', 'race' or empty`);
  // An optional fourth field: the arm's own PLAN_OFF keys, '/'-separated (e.g. corpDebts.placementRules/+intakeEcon); a
  // fifth, 'log': the teacher logger's hook installed on that arm's tree (branch ai-tree-teacher: the logger on/off gate);
  // 'race': the same hook with no negatives (STAGE0.negatives 0, so the arm's Corp ms is its own), read for arm R's fire
  // count: the raced (pickable) lines of each Corp look-ahead, their teacher samples, and whether they hold REF's pick
  return { name, mult: Number(mult), arm, off: off.split('/').filter(Boolean).join(','), log: log === 'log', race: log === 'race' };
});
// REF=<arm name>: each arm's picks are also compared with that arm's (movedRef), e.g. the logger arm against the same arm without it
const REF = env.REF ?? '';
if (REF && !ARMS.some(a => a.name === REF)) throw new Error(`REF=${REF} is not one of ARMS`);
if (!ARMS.length) throw new Error('ARMS=name:mult:arm,... is required');
const SIDES = new Set((env.SIDES ?? 'corp').split(','));
const [shard, shards] = (env.SHARD ?? '0/1').split('/').map(Number);
const POOL = env.POOL ?? 'batch';
const GAMES = Number(env.GAMES ?? 1);
const DEALS = (env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const MAX_STEPS = Number(env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(env.MAX_MIN ?? 100);
const KEEP = Number(env.KEEP ?? 12);
const root = resolve(env.TROOT ?? 'node_modules/.cache/tree-stage0-lockstep', String(shard));
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const r1 = (x: number) => Math.round(x * 10) / 10;
const overTime = () => (Date.now() - started) / 60000 > MAX_MIN;

function fetchSha(sha: string) {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${sha}^{commit}`, { stdio: 'ignore' });
      return;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${sha}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
}

type Side = 'corp' | 'runner';
const newTally = () => ({
  corp: { n: 0, ms: 0 },
  runner: { n: 0, ms: 0 },
  look: 0, capped: 0, work: 0, planMs: 0, samples: 0, replyMs: 0, lines: 0, logged: 0, logLines: 0, negMs: 0,
  // 'race' arms: Corp chooseAction asks that ran a deep look-ahead (raceAsks); of them, the arm's own pick among its raced
  // lines (raceSelf, a check of the comparison), REF's pick among them (raceHolds); raced lines and their teacher samples
  raceAsks: 0, raceSelf: 0, raceHolds: 0, raceLines: 0, raceLineSamples: 0,
  // ...and by the planners' own picks (the record's picked line), which a pipeline step after the look-ahead can overrule
  // (corp/core.ts: money step M1, a held line's step, scoreNow): the arm's (racePlannerSelf, should be 100%) and, when
  // REF is a 'race' arm too, REF's planner pick among this arm's raced lines (raceRefAsks, raceHoldsPlanner)
  racePlannerSelf: 0, raceRefAsks: 0, raceHoldsPlanner: 0,
  // ...and the pipeline step that took each such ask's click (diagnostics onDecided, corp/core.ts tookClick): all asks
  // (raceBy) and the asks whose played move is not the planner's pick (raceOverBy)
  raceBy: {} as Record<string, number>, raceOverBy: {} as Record<string, number>,
  s0: { decisions: 0, measured: 0, w0: 0, phase2: 0, reached: 0, phase1Capped: 0, opened: 0, openedDecisions: 0, variantTried: 0, openedPickable: 0, variantInstall: 0, variantCredit: 0, variantDraw: 0, variantAdvance: 0, variantOperation: 0, variantOther: 0, deepSamples: 0, deepMoved: 0, deepMoveEnded: 0, deepNaked2: 0, deepNaked2Run: 0, deepNaked2Penalised: 0, deepCorpScored: 0, deepHeld: 0, deepHeldDone: 0, deepMaxSteps: 0, armFallback: 0, oRunnerDecisions: 0, econSlot: 0, econSlotWins: 0, raceDecisions: 0, raceRound0: 0, raceTopSamples: 0 },
});
type Tally = ReturnType<typeof newTally>;

async function load(name: string, sha: string | null, stage0?: { mult: number; arm: string }, planOff = '', log = false, race = false) {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (sha) {
    fetchSha(sha);
    execSync(`git archive ${sha} src | tar -x -C ${dir}`);
  } else cpSync('src', join(dir, 'src'), { recursive: true });
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  // One import at a time (parallel imports of one module graph can leave vite-node waiting with nothing to run)
  const mods: any[] = [];
  // Without the extension, as the tree's own modules import each other: vite-node keys a module by the path asked, so
  // 'ai/runnerReply.ts' would be a second instance whose STAGE0 and counters the agents never read
  for (const p of ['ai/index', 'ai/playout', 'core/index', 'data/decks', 'data/testDecks/standardPool', 'ai/handValues', 'ai/effectValues', 'ai/valueModel', 'ai/iceValues', 'ai/runner/runLine', 'ai/diagnostics', 'ai/turnPlanner', 'ai/runnerReply']) mods.push(await m(p));
  const [ai, po, core, decks, pool, hv, ev, vm, iv, runLine, diag, tp, rr] = mods;
  if (stage0) {
    if (!rr.STAGE0) throw new Error(`${name}: this tree has no STAGE0 (runnerReply.ts)`);
    Object.assign(rr.STAGE0, stage0);
  }
  if (planOff) (await m('ai/synergy')).applyPlanOff(planOff);
  const tree = { name, ai, po, core, decks, pool, race, lastTop: null as Set<string> | null, lastPicked: '', records: 0, lastStep: '', tally: newTally(), s0Before: { ...(rr.stage0Stats ?? {}) }, replyBefore: 0, clear: () => {}, close: () => {} };
  const sink = diag.installDiagnostics();
  sink.onWork = (work: number, capped: boolean, side: Side, ms: number) => {
    if (side !== 'corp') return;
    tree.tally.look++;
    tree.tally.work += work;
    tree.tally.planMs += ms;
    if (capped) tree.tally.capped++;
  };
  // A tree from before the sampler's side argument (beta before ai-tree-stage0) calls it with the values only: the Corp's
  sink.onReplySamples = (values: number[], side?: Side) => {
    if (side !== 'runner') tree.tally.samples += values.length;
  };
  sink.onCandidates = (side: Side, values: number[]) => {
    if (side === 'corp') tree.tally.lines += values.length;
  };
  if (log) {
    if (!rr.teacherArm) throw new Error(`${name}: this tree has no teacher logger (runnerReply.ts teacherArm)`);
    sink.onTeacherDecision = (row: any) => {
      tree.tally.logged++;
      tree.tally.logLines += row.lines.length;
      tree.tally.negMs += row.negativeMs;
    };
  }
  if (race) {
    if (!rr.teacherArm) throw new Error(`${name}: this tree has no teacher logger (runnerReply.ts teacherArm)`);
    rr.STAGE0.negatives = 0;
    // The ask's last deep look-ahead: its pickable lines' first actions (arm R: the raced lines once round 0 is done)
    sink.onTeacherDecision = (row: any) => {
      if (!row.deep) return;
      const raced = row.lines.filter((l: any) => !l.negative && l.pickable);
      tree.lastTop = new Set(raced.map((l: any) => JSON.stringify(l.first)));
      tree.lastPicked = JSON.stringify(row.lines.find((l: any) => l.picked)?.first ?? null);
      tree.records++;
      tree.tally.raceLines += raced.length;
      tree.tally.raceLineSamples += raced.reduce((n: number, l: any) => n + (l.teacher?.n ?? 0), 0);
    };
    sink.onDecided = (step: string) => {
      tree.lastStep = step;
    };
  }
  tree.clear = () => {
    hv.clearHandCaches();
    ev.clearDamageThreats();
    vm.clearBuildTargets?.();
    iv.clearDeckShares?.();
    vm.valueLoops?.clear();
    runLine.clearBreachAnswers?.();
    tree.tally = newTally();
    tree.s0Before = { ...(rr.stage0Stats ?? {}) };
    tree.replyBefore = tp.searchClock.replyMs;
  };
  // The deal's reply ms and stage 0 tallies, read as differences of the tree's always-on counters
  tree.close = () => {
    tree.tally.replyMs = tp.searchClock.replyMs - tree.replyBefore;
    for (const k of Object.keys(tree.tally.s0) as (keyof Tally['s0'])[]) tree.tally.s0[k] = (rr.stage0Stats?.[k] ?? 0) - ((tree.s0Before as any)[k] ?? 0);
  };
  return tree;
}
type Tree = Awaited<ReturnType<typeof load>>;

// The playing agent's fields before an ask (plan memory, held line...), copied into a fresh agent of another tree
type Fields = { k: string; inst: boolean; v: unknown }[];
function snapshot(from: any): Fields {
  const f: Fields = [];
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (typeof v === 'function') continue;
    if (v === null || typeof v !== 'object') f.push({ k, inst: false, v });
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) f.push({ k, inst: false, v: structuredClone(v) });
    else f.push({ k, inst: true, v: structuredClone({ ...v }) });
  }
  return f;
}
function copyFields(f: Fields, to: any) {
  for (const { k, inst, v } of f) {
    if (!inst) to[k] = v !== null && typeof v === 'object' ? structuredClone(v) : v;
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone(v));
  }
  return to;
}

const METHODS = ['chooseAction', 'chooseRez', 'chooseOffTurn'] as const;
type Deal = { seed: number; c: any; r: any };

function play(base: Tree, arms: Tree[], d: Deal) {
  for (const t of [base, ...arms]) t.clear();
  const moved: Record<string, { corp: number; runner: number }> = Object.fromEntries(arms.map(a => [a.name, { corp: 0, runner: 0 }]));
  const movedRef: Record<string, { corp: number; runner: number }> = Object.fromEntries(arms.map(a => [a.name, { corp: 0, runner: 0 }]));
  const refAt = arms.findIndex(a => a.name === REF);
  const movedList: unknown[] = [];
  let step = 0;
  let asks = 0;
  let cut = false;
  const askOn = (t: Tree, side: Side, m: string, agent: any, args: unknown[]) => {
    const t0 = performance.now();
    const a = agent[m](...args);
    t.tally[side].n++;
    t.tally[side].ms += performance.now() - t0;
    return JSON.stringify(a ?? null);
  };
  const wrap = (agent: any, side: Side) => {
    for (const m of METHODS) {
      const f = agent[m];
      if (typeof f !== 'function') continue;
      const own = f.bind(agent);
      agent[m] = (s: GameState, ...rest: unknown[]) => {
        if (!SIDES.has(side) || cut || (cut = overTime())) {
          const t0 = performance.now();
          const mine = own(s, ...rest);
          base.tally[side].n++;
          base.tally[side].ms += performance.now() - t0;
          return mine;
        }
        const fields = snapshot(agent);
        for (const t of arms) {
          t.lastTop = null;
          t.records = 0;
          t.lastStep = '';
        }
        const shadows = () => arms.map(t => askOn(t, side, m, copyFields(fields, t.ai.createAgent(side, 'normal')), [s, ...rest]));
        const first = asks++ % 2 ? shadows() : null;
        const t0 = performance.now();
        const mine = own(s, ...rest);
        base.tally[side].n++;
        base.tally[side].ms += performance.now() - t0;
        const picks = first ?? shadows();
        const mineKey = JSON.stringify(mine ?? null);
        if (refAt >= 0) picks.forEach((p, i) => p !== picks[refAt] && movedRef[arms[i].name][side]++);
        arms.forEach((t, i) => {
          if (!t.race || !t.lastTop || side !== 'corp' || m !== 'chooseAction') return;
          t.tally.raceAsks++;
          if (t.lastTop.has(picks[i])) t.tally.raceSelf++;
          else if (movedList.length < KEEP) movedList.push({ arm: `${t.name}:ownPickNotRaced`, step, T: s.turnNumber, side, m, base: `records ${t.records}; planner picked ${t.lastPicked}; raced ${[...t.lastTop].join(' | ')}`.slice(0, 600), arm_: picks[i].slice(0, 200) });
          if (refAt >= 0 && t.lastTop.has(picks[refAt])) t.tally.raceHolds++;
          if (t.lastTop.has(t.lastPicked)) t.tally.racePlannerSelf++;
          const by = t.lastStep || 'none';
          t.tally.raceBy[by] = (t.tally.raceBy[by] ?? 0) + 1;
          if (picks[i] !== t.lastPicked) {
            t.tally.raceOverBy[by] = (t.tally.raceOverBy[by] ?? 0) + 1;
            if (movedList.length < KEEP) movedList.push({ arm: `${t.name}:over:${by}`, step, T: s.turnNumber, side, m, base: `records ${t.records}; planner picked ${t.lastPicked}`.slice(0, 400), arm_: picks[i].slice(0, 200) });
          }
          const ref = refAt >= 0 ? arms[refAt] : null;
          if (ref && ref !== t && ref.race && ref.lastTop) {
            t.tally.raceRefAsks++;
            if (t.lastTop.has(ref.lastPicked)) t.tally.raceHoldsPlanner++;
          }
        });
        picks.forEach((p, i) => {
          if (p === mineKey) return;
          moved[arms[i].name][side]++;
          if (movedList.length < KEEP) movedList.push({ arm: arms[i].name, step, T: s.turnNumber, side, m, base: mineKey.slice(0, 200), arm_: p.slice(0, 200) });
        });
        return mine;
      };
    }
    return agent;
  };
  const record = (kind: string, g: any, error: string | null, wall: number) => {
    for (const t of [base, ...arms]) t.close();
    const s = g.state;
    const tallies = Object.fromEntries([base, ...arms].map(t => [t.name, { ...t.tally, corp: { n: t.tally.corp.n, ms: r1(t.tally.corp.ms) }, runner: { n: t.tally.runner.n, ms: r1(t.tally.runner.ms) }, planMs: r1(t.tally.planMs), replyMs: r1(t.tally.replyMs) }]));
    out({ kind, seed: d.seed, corp: d.c.id, runner: d.r.id, steps: step, T: s.turnNumber, winner: s.winner ?? null, error, cut, wall: r1(wall), trees: tallies, moved, ...(refAt >= 0 && { movedRef, ref: REF }), movedList });
  };
  const agents = { corp: wrap(base.ai.createAgent('corp', 'normal'), 'corp'), runner: wrap(base.ai.createAgent('runner', 'normal'), 'runner') };
  const g = new base.po.GameRunner(base.core.createInitialGameState(base.decks.deckGameSetup(d.seed, d.c, d.r)), agents);
  let error: string | null = null;
  const t0 = performance.now();
  let corpTurn = -1;
  try {
    while (step < MAX_STEPS && g.step()) {
      step++;
      // A running record at each new Corp turn (the deadline keeps what a piece printed)
      if (g.state.activePlayer === 'corp' && g.state.turnNumber !== corpTurn) {
        corpTurn = g.state.turnNumber;
        record('part', g, null, performance.now() - t0);
      }
    }
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  record('deal', g, error, performance.now() - t0);
}

async function main() {
  const base = await load('base', BASE === 'self' ? null : BASE, BASE === 'self' ? { mult: 1, arm: 'S' } : undefined);
  const arms: Tree[] = [];
  for (const a of ARMS) arms.push(await load(a.name, null, { mult: a.mult, arm: a.arm }, a.off, a.log, a.race));
  const decks: any[] = POOL === 'std' ? base.pool.STANDARD_POOL_DECKS : (await import('../nsg-sample-decks')).ALL_DECKS;
  const corps = decks.filter(x => x.side === 'corp');
  const runners = decks.filter(x => x.side === 'runner');
  const all: Deal[] = [];
  let pairing = 0;
  for (const c of corps)
    for (const r of runners) {
      pairing++;
      for (let g = 0; g < GAMES; g++) {
        const seed = 1000 + (pairing - 1) * Math.max(10, GAMES) + g + 1;
        if (!DEALS.length || DEALS.includes(seed)) all.push({ seed, c, r });
      }
    }
  const mine = all.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, arms: ARMS, sides: [...SIDES], pool: POOL, deals: mine.length, of: all.length, loadS: Math.round((Date.now() - started) / 1000) });
  for (const d of mine) {
    if (overTime()) {
      out({ kind: 'skipped', seed: d.seed });
      continue;
    }
    play(base, arms, d);
  }
  out({ kind: 'done', minutes: r1((Date.now() - started) / 60000) });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
