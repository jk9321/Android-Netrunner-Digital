/**
 * Untangle U1d bar 2 (brief netrunner-ai/untangle/briefs/u1d-reply-budget.md, bars in netrunner-ai/untangle/u1d/bars.md):
 * the diagnostics' `reply` and `planner` tallies, the base's against the branch's, on the same deals. Two trees, each its
 * own module graph (facts-trees.ts loadTree): `base` (BASE's src from git) and `branch` (this checkout's src). Each tree
 * plays every deal to its end by GameRunner (RULE-SCRIPT-RULES) with a fresh diagnostics sink, and the two sinks' `reply`
 * and `planner` groups are printed per deal with `same` (every field equal). Measurement only: no patch, no switch.
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u1d-tallies.ts -- BASE=<sha> POOL=batch,nrdb
 *   ARGS="BASE=<sha> POOL=batch DEALS=1001" npx vite-node scripts/archive/untangle/u1d-tallies.ts
 * Sum: node scripts/archive/untangle/u1d-tallies-sum.mjs <dir>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../../runner-rework/facts-trees';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u1d-tallies', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

function baseSrc(dir: string) {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${BASE}^{commit}`, { stdio: 'ignore' });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${BASE}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
  execSync(`git archive ${BASE} src | tar -x -C ${dir}`);
}

async function main() {
  rmSync(root, { recursive: true, force: true });
  const trees: { name: string; t: any; diag: any }[] = [];
  for (const name of ['base', 'branch']) {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    if (name === 'base') baseSrc(dir);
    else cpSync('src', join(dir, 'src'), { recursive: true });
    const t = await loadTree(name, dir);
    const diag = await import(/* @vite-ignore */ join(dir, 'src/ai/diagnostics.ts'));
    trees.push({ name, t, diag });
  }
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, deals: mine.length });
  for (const { pool, d } of mine) {
    const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    const got: Record<string, any> = {};
    for (const { name, t, diag } of trees) {
      try {
        if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
        t.clear();
        const sink = diag.installDiagnostics();
        const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
        let steps = 0;
        while (steps < MAX_STEPS && !g.state.winner && g.step()) steps++;
        got[name] = { reply: { ...sink.reply }, planner: { ...sink.planner }, winner: g.state.winner ?? null, steps };
      } catch (e) {
        got[name] = { error: String(e).slice(0, 300) };
      }
    }
    const same = JSON.stringify(got.base) === JSON.stringify(got.branch);
    out({ kind: 'deal', pool, seed: d.seed, same, ...got });
  }
  out({ kind: 'done', shard });
}

main().catch(e => {
  out({ kind: 'fatal', error: String(e?.stack ?? e).slice(0, 500) });
  process.exitCode = 1;
});
