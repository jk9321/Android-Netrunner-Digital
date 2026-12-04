/**
 * R-C2 Part 2a bars 5 and 6 (brief netrunner-ai/runner-rework/briefs/rc2-part2a-one-scale.md rev 1): the Corp's work and
 * the time, on each tree's own games. Measurement only: no tree is patched.
 *
 * Trees: `base` (BASE's src, from git: the commit before 2a), `branch` (this checkout's src) and `control` (BASE's src
 * again, played after the branch: the time arm, and a check that the base is reproducible, since its games must equal
 * base's). Each deal is played whole by each tree's own Normal agents, so base and branch games diverge where 2a changes a
 * pick; these readings are per decision, each tree on its own games (the batch pairs read the games themselves).
 * Per deal and tree:
 *   runner   top-level Runner decisions (GameRunner steps where the Runner acts) and their ms
 *   corp     top-level Corp decisions and their ms
 *   work     Corp look-ahead decisions (diagnostics onWork, turnPlanner.ts decisionWork), the work summed, the capped ones
 *   samples  reply samples played inside Corp decisions (onReplySamples calls; runnerReply.ts) and the values they carried
 *   tagged   bar 4 (red team minor 2): the Runner's tagged main boards and its picks there (REMOVE_TAG, a run), all and
 *            with one click left (tagged1, tagClear1, tagRun1)
 *   winner, steps, and (control only) whether its game equals base's (the winners and the step count)
 *
 *   SHARD=0/256 npx vite-node scripts/archive/runner-rework/rc2/part2a-corp.ts -- BASE=<full sha> POOL=batch,nrdb
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001" npx vite-node scripts/archive/runner-rework/rc2/part2a-corp.ts
 * Summed by part2a-corp-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { armSource } from '../../../tag-owner/trees';
import { type Tree, loadTree, makeTree } from '../../../runner-rework/rc2/trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/cp2-speed/deals-46375938025.json', nrdb: 'scripts/runner-rework/cp2-speed/deals-46377390531.json' };
const root = process.env.TROOT ?? join(tmpdir(), `rc2p2c-${shard}-${process.pid}`);
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };

const T: Record<string, Tree> = {};
const diag: Record<string, any> = {};

function playDeal(name: string, pool: string, d: Deal) {
  const t = T[name];
  for (const x of Object.values(T)) x.clear();
  const cd = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const rd = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!cd || !rd) throw new Error(`deal ${d.seed}: deck not found`);
  const agents = { runner: t.createAgent('runner', 'normal'), corp: t.createAgent('corp', 'normal') };
  const g = new t.GameRunner(t.core.createInitialGameState(t.m['data/decks.ts'].deckGameSetup(d.seed, cd, rd)), agents);
  const n = { runner: 0, runnerMs: 0, corp: 0, corpMs: 0, work: 0, workSum: 0, capped: 0, samples: 0, sampleValues: 0, steps: 0, tagged1: 0, tagClear1: 0, tagRun1: 0, tagged: 0, tagClear: 0, tagRun: 0 };
  let side: string | null = null;
  const run = () =>
    diag[name].withDiagnostics((dg: any) => {
      dg.onWork = (w: number, capped: boolean) => {
        n.work++;
        n.workSum += w;
        if (capped) n.capped++;
      };
      dg.onReplySamples = (values: number[]) => {
        if (side !== 'corp') return;
        n.samples++;
        n.sampleValues += values.length;
      };
      for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
        const s0 = g.state;
        side = t.core.actingSide(s0);
        // Bar 4 (red team minor 2): the Runner's picks on its tagged main boards, and on those with one click left
        const tagged = side === 'runner' && s0.activePlayer === 'runner' && !s0.activeRun && !s0.pendingPrompts.length && s0.runner.tags > 0 && s0.runner.clicks > 0;
        const t0 = performance.now();
        const ok = g.step();
        const ms = performance.now() - t0;
        if (!ok) break;
        if (tagged) {
          const type = g.last?.type;
          const one = s0.runner.clicks === 1;
          n.tagged++;
          if (one) n.tagged1++;
          if (type === 'REMOVE_TAG') {
            n.tagClear++;
            if (one) n.tagClear1++;
          }
          if (type === 'INITIATE_RUN') {
            n.tagRun++;
            if (one) n.tagRun1++;
          }
        }
        n.steps++;
        if (side === 'runner') {
          n.runner++;
          n.runnerMs += ms;
        } else if (side === 'corp') {
          n.corp++;
          n.corpMs += ms;
        }
      }
    });
  run();
  out({ kind: 'deal', tree: name, pool, seed: d.seed, winner: g.state.winner ?? null, n: Object.fromEntries(Object.entries(n).map(([k, v]) => [k, Math.round(v * 10) / 10])) });
}

async function main() {
  const t0 = Date.now();
  const base = process.env.BASE;
  // A full SHA: a runner's shallow clone fetches the base by id, and GitHub refuses an abbreviated one (run 46684633461)
  if (!base || !/^[0-9a-f]{40}$/.test(base)) throw new Error('BASE=<full 40-character sha> is needed');
  rmSync(root, { recursive: true, force: true });
  process.env.ARM_BASE = base;
  const baseSrc = armSource(join(root, 'git'), shard);
  const dirs = { base: makeTree(root, 'base', [], baseSrc), branch: makeTree(root, 'branch', []), control: makeTree(root, 'control', [], baseSrc) };
  for (const [name, dir] of Object.entries(dirs)) {
    T[name] = await loadTree(name, dir);
    diag[name] = await import(/* @vite-ignore */ join(dir, 'src', 'ai/diagnostics.ts'));
  }
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(RECORDS[pool], 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, base });
  for (const { pool, d } of mine) {
    for (const name of ['base', 'branch', 'control']) {
      try {
        playDeal(name, pool, d);
      } catch (e) {
        out({ kind: 'error', tree: name, pool, seed: d.seed, error: (e as Error).stack?.slice(0, 500) });
      }
    }
  }
  out({ kind: 'done', shard, seconds: Math.round((Date.now() - t0) / 1000) });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, `rc2p2c-${shard}.done`), 'ok');
  rmSync(root, { recursive: true, force: true });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
