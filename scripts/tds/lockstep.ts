/**
 * Top-Down Solutions speed lead lockstep: scripts/r272b/lockstep.ts with a third pool, `tds` (every Corp deck holding
 * Top-Down Solutions or Humanoid Resources against every Runner deck, TDS_GAMES deals each). Measurement only.
 * The rest as R-272b's (brief netrunner-ai/runner-rework/briefs/rd-272b-prompt-topk.md):
 *
 * Trees: base (BASE, plays the deals) and each commit of COMMITS in order, the last the tip (here c1: the dedupe
 * structure commit, c2: the two-stage commit). At every decision each commit's tree is asked the same board with a
 * fresh agent holding the playing agent's fields from before the ask (so a moved pick does not carry into later asks);
 * the order of the asks alternates. A moved pick is put on the first commit of the chain that moves it.
 * Reported per deal and tree, by side: decisions and their ms, look-ahead decisions and the capped ones (the cap's sink,
 * diagnostics onWork), and the ms inside a Runner install pick's scored answer (Muse, Simulchip...: prompts.ts
 * scoredAnswer, timed by a wrapper patched into each tree's copy, outermost call only), with the commit's
 * installPlayStats (asks, folded, staged) where the tree has them.
 *
 *   ARGS="BASE=<full sha> COMMITS=c1:<sha>,c2:<sha> NOCAP=1 POOL=muse,std" npx vite-node scripts/r272b/lockstep.ts
 * NOCAP=1 lifts both work caps in every tree (to tell a move the answers make from one the work meter makes).
 * POOL: muse (every Corp deck against each Standard-pool Runner deck holding Muse, MUSE_GAMES deals each), std (every
 * pairing, one deal). Seeds as scripts/levelup-sweep/counts.ts's (pairing p, game g: 1000 + (p - 1) * 10 + 1 + g).
 * Summed by scripts/r272b/lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { readArgs } from '../untangle/trees';

readArgs();
const env = process.env;
const BASE = env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const COMMITS = (env.COMMITS ?? '').split(',').filter(Boolean).map(x => {
  const [name, sha] = x.split(':');
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error(`COMMITS: ${x} needs name:<full sha>`);
  return { name, sha };
});
if (!COMMITS.length) throw new Error('COMMITS=c1:<sha>,...,tip:<sha> is required');
const [shard, shards] = (env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (env.POOL ?? 'muse,std').split(',');
const MUSE_GAMES = Number(env.MUSE_GAMES ?? 2);
const TDS_GAMES = Number(env.TDS_GAMES ?? 1);
const DEALS = (env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const MAX_STEPS = Number(env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(env.MAX_MIN ?? 90);
const KEEP = Number(env.KEEP ?? 20);
const root = resolve(env.TROOT ?? 'node_modules/.cache/tds-lockstep', String(shard));
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const r1 = (x: number) => Math.round(x * 10) / 10;
const G = globalThis as any;

// The install pick's timer: the tree's scoredAnswer renamed, a wrapper timing the outermost call on a Runner install pick
const ANSWER_AT = 'function scoredAnswer(state: GameState, side: SideCode, prompt: Prompt, memory: RunnerMemory | undefined, at: ChainAt, allowed?: (a: GameAction) => boolean): GameAction | undefined {';
const ANSWER_WRAP = `function scoredAnswer(state: GameState, side: SideCode, prompt: Prompt, memory: RunnerMemory | undefined, at: ChainAt, allowed?: (a: GameAction) => boolean): GameAction | undefined {
  const __t = (globalThis as any).__r272bInstall;
  if (!__t || __t.depth || side !== 'runner' || prompt.kind !== 'effect_cards' || !(prompt as any).source?.data?.install) return __scoredAnswer(state, side, prompt, memory, at, allowed);
  const __t0 = performance.now();
  __t.depth++;
  try {
    return __scoredAnswer(state, side, prompt, memory, at, allowed);
  } finally {
    __t.depth--;
    __t.cur.ms += performance.now() - __t0;
    __t.cur.n++;
  }
}
function __scoredAnswer(state: GameState, side: SideCode, prompt: Prompt, memory: RunnerMemory | undefined, at: ChainAt, allowed?: (a: GameAction) => boolean): GameAction | undefined {`;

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
type SideTally = { n: number; ms: number; look: number; capped: number };
type Tally = { corp: SideTally; runner: SideTally; install: { n: number; ms: number } };
const newTally = (): Tally => ({ corp: { n: 0, ms: 0, look: 0, capped: 0 }, runner: { n: 0, ms: 0, look: 0, capped: 0 }, install: { n: 0, ms: 0 } });

async function load(name: string, sha: string) {
  fetchSha(sha);
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execSync(`git archive ${sha} src | tar -x -C ${dir}`);
  const f = join(dir, 'src/ai/prompts.ts');
  const text = readFileSync(f, 'utf8');
  if (text.split(ANSWER_AT).length !== 2) throw new Error(`${name}: scoredAnswer's header does not match once`);
  writeFileSync(f, text.replace(ANSWER_AT, () => ANSWER_WRAP));
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  // One import at a time (parallel imports of one module graph can leave vite-node waiting with nothing to run)
  const mods: any[] = [];
  for (const p of ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'data/testDecks/standardPool.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts', 'ai/diagnostics.ts', 'ai/stepCounts.ts']) mods.push(await m(p));
  const [ai, po, core, decks, pool, hv, ev, vm, iv, runLine, diag, steps] = mods;
  if (env.NOCAP === '1') (await m('ai/turnPlanner.ts')).PLANNER.workCap = { corp: Infinity, runner: Infinity };
  const tree = { name, ai, po, core, decks, pool, stats: steps.installPlayStats as { on: boolean; asks: number; folded: number; staged?: number } | undefined, tally: newTally(), clear: () => {} };
  const sink = diag.installDiagnostics();
  sink.onWork = (_w: number, capped: boolean, side: Side) => {
    tree.tally[side].look++;
    if (capped) tree.tally[side].capped++;
  };
  if (tree.stats) tree.stats.on = true;
  // One object: the sink and play() read the same tally, which clear() replaces
  tree.clear = () => {
    hv.clearHandCaches();
    ev.clearDamageThreats();
    vm.clearBuildTargets?.();
    iv.clearDeckShares?.();
    vm.valueLoops?.clear();
    runLine.clearBreachAnswers?.();
    tree.tally = newTally();
    if (tree.stats) Object.assign(tree.stats, { asks: 0, folded: 0, staged: 0 });
  };
  return tree;
}
type Tree = Awaited<ReturnType<typeof load>>;

// The playing agent's fields before an ask (memory, plan line...), copied into a fresh agent of another tree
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
type Deal = { pool: string; seed: number; c: any; r: any; muse: boolean };

function play(trees: Tree[], d: Deal) {
  const [base, ...chain] = trees;
  for (const t of trees) t.clear();
  const timer = { depth: 0, cur: base.tally.install };
  G.__r272bInstall = timer;
  const moved: Record<string, { corp: number; runner: number }> = {};
  const movedList: unknown[] = [];
  let step = 0;
  let asks = 0;
  const askOn = (t: Tree, side: Side, m: string, agent: any, args: unknown[]) => {
    timer.cur = t.tally.install;
    const t0 = performance.now();
    const a = agent[m](...args);
    const row = t.tally[side];
    row.n++;
    row.ms += performance.now() - t0;
    return JSON.stringify(a ?? null);
  };
  const wrap = (agent: any, side: Side) => {
    for (const m of METHODS) {
      const f = agent[m];
      if (typeof f !== 'function') continue;
      const own = { [m]: f.bind(agent) };
      agent[m] = (s: GameState, ...rest: unknown[]) => {
        const fields = snapshot(agent);
        const shadows = () => chain.map(t => askOn(t, side, m, copyFields(fields, t.ai.createAgent(side, 'normal')), [s, ...rest]));
        const first = asks++ % 2 ? shadows() : null;
        const t0 = performance.now();
        timer.cur = base.tally.install;
        const mine = own[m](s, ...rest);
        base.tally[side].n++;
        base.tally[side].ms += performance.now() - t0;
        const picks = [JSON.stringify(mine ?? null), ...(first ?? shadows())];
        for (let i = 1; i < picks.length; i++) {
          if (picks[i] === picks[i - 1]) continue;
          const row = (moved[chain[i - 1].name] ??= { corp: 0, runner: 0 });
          row[side]++;
          if (movedList.length < KEEP) movedList.push({ commit: chain[i - 1].name, step, T: s.turnNumber, side, m, before: picks[i - 1].slice(0, 240), after: picks[i].slice(0, 240) });
        }
        return mine;
      };
    }
    return agent;
  };
  const agents = { corp: wrap(base.ai.createAgent('corp', 'normal'), 'corp'), runner: wrap(base.ai.createAgent('runner', 'normal'), 'runner') };
  const g = new base.po.GameRunner(base.core.createInitialGameState(base.decks.deckGameSetup(d.seed, d.c, d.r)), agents);
  let error: string | null = null;
  const t0 = performance.now();
  try {
    while (step < MAX_STEPS && g.step()) step++;
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  G.__r272bInstall = undefined;
  const s = g.state;
  const sideOut = (x: SideTally) => ({ n: x.n, ms: r1(x.ms), look: x.look, capped: x.capped });
  return {
    kind: 'deal', pool: d.pool, seed: d.seed, corp: d.c.id, runner: d.r.id, muse: d.muse, steps: step, T: s.turnNumber, winner: s.winner ?? null, error, wall: r1(performance.now() - t0),
    trees: Object.fromEntries(trees.map(t => [t.name, { corp: sideOut(t.tally.corp), runner: sideOut(t.tally.runner), install: { n: t.tally.install.n, ms: r1(t.tally.install.ms) }, stats: t.stats ? { asks: t.stats.asks, folded: t.stats.folded, staged: t.stats.staged ?? 0 } : null }])),
    moved, movedList,
  };
}

async function main() {
  const trees: Tree[] = [await load('base', BASE)];
  for (const c of COMMITS) trees.push(await load(c.name, c.sha));
  const decks: any[] = trees[0].pool.STANDARD_POOL_DECKS;
  const corps = decks.filter(x => x.side === 'corp');
  const runners = decks.filter(x => x.side === 'runner');
  const all: Deal[] = [];
  const seen = new Set<number>();
  const add = (pool: string, ci: number, ri: number, g: number) => {
    const seed = 1000 + (ci * runners.length + ri) * 10 + 1 + g;
    if (seen.has(seed) || (DEALS.length && !DEALS.includes(seed))) return;
    seen.add(seed);
    all.push({ pool, seed, c: corps[ci], r: runners[ri], muse: (runners[ri].cards as Record<string, number>).Muse > 0 });
  };
  for (const pool of POOLS)
    corps.forEach((_, ci) =>
      runners.forEach((r, ri) => {
        if (pool === 'std') add(pool, ci, ri, 0);
        else if (pool === 'muse' && (r.cards as Record<string, number>).Muse > 0) for (let g = 0; g < MUSE_GAMES; g++) add(pool, ci, ri, g);
        else if (pool === 'tds' && ['Top-Down Solutions', 'Humanoid Resources'].some(t => (corps[ci].cards as Record<string, number>)[t] > 0)) for (let g = 0; g < TDS_GAMES; g++) add(pool, ci, ri, g);
      }),
    );
  const mine = all.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, commits: COMMITS, nocap: env.NOCAP === '1', deals: mine.length, loadS: Math.round((Date.now() - started) / 1000) });
  for (const d of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', seed: d.seed });
      continue;
    }
    out(play(trees, d));
  }
  out({ kind: 'done' });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
