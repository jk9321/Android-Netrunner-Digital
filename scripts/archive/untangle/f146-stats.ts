/**
 * F146 bars 4 and 5 (brief netrunner-ai/untangle/briefs/f146-hold-question-speed.md rev 0): the hold cache's stats and
 * U1w's work meter, the branch against its parent. Scripts only; measurement only (no patch on either tree).
 *
 * Two trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   base    BASE's src from git (default beta 158a0c6, the parent F146 branches from);
 *   branch  this checkout's src.
 * Each deal is played whole on base, then on branch. At every top-level agent answer (both sides' chooseAction, the Corp's
 * chooseRez) the two must agree on the answer and on the hold cache's `holdCacheStats` asked and searched during it
 * (bar 4); at every Corp look-ahead decision on the work the meter read and whether the cap stopped it (diagnostics
 * onWork, bar 5). A deal's line: its first difference of each kind (none expected), its totals on both trees (asked,
 * searched, work, capped decisions). Brief rev 1, commit 2 (BASE = commit 1, the work meter moves): `firstCapped`, the
 * first answer whose capped flag differs, and `ok`, whether the first answer difference is at or after it (or none).
 *
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/archive/untangle/f146-stats.ts
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/f146-stats.ts -- POOL=batch,nrdb
 * Summed by scripts/archive/untangle/f146-stats-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../../runner-rework/facts-trees';
import { corpMain, dealsOf, key, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f146-stats', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 150);
const BASE = process.env.BASE ?? '158a0c61f05b708273100d657b33f581a788917a';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

function trees(): { base: string; branch: string } {
  rmSync(root, { recursive: true, force: true });
  const base = join(root, 'base');
  const branch = join(root, 'branch');
  mkdirSync(base, { recursive: true });
  mkdirSync(branch, { recursive: true });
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
  execSync(`git archive ${BASE} src | tar -x -C ${base}`);
  cpSync('src', join(branch, 'src'), { recursive: true });
  return { base, branch };
}

type Rec = { step: number; side: string; what: string; a: string; asked: number; searched: number; work?: number; capped?: boolean };

async function main() {
  const dirs = trees();
  const imp = (dir: string, p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const t = { base: await loadTree('base', dirs.base), branch: await loadTree('branch', dirs.branch) };
  const diag = { base: await imp(dirs.base, 'ai/diagnostics.ts'), branch: await imp(dirs.branch, 'ai/diagnostics.ts') };
  const stats = { base: (await imp(dirs.base, 'ai/corp/hold.ts')).holdCacheStats, branch: (await imp(dirs.branch, 'ai/corp/hold.ts')).holdCacheStats };
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, base: BASE });
  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    const c0 = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r0 = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    if (!c0 || !r0) {
      out({ kind: 'error', pool, seed: d.seed, error: 'deck not found' });
      continue;
    }
    const play = (name: 'base' | 'branch') => {
      const tree: any = t[name];
      const hs = stats[name];
      tree.clear();
      const recs: Rec[] = [];
      const sink = diag[name].installDiagnostics();
      let cur: Rec | null = null;
      sink.onWork = (work: number, capped: boolean) => {
        if (cur) {
          cur.work = work;
          cur.capped = capped;
        }
      };
      const agents = { corp: tree.createAgent('corp', 'normal'), runner: tree.createAgent('runner', 'normal') };
      const g = new tree.GameRunner(tree.core.createInitialGameState(tree.decks.deckGameSetup(d.seed, c0, r0)), agents);
      let step = 0;
      const wrap = (agent: any, side: string, method: string) => {
        const f = agent[method]?.bind(agent);
        if (!f) return;
        agent[method] = (...a: any[]) => {
          const rec: Rec = { step, side, what: side === 'corp' && method === 'chooseAction' && corpMain(tree.core, a[0]) ? 'main' : method, a: '', asked: hs.asked, searched: hs.searched };
          const outer = cur;
          cur = rec;
          try {
            const r = f(...a);
            rec.a = key(r);
            return r;
          } finally {
            rec.asked = hs.asked - rec.asked;
            rec.searched = hs.searched - rec.searched;
            cur = outer;
            recs.push(rec);
          }
        };
      };
      wrap(agents.corp, 'corp', 'chooseAction');
      wrap(agents.corp, 'corp', 'chooseRez');
      wrap(agents.runner, 'runner', 'chooseAction');
      for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
      diag[name].installDiagnostics();
      const sum = (f: (r: Rec) => number) => recs.reduce((s, r) => s + f(r), 0);
      const tot = { asked: sum(r => r.asked), searched: sum(r => r.searched), work: sum(r => r.work ?? 0), worked: recs.filter(r => r.work !== undefined).length, capped: recs.filter(r => r.capped).length, mains: recs.filter(r => r.what === 'main').length };
      return { recs, end: { T: g.state.turnNumber, steps: step, winner: g.state.winner ?? null }, tot };
    };
    try {
      const b = play('base');
      const r = play('branch');
      let first: Record<string, unknown> | null = null;
      let firstStats: Record<string, unknown> | null = null;
      let firstWork: Record<string, unknown> | null = null;
      let firstCapped: Record<string, unknown> | null = null;
      let statsDiff = 0;
      let workDiff = 0;
      const n = Math.min(b.recs.length, r.recs.length);
      for (let i = 0; i < n; i++) {
        const x = b.recs[i];
        const y = r.recs[i];
        if (x.step !== y.step || x.side !== y.side || x.what !== y.what || x.a !== y.a) {
          first = { i, step: x.step, side: x.side, what: x.what, base: x.a.slice(0, 160), branch: y.a.slice(0, 160) };
          break;
        }
        if (x.asked !== y.asked || x.searched !== y.searched) {
          statsDiff++;
          firstStats ??= { i, step: x.step, side: x.side, what: x.what, base: [x.asked, x.searched], branch: [y.asked, y.searched] };
        }
        if (!!x.capped !== !!y.capped) firstCapped ??= { i, step: x.step, base: [x.work ?? null, x.capped ?? null], branch: [y.work ?? null, y.capped ?? null] };
        if (x.work !== y.work || x.capped !== y.capped) {
          workDiff++;
          firstWork ??= { i, step: x.step, side: x.side, base: [x.work ?? null, x.capped ?? null], branch: [y.work ?? null, y.capped ?? null] };
        }
      }
      if (!first && b.recs.length !== r.recs.length) first = { i: n, what: 'length', base: b.recs.length, branch: r.recs.length };
      // F146 commit 2's bar: the first answer difference at or after the first decision whose capped flag differs
      const ok = !first || (!!firstCapped && (first.i as number) >= (firstCapped.i as number));
      out({ kind: 'deal', pool, seed: d.seed, base: b.end, branch: r.end, answers: n, first, statsDiff, firstStats, workDiff, firstWork, firstCapped, ok, totBase: b.tot, totBranch: r.tot });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `done-${shard}`), 'ok');
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
