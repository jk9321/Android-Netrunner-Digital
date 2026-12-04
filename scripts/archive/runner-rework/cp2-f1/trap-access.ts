/**
 * R-C1 CP2 F1 bar 3's count (brief runner-rework/briefs/rc1-cp2-f1-central-traps.md rev 1): each game played to its end
 * on the base tree (BASE, beta) and on the branch tree (this checkout's src), Normal v Normal, on the deals whose Corp deck
 * holds a card R-181 prices (Byte!, Behold!, Esca, Urtica Cipher, Angelique Garza Correa). Per game and tree: the central
 * runs (HQ, R&D) made, the accesses of those cards by where they were accessed (HQ, R&D, Archives, a remote root), the
 * damage and tags they did, and the winner and how. Sum: trap-access-sum.mjs (per game, base vs branch, paired by deal).
 *
 *   SHARD=0/64 npx vite-node scripts/archive/runner-rework/cp2-f1/trap-access.ts -- BASE=<sha> POOL=batch,nrdb GAMES=3
 *   ARGS="BASE=9133d8731dc34994c17ad3824524e794e8e95ae5 POOL=batch DEALS=2301 GAMES=1" npx vite-node scripts/archive/runner-rework/cp2-f1/trap-access.ts
 * GAMES: games per deal record; game k plays the record's seed + 7919 k, the same on both trees (not the batch's own
 * seeds: this count is its own sample, read base vs branch on the same games).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, cpSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../../../src/core';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { Tree, loadTree } from '../../../runner-rework/facts-trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const BASE = process.env.BASE ?? '9133d8731dc34994c17ad3824524e794e8e95ae5';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f1-trap-access', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const GAMES = Number(process.env.GAMES ?? 3);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS: Record<string, string> = { batch: 'scripts/runner-rework/facts-deals-45444888753.json', nrdb: 'scripts/runner-rework/facts-deals-45458221138.json' };
const TRAPS = ['Byte!', 'Behold!', 'Esca', 'Urtica Cipher', 'Angelique Garza Correa'];
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS] as any[];
type Deal = { seed: number; corpDeck: string; runnerDeck: string };

function makeTrees(): Record<'base' | 'branch', string> {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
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
  const base = join(root, 'base');
  const branch = join(root, 'branch');
  mkdirSync(base, { recursive: true });
  mkdirSync(branch, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${base}`);
  cpSync('src', join(branch, 'src'), { recursive: true });
  return { base, branch };
}

/** One game on tree `t`: the central runs and the priced cards' accesses by zone, read from the log as it grows. */
function play(t: Tree, d: Deal, seed: number) {
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  t.clear();
  const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(seed, c, r)), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
  const n = { runs: { hq: 0, rd: 0 }, access: {} as Record<string, number>, damage: 0, tags: 0 };
  let seen = 0;
  let steps = 0;
  const t0 = performance.now();
  for (; steps < MAX_STEPS && !g.state.winner; steps++) {
    const before: GameState = g.state;
    if (!g.step()) break;
    const s: GameState = g.state;
    const log = s.log;
    for (let i = seen; i < log.length; i++) {
      const m = log[i].message as string;
      const run = m.match(/^Runner initiated a run on (HQ|R&D)/);
      if (run) n.runs[run[1] === 'HQ' ? 'hq' : 'rd']++;
      const acc = m.match(/^Runner accessed (.+?)\.?$/);
      if (acc && TRAPS.some(x => acc[1].startsWith(x))) {
        const server = (s.activeRun ?? before.activeRun)?.server ?? '?';
        const zone = server === 'hq' || server === 'rd' || server === 'archives' ? server : 'remote';
        const k = `${TRAPS.find(x => acc[1].startsWith(x))}@${zone}`;
        n.access[k] = (n.access[k] ?? 0) + 1;
      }
      const dmg = m.match(/^Corp did (\d+) (?:net|meat) damage/);
      if (dmg) n.damage += Number(dmg[1]);
      const tag = m.match(/^The Runner took (\d+) tag/);
      if (tag) n.tags += Number(tag[1]);
    }
    seen = log.length;
  }
  return { ...n, winner: g.state.winner ?? null, reason: g.state.winReason ?? null, T: g.state.turnNumber, steps, s: Math.round(performance.now() - t0) / 1000 };
}

async function main() {
  const dirs = makeTrees();
  const T = { base: await loadTree('base', dirs.base), branch: await loadTree('branch', dirs.branch) };
  const deals: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    for (const d of JSON.parse(readFileSync(RECORDS[pool], 'utf8')) as Deal[]) {
      if (DEALS.length && !DEALS.includes(String(d.seed))) continue;
      const deck = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      if (!TRAPS.some(x => JSON.stringify(deck?.cards ?? {}).includes(`"${x}"`))) continue;
      deals.push({ pool, d });
    }
  }
  const jobs = deals.flatMap(x => Array.from({ length: GAMES }, (_, k) => ({ ...x, game: k })));
  for (const [j, job] of jobs.entries()) {
    if (j % shards !== shard) continue;
    const seed = job.d.seed + 7919 * job.game;
    try {
      out({ kind: 'game', pool: job.pool, deal: job.d.seed, game: job.game, corp: job.d.corpDeck, runner: job.d.runnerDeck, base: play(T.base, job.d, seed), branch: play(T.branch, job.d, seed) });
    } catch (e) {
      out({ kind: 'error', pool: job.pool, deal: job.d.seed, game: job.game, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', jobs: jobs.length });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
