/**
 * Untangle U9 step 0, items 3 and 4 (brief /mnt/project-files/netrunner-ai/untangle/briefs/u9-step0-can-get-in.md, rev 0):
 * what each reader would change, and what the two cliffs change. Scripts only; measurement only.
 *
 * Trees (u9-lib.ts), each its own module graph:
 *   src    this checkout's src copied unchanged: plays each source game (GameRunner), never asked (RULE-SCRIPT-RULES);
 *   ctl    this checkout's src with the READS hooks only (no value changes): the base every arm is compared with, and
 *          the record of which decisions read runSuccess and Baker's entry;
 *   A,B,C  the arm branches' src (ai-untangle-u9-arm-a/-b/-c, never merged), from git by SHA (ARM_A, ARM_B, ARM_C),
 *          with the READS hooks where they still match;
 *   F139s, R162s  this checkout's src with the cliff arms (u9-lib.ts), and the READS hooks.
 * At every decision of the source game (both sides' chooseAction, the Corp's chooseRez), before the playing agent decides,
 * each tree's agent (the playing agent's fields copied, u9-lib.ts copyFields) is asked on a copy of the board, in a
 * seeded order. An arm's pick that differs from ctl's is a moved pick, counted by side, kind (main, rez, other: prompts
 * and in-run) and the action's type. ctl's pick against the game's own is the copy's faithfulness. Arms B and C are asked
 * only in deals whose Runner deck holds Baker (elsewhere their entry is never read). Time: each tree's ms per decision.
 * Output per deal (one `deal` line): per tree, counts and ms; up to 8 moved examples per arm.
 *
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=200 ARMS=F139s,R162s" npx vite-node scripts/untangle/u9-lockstep.ts
 *   SHARD=0/256 ARM_A=<sha> ARM_B=<sha> ARM_C=<sha> npx vite-node scripts/untangle/u9-lockstep.ts
 * Summed by scripts/untangle/u9-lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from '../runner-rework/facts-trees';
import { dealsOf, key, readArgs } from './trees';
import { READS, SCRIPT_ARMS, copyFields, makeTree } from './u9-lib';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u9-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 105);
const GIT: Record<string, string | undefined> = { A: process.env.ARM_A, B: process.env.ARM_B, C: process.env.ARM_C };
const NAMES = (process.env.ARMS ?? 'A,B,C,F139s,R162s').split(',').filter(n => (n in GIT ? !!GIT[n] : !!SCRIPT_ARMS[n]));
const BAKER_ONLY = new Set(['B', 'C']);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;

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

async function main() {
  const trees: Record<string, Tree> = {};
  const skipped: Record<string, string[]> = {};
  const sw: Record<string, () => number> = {};
  const load = async (n: string, dir: string) => {
    const t = await loadTree(n, dir);
    const { swallowed } = await import(/* @vite-ignore */ join(dir, 'src/ai/stepCounts.ts'));
    const { dealTripwire } = await import(/* @vite-ignore */ join(dir, 'src/core/engine/helpers.ts'));
    swallowed.on = true;
    sw[n] = () => swallowed.failures.length + dealTripwire.failures.length;
    return t;
  };
  const src = await load('src', makeTree(root, 'src', []).dir);
  const ctl = makeTree(root, 'ctl', READS);
  if (ctl.skipped.length) throw new Error(`ctl: a READS hook did not match: ${ctl.skipped.join('; ')}`);
  trees.ctl = await load('ctl', ctl.dir);
  for (const n of NAMES) {
    if (n in GIT) {
      const sha = GIT[n]!;
      fetchSha(sha);
      const from = join(root, `git-${n}`);
      rmSync(from, { recursive: true, force: true });
      mkdirSync(from, { recursive: true });
      execSync(`git archive ${sha} src | tar -x -C ${from}`);
      const m = makeTree(root, n, READS, from);
      skipped[n] = m.skipped;
      trees[n] = await load(n, m.dir);
    } else {
      const m = makeTree(root, n, [...READS, ...SCRIPT_ARMS[n]]);
      skipped[n] = m.skipped;
      trees[n] = await load(n, m.dir);
    }
  }
  const all = ['ctl', ...NAMES];
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, arms: NAMES, git: GIT, skipped });

  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    try {
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const baker = JSON.stringify(r).includes('Baker');
      const asked = all.filter(n => baker || !BAKER_ONLY.has(n));
      src.clear();
      const agents: any = { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') };
      // Per tree: counts by side:kind, moved by side:kind:type, ms, reads (ctl), fires, swallowed throws
      const st: Record<string, any> = Object.fromEntries(asked.map(n => [n, { dec: {}, moved: {}, movedRead: {}, ms: { corpMain: 0, runnerMain: 0, other: 0 }, fires: {}, firesDec: 0, sw: 0, ex: [] }]));
      const ctlOff: Record<string, number> = {};
      let readDec: Record<string, number> = {};
      const inc = (o: any, k: string, n = 1) => (o[k] = (o[k] ?? 0) + n);
      let step = 0;
      let dec = 0;
      const ask = (side: 'corp' | 'runner', method: 'chooseAction' | 'chooseRez', args: any[], s: GameState) => {
        const main = method === 'chooseAction' && !s.activeRun && !s.pendingPrompts.length && s.activePlayer === side;
        const kind = method === 'chooseRez' ? 'rez' : main ? 'main' : 'other';
        const sk = `${side}:${kind}`;
        const order = [...asked];
        for (let j = order.length - 1; j > 0; j--) {
          const k = (d.seed * 7919 + step * 104729 + j * 31) % (j + 1);
          [order[j], order[k]] = [order[k], order[j]];
        }
        const picks: Record<string, string> = {};
        const lastMs: Record<string, number> = {};
        const types: Record<string, string> = {};
        let reads: Record<string, number> = {};
        for (const n of order) {
          const t = trees[n];
          t.clear();
          const agent = copyFields(agents[side], t.createAgent(side, 'normal'));
          const rd: Record<string, number> = {};
          const fires: Record<string, number> = {};
          G.__u9read = (x: string) => (rd[x] = (rd[x] ?? 0) + 1);
          G.__u9fire = (x: string) => (fires[x] = (fires[x] ?? 0) + 1);
          const sw0 = sw[n]();
          const t0 = performance.now();
          let a: any;
          try {
            a = agent[method](...structuredClone(args));
          } catch (e) {
            a = { error: String((e as Error).message).slice(0, 80) };
          } finally {
            G.__u9read = undefined;
            G.__u9fire = undefined;
          }
          const ms = performance.now() - t0;
          lastMs[n] = ms;
          const S = st[n];
          S.ms[main ? `${side}Main` : 'other'] += ms;
          S.sw += sw[n]() - sw0;
          inc(S.dec, sk);
          if (Object.keys(fires).length) {
            S.firesDec++;
            for (const [f, v] of Object.entries(fires)) inc(S.fires, f, v);
          }
          if (n === 'ctl') reads = rd;
          picks[n] = key(a);
          types[n] = a?.type ?? 'null';
        }
        for (const x of Object.keys(reads)) inc(readDec, `${x}:${sk}`);
        for (const n of asked) {
          if (n === 'ctl' || picks[n] === picks.ctl) continue;
          const S = st[n];
          inc(S.moved, `${sk}:${types.ctl}>${types[n]}`);
          for (const x of Object.keys(reads)) inc(S.movedRead, `${x}:${sk}`);
          if (S.ex.length < 8) S.ex.push({ step, T: s.turnNumber, sk, ctl: picks.ctl.slice(0, 140), arm: picks[n].slice(0, 140), reads });
        }
        dec++;
        if (process.env.DEBUG) out({ kind: 'dbg', step, sk, ms: Object.fromEntries(order.map(n => [n, Math.round(lastMs[n])])) });
        return picks.ctl;
      };
      const wrap = (side: 'corp' | 'runner', method: 'chooseAction' | 'chooseRez') => {
        const f = agents[side][method]?.bind(agents[side]);
        if (!f) return;
        agents[side][method] = (...a: any[]) => {
          const s: GameState = a[0];
          const ctlPick = (Date.now() - started) / 60000 > MAX_MIN ? null : ask(side, method, a, s);
          const r = f(...a);
          if (ctlPick !== null && key(r) !== ctlPick) inc(ctlOff, `${side}:${method}`);
          return r;
        };
      };
      wrap('corp', 'chooseAction');
      wrap('corp', 'chooseRez');
      wrap('runner', 'chooseAction');
      const g = new src.GameRunner(src.core.createInitialGameState(src.decks.deckGameSetup(d.seed, c, r)), agents);
      const t0 = performance.now();
      for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
      for (const n of asked) st[n].ms = Object.fromEntries(Object.entries(st[n].ms).map(([k, v]) => [k, Math.round(v as number)]));
      out({ kind: 'deal', pool, seed: d.seed, baker, T: g.state.turnNumber, winner: g.state.winner ?? null, steps: step, decisions: dec, ms: Math.round(performance.now() - t0), ctlOff, readDec, st });
      readDec = {};
    } catch (e) {
      G.__u9read = undefined;
      G.__u9fire = undefined;
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100, rss: Math.round(process.memoryUsage().rss / 1e6) });
}
main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
