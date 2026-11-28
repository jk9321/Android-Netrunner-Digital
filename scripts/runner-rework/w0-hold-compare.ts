/**
 * R-C1 W0 bar 2a (brief netrunner-ai/runner-rework/briefs/rc1-w0-one-traversal.md rev 1; red team 4): the Corp's answers
 * whole. Every distinct `serverHold` call the AI makes on the g1 and NRDB g1 deals (b4/lockstep.ts's pools) is asked of
 * BASE's hold.ts too, in the same process and the same module graph, and the two `Hold`s are compared whole (holds, rez,
 * rezCost, need, budget, margin, entries, and any other field), Infinity and -0 told apart.
 *
 * One tree: this checkout's src copied, with BASE's `src/ai/corp/hold.ts` beside it as `src/ai/corp/holdBase.ts` (its
 * imports resolve to the tree's own modules, so both answer under the same pricing frame, memo and decision anchor), and
 * the tree's `serverHold` wrapped by name (the hook method of rc1-timing.ts: every caller, hold.ts's own included, goes
 * through the wrapper). A call is distinct by the board without its log, the server and the options (hold-baseline.ts's
 * key). BASE's answer is asked inside the branch's call frame, after the branch's own answer.
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/w0-hold-compare.ts -- BASE=<40-char sha> POOL=batch,nrdb
 *   ARGS="BASE=<sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/runner-rework/w0-hold-compare.ts
 * One line per deal ({pool, seed, calls, distinct, diffs, first}), errors as {kind: 'error'}; summed by
 * scripts/runner-rework/w0-hold-compare-sum.mjs. The script goes when W1's bar carries it (W1 re-runs bars 2a and 2b).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree } from './facts-trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<40-character sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/w0-hold-compare', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
/** At most this many differing calls written out per deal (all are counted). */
const SHOW = Number(process.env.SHOW ?? 3);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));

function baseHold(): string {
  for (let tries = 0; ; tries++) {
    try {
      return execSync(`git show ${BASE}:src/ai/corp/hold.ts`, { encoding: 'utf8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (e) {
      // On CI the checkout is shallow and four processes share it: fetch, retried
      if (tries >= 8) throw e;
      try {
        execSync(`git fetch --depth 1 origin ${BASE}`, { stdio: 'ignore' });
      } catch {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
}

function makeTree(): string {
  rmSync(root, { recursive: true, force: true });
  const dir = join(root, 'tree');
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  // SELFTEST=1: BASE's last breach is worth 1, not 0, so the comparison must report differences (it sees one when there is one)
  const at0 = '    if (j + 1 >= this.targets.length) return 0;';
  writeFileSync(join(dir, 'src/ai/corp/holdBase.ts'), process.env.SELFTEST === '1' ? baseHold().replace(at0, () => at0.replace('return 0', 'return 1')) : baseHold());
  const f = join(dir, 'src/ai/corp/hold.ts');
  const text = readFileSync(f, 'utf8');
  const at = 'export function serverHold(state: GameState, server: string, opts: HoldOptions): Hold {';
  if (text.split(at).length !== 2) throw new Error('hold.ts: the serverHold hook does not match once');
  writeFileSync(
    f,
    `${text.replace(at, () => 'function __serverHold(state: GameState, server: string, opts: HoldOptions): Hold {')}
export function serverHold(state: GameState, server: string, opts: HoldOptions): Hold {
  const h = __serverHold(state, server, opts);
  const w = (globalThis as any).__w0Watch;
  if (w) w(state, server, opts, h);
  return h;
}
`,
  );
  return dir;
}

/** A Hold as text, every field, Infinity, NaN and -0 kept apart. */
const whole = (h: unknown) => JSON.stringify(h, (_k, v) => (typeof v === 'number' && (!Number.isFinite(v) || Object.is(v, -0)) ? `#${Object.is(v, -0) ? '-0' : v}` : v));

type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

async function main() {
  const dir = makeTree();
  const t = await loadTree('tree', dir);
  const base = await import(/* @vite-ignore */ join(dir, 'src', 'ai/corp/holdBase.ts'));
  const G = globalThis as any;
  let acc = { calls: 0, distinct: 0, diffs: 0, first: [] as unknown[] };
  let seen = new Set<string>();
  let inside = false;
  G.__w0Watch = (state: GameState, server: string, opts: unknown, h: unknown) => {
    // A call made while BASE answers (by a shared module that reads the branch's serverHold) is not one the AI made
    if (inside) return;
    acc.calls++;
    const rest: Partial<GameState> = { ...state };
    delete rest.log;
    const key = createHash('sha1').update(JSON.stringify(rest)).update(`|${server}|${JSON.stringify(opts)}`).digest('hex');
    if (seen.has(key)) return;
    seen.add(key);
    acc.distinct++;
    inside = true;
    let b: unknown;
    try {
      b = base.serverHold(state, server, opts);
    } finally {
      inside = false;
    }
    if (whole(b) !== whole(h)) {
      acc.diffs++;
      if (acc.first.length < SHOW) acc.first.push({ turn: state.turnNumber, server, opts, branch: JSON.parse(whole(h)), base: JSON.parse(whole(b)) });
    }
  };
  const recs = (id: string): Deal[] => JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${id}.json`, 'utf8'));
  const pools: Record<string, Deal[]> = { batch: recs(RECORDS[0]), nrdb: recs(RECORDS[1]) };
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    if (!pools[pool]) throw new Error(`unknown pool ${pool}`);
    for (const d of pools[pool]) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  for (let i = shard; i < sources.length; i += shards) {
    const { pool, d } = sources[i];
    acc = { calls: 0, distinct: 0, diffs: 0, first: [] };
    // Distinct within a deal (a board of one deal is never another's)
    seen = new Set();
    try {
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      t.clear();
      const gr = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
      let steps = 0;
      while (steps < MAX_STEPS && gr.step()) steps++;
      out({ pool, seed: d.seed, steps, winner: gr.state.winner ?? null, ...acc });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, ...acc, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  if (process.env.OUT_DIR) writeFileSync(join(process.env.OUT_DIR, `done-${shard}.txt`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main();
