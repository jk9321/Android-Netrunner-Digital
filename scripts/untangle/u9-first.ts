/**
 * Untangle U9 arm A strength probe, the flat-result read (relay 2026-12-02 09:54Z): in the deals whose winner changed
 * between the base g3 pair (beta f34b8de: 46842692914, NRDB 46842696275) and arm A (8f7ea4d: 46855883268, 46855888173),
 * which side's moved pick came first. Scripts only; measurement only.
 * Two trees from git (BASE, ARM), each playing the deal whole by GameRunner as corp-losses does; every agent answer
 * (both sides' chooseAction, the Corp's chooseRez) is recorded, and the first answer that differs names its side, kind
 * and turn. Each tree's winner is checked against the batch's (the replay is the batch's game).
 * Deals: scripts/untangle/u9-probe-changed.json (seed, decks, the batches' winners).
 *   SHARD=0/256 npx vite-node scripts/untangle/u9-first.ts
 * Summed by scripts/untangle/u9-first-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree } from '../runner-rework/facts-trees';
import { key, readArgs } from './trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u9-first', String(shard));
const BASE = process.env.BASE ?? 'f34b8ded2f140b7585434b3865ff038556b49d37';
const ARM = process.env.ARM ?? '8f7ea4de9f9e46eb8785d4370b73bce567de7143';
const MAX_STEPS = 6000;
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

function tree(name: string, sha: string): string {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${sha}^{commit}`, { stdio: 'ignore' });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${sha}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execSync(`git archive ${sha} src | tar -x -C ${dir}`);
  return dir;
}

async function main() {
  const deals: any[] = JSON.parse(readFileSync('scripts/untangle/u9-probe-changed.json', 'utf8'));
  const mine = deals.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, deals: mine.length });
  if (!mine.length) return;
  const trees = { base: await loadTree('base', tree('base', BASE)), arm: await loadTree('arm', tree('arm', ARM)) };
  for (const d of mine) {
    try {
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error('deck not found');
      const play = (t: any) => {
        t.clear();
        const agents: any = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
        const recs: { side: string; what: string; a: string; T: number; main: boolean }[] = [];
        for (const [side, m] of [['corp', 'chooseAction'], ['corp', 'chooseRez'], ['runner', 'chooseAction']] as const) {
          const f = agents[side][m]?.bind(agents[side]);
          if (!f) continue;
          agents[side][m] = (...a: any[]) => {
            const s = a[0];
            const res = f(...a);
            recs.push({ side, what: m, a: key(res), T: s.turnNumber, main: m === 'chooseAction' && !s.activeRun && !s.pendingPrompts.length });
            return res;
          };
        }
        const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
        let i = 0;
        for (; i < MAX_STEPS && !g.state.winner; i++) if (!g.step()) break;
        return { recs, winner: g.state.winner ?? null, T: g.state.turnNumber };
      };
      const b = play(trees.base);
      const a = play(trees.arm);
      let first: any = null;
      for (let i = 0; i < Math.min(b.recs.length, a.recs.length); i++)
        if (b.recs[i].a !== a.recs[i].a || b.recs[i].side !== a.recs[i].side) {
          first = { i, side: b.recs[i].side, what: b.recs[i].what, main: b.recs[i].main, T: b.recs[i].T, base: b.recs[i].a.slice(0, 120), arm: a.recs[i].a.slice(0, 120) };
          break;
        }
      out({ kind: 'deal', pool: d.pool, seed: d.seed, batchBase: d.base, batchArm: d.arm, base: b.winner, arm: a.winner, first });
    } catch (e) {
      out({ kind: 'error', seed: d.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard });
}
main().then(
  () => process.exit(0),
  e => {
    console.error(e);
    process.exit(1);
  },
);
