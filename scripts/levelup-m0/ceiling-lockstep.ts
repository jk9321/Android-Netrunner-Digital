/**
 * Game-time ceiling base (tree search plan, Jeff's question 3, 12-12): how much slower a whole self-play game is on a
 * given beta (TIP) than on the Dec 10 beta (BASE, bdf7b2d), which the 1.25x game-time ceiling is measured from.
 * Measurement only: no line of play changes in either tree.
 *
 * Two trees, each its own module graph, from git (git archive <sha> src):
 *   base  BASE's src;
 *   tip   TIP's src (a full SHA; default this checkout's src).
 * Each tree's only patch: replySampled (runnerReply.ts) is wrapped by a timer (outermost call only), so the Corp's reply
 * sampling share is known. Both trees play the SAME deals (Normal v Normal, their own games: moves may differ, as the
 * game-time ceiling counts), in the same process, the order alternating per deal so warm-up and machine drift favour
 * neither. Every top-level decision is timed by side; each tree has a diagnostics sink installed (no decision reads it,
 * diagnostics.ts) for look-ahead work (decisionWork's unit) and reply samples.
 *
 *   ARGS="BASE=<full sha> POOL=std GAMES=1" SHARD=0/256 npx vite-node scripts/levelup-m0/ceiling-lockstep.ts
 *   POOL: batch (shipped decks) or std (STANDARD_POOL_DECKS); seeds as scripts/levelup-m0/profile.ts (corp-losses').
 *   DEALS=seed,seed (only those), MAX_STEPS (default 6000), MAX_MIN (a shard's wall budget, default 95).
 * Summed by scripts/levelup-m0/ceiling-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DeckList } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const sha = (x: string) => /^[0-9a-f]{40}$/.test(x);
const BASE = process.env.BASE ?? '';
if (!sha(BASE)) throw new Error('BASE=<full sha> is required');
const TIP = process.env.TIP ?? '';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/ceiling-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'std').split(',');
const GAMES = Number(process.env.GAMES ?? 1);
const SEED_BASE = Number(process.env.SEED_BASE ?? 1000);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 95);
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const r1 = (x: number) => Math.round(x * 10) / 10;
const now = () => performance.now();
const G = globalThis as any;

const REPLY_AT = 'export function replySampled(';
const REPLY_TO = `export function replySampled(...a: Parameters<typeof __replySampled>): ReturnType<typeof __replySampled> {
  const g = globalThis as any;
  if (g.__ceilRs) return __replySampled(...a);
  g.__ceilRs = 1;
  const t0 = performance.now();
  try {
    return __replySampled(...a);
  } finally {
    g.__ceilRs = 0;
    g.__ceilReply(performance.now() - t0);
  }
}
function __replySampled(`;

function fetchSha(x: string) {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${x}^{commit}`, { stdio: 'ignore' });
      return;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${x}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
}

function makeTree(name: string, from: string): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (sha(from)) {
    fetchSha(from);
    execSync(`git archive ${from} src | tar -x -C ${dir}`);
  } else cpSync('src', join(dir, 'src'), { recursive: true });
  const f = join(dir, 'src/ai/runnerReply.ts');
  const text = readFileSync(f, 'utf8');
  if (text.split(REPLY_AT).length !== 2) throw new Error(`${name}: the replySampled patch does not match once`);
  writeFileSync(f, text.replace(REPLY_AT, () => REPLY_TO));
  return dir;
}

type Loaded = { ai: any; po: any; core: any; decks: any; diag: any; sink: any };
async function load(dir: string): Promise<Loaded> {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  // One at a time: vite-node never settles concurrent imports of one circular graph
  const ai = await m('ai/index.ts');
  const po = await m('ai/playout.ts');
  const core = await m('core/index.ts');
  const decks = await m('data/decks.ts');
  const diag = await m('ai/diagnostics.ts');
  return { ai, po, core, decks, diag, sink: null };
}

type Deal = { pool: string; seed: number; c: DeckList; r: DeckList };
function deals(): Deal[] {
  const pools: Record<string, DeckList[]> = { batch: ALL_DECKS, std: STANDARD_POOL_DECKS };
  const list: Deal[] = [];
  for (const pool of POOLS) {
    const decks = pools[pool];
    if (!decks) throw new Error(`unknown pool ${pool}`);
    let pairing = 0;
    for (const c of decks.filter(d => d.side === 'corp'))
      for (const r of decks.filter(d => d.side === 'runner')) {
        pairing++;
        for (let g = 0; g < GAMES; g++) {
          const seed = SEED_BASE + (pairing - 1) * Math.max(10, GAMES) + g + 1;
          if (ONLY.length && !ONLY.includes(seed)) continue;
          list.push({ pool, seed, c, r });
        }
      }
  }
  return list;
}

type Side = 'corp' | 'runner';
type Acc = { n: number; ms: number; max: number; replyMs: number; work: number; samples: number; capped: number };
const acc = (): Acc => ({ n: 0, ms: 0, max: 0, replyMs: 0, work: 0, samples: 0, capped: 0 });

function playDeal(t: Loaded, d: Deal) {
  const by: Record<Side, Acc> = { corp: acc(), runner: acc() };
  let deciding: Side | null = null;
  G.__ceilReply = (ms: number) => {
    if (deciding) by[deciding].replyMs += ms;
  };
  const sink = t.sink;
  sink.onWork = (work: number, capped: boolean) => {
    if (!deciding) return;
    by[deciding].work += work;
    if (capped) by[deciding].capped++;
  };
  sink.onReplySamples = (values: number[]) => {
    if (deciding) by[deciding].samples += values.length;
  };
  const wrap = (agent: any, side: Side) => {
    for (const name of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
      const f = agent[name];
      if (typeof f !== 'function') continue;
      agent[name] = (...a: any[]) => {
        if (deciding) return f.apply(agent, a);
        deciding = side;
        const t0 = now();
        try {
          return f.apply(agent, a);
        } finally {
          const ms = now() - t0;
          deciding = null;
          const A = by[side];
          A.n++;
          A.ms += ms;
          A.max = Math.max(A.max, ms);
        }
      };
    }
    return agent;
  };
  const agents = { corp: wrap(t.ai.createAgent('corp', 'normal'), 'corp'), runner: wrap(t.ai.createAgent('runner', 'normal'), 'runner') };
  const g = new t.po.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, d.c, d.r)), agents);
  let steps = 0;
  let error: string | null = null;
  const t0 = now();
  try {
    while (steps < MAX_STEPS && g.step()) steps++;
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  const wall = now() - t0;
  const side = (A: Acc) => ({ n: A.n, ms: r1(A.ms), max: r1(A.max), replyMs: r1(A.replyMs), work: Math.round(A.work), samples: A.samples, capped: A.capped });
  return { steps, T: g.state.turnNumber, winner: g.state.winner ?? null, score: [g.state.corp.score, g.state.runner.score], error, wall: r1(wall), corp: side(by.corp), runner: side(by.runner) };
}

async function main() {
  const dirs = { base: makeTree('base', BASE), tip: makeTree('tip', TIP) };
  const T: Record<'base' | 'tip', Loaded> = { base: await load(dirs.base), tip: await load(dirs.tip) };
  // A sink in each tree (installTop: each tree has its own pricing module); no decision reads it
  for (const n of ['base', 'tip'] as const) T[n].sink = T[n].diag.installDiagnostics();
  out({ kind: 'start', shard, shards, base: BASE, tip: TIP || 'checkout', pools: POOLS, games: GAMES, loadS: Math.round((Date.now() - started) / 1000) });
  for (const [k, d] of deals().entries()) {
    if (k % shards !== shard) continue;
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool: d.pool, seed: d.seed });
      continue;
    }
    // By deal, not by a shard's count (a shard often holds one deal): half the deals play base first
    const order: ('base' | 'tip')[] = (k >> 1) % 2 === 0 ? ['base', 'tip'] : ['tip', 'base'];
    const rec: Record<string, unknown> = { kind: 'deal', pool: d.pool, seed: d.seed, corpDeck: d.c.id, runnerDeck: d.r.id, first: order[0] };
    try {
      for (const n of order) rec[n] = playDeal(T[n], d);
      out(rec);
    } catch (e) {
      out({ kind: 'error', seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, ms: Date.now() - started });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, 'done'), 'ok');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
