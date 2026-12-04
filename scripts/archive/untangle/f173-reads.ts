/**
 * F173 + F171b named reads (brief netrunner-ai/untangle/briefs/f173-f171b-winning-steal.md, bar 3 "Named reads" and the
 * rev 1 additions), from whole games on two trees: `base` (BASE from git, the parent beta) and `branch` (this checkout's
 * src, or BRANCH=<full sha> from git: one commit's arm), each played by GameRunner, Normal v Normal, on the same deals (paired by deal, the deal the unit of every SE).
 * Measurement only; nothing in src.
 *
 * Per game and tree, read from the states before and after each step (rules 1.7.2a, 10.3.1c: the Runner wins the
 * moment it has 7 points; 7.3.2: Archives is accessed whole):
 *  - the game-ending steal (a Runner win on points): where from (remote, Archives, HQ, R&D, a central's root), the Corp's
 *    score then (0-1, 2, 3+), the Runner's score before it (5+ or less), and the run's accesses (single: one card from
 *    HQ/R&D or a root; multi: extra accesses or Archives);
 *  - a game-ending steal on a run where the server held unrezzed ice the Corp could pay for then ('declinedWin': the
 *    sure-win dominance read, the Corp let the winning steal through with the credits to stop it);
 *  - steals from Archives and from remotes (all, not only game-ending);
 *  - Corp turns begun under 3 credits (broke);
 *  - a stopper card's approach prompt answered "no" (Anoetic Void) and the game lost on that run, by the Corp's score.
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/f173-reads.ts -- BASE=<full sha> POOL=batch,nrdb GAMES=3
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/f173-reads.ts -- BASE=<full sha> BRANCH=<full sha> POOL=batch,nrdb GAMES=6
 *   ARGS="BASE=<sha> POOL=batch DEALS=1001" npx vite-node scripts/archive/untangle/f173-reads.ts
 * Summed by scripts/archive/untangle/f173-reads-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { dealsOf, readArgs, type Deal } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
const BRANCH = process.env.BRANCH ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
if (BRANCH && !/^[0-9a-f]{40}$/.test(BRANCH)) throw new Error('BRANCH must be a full sha');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean);
const GAMES = Number(process.env.GAMES ?? 1);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f173-reads', String(shard));
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Name = 'base' | 'branch';
const NAMES: Name[] = ['base', 'branch'];

function makeTrees(): Record<Name, string> {
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (const sha of [BASE, BRANCH].filter(Boolean))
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
  const dirs = {} as Record<Name, string>;
  for (const name of NAMES) {
    const dir = join(root, name);
    mkdirSync(dir, { recursive: true });
    if (name === 'branch' && !BRANCH) cpSync('src', join(dir, 'src'), { recursive: true });
    else execSync(`git archive ${name === 'branch' ? BRANCH : BASE} src | tar -x -C ${dir}`);
    dirs[name] = dir;
  }
  return dirs;
}

const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
function dealStateOf(t: Tree, d: Deal): GameState {
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found (${d.corpDeck} v ${d.runnerDeck})`);
  return t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r));
}

const band = (score: number) => (score <= 1 ? '0-1' : score === 2 ? '2' : '3+');

function play(t: Tree, d: Deal) {
  t.clear();
  const core = t.core;
  const typeOf = (c: any) => core.cardDef(c).type_code as string;
  const g = new t.GameRunner(dealStateOf(t, d), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
  const r: Record<string, number> = {};
  const inc = (k: string, by = 1) => void (r[k] = (r[k] ?? 0) + by);
  let end: Record<string, unknown> | null = null;
  let lastCorpTurn = -1;
  // The current run: a stopper prompt answered "no" on it (the Corp's score then)
  let runNo: number | null = null;
  for (let n = 0; n < 6000; n++) {
    const s: GameState = g.state;
    if (s.activePlayer === 'corp' && s.turnNumber !== lastCorpTurn && !s.activeRun) {
      lastCorpTurn = s.turnNumber;
      if (s.corp.credits < 3) inc('brokeTurns');
    }
    if (!s.activeRun) runNo = null;
    const p: any = core.activePrompt(s);
    const where = new Map<string, { server: string; remote: boolean }>();
    for (const v of Object.values(s.corp.servers)) for (const c of v.root) where.set(c.instanceId, { server: v.id, remote: v.isRemote });
    const archives = new Set([...s.corp.archives.faceDown, ...s.corp.archives.faceUp].map(c => c.instanceId));
    const hq = new Set(s.corp.hq.map(c => c.instanceId));
    const rd = new Set(s.corp.rd.map(c => c.instanceId));
    const stolen0 = new Set(s.runner.scoreArea.map(c => c.instanceId));
    const run = s.activeRun;
    if (!g.step()) break;
    const a: any = g.last ?? null;
    const s2: GameState = g.state;
    // A stopper card's approach prompt (Anoetic Void, 6.9.4g) answered no
    if (p && p.side === 'corp' && 'source' in p && p.source.step === 'approach' && a?.type === 'RESOLVE_PROMPT' && a.choice?.optionId === 'no' && t.cards[p.source.cardCode]?.stopper) {
      inc('avNo');
      runNo = s.corp.score;
    }
    for (const c of s2.runner.scoreArea) {
      if (stolen0.has(c.instanceId) || typeOf(c) !== 'agenda') continue;
      const b = where.get(c.instanceId);
      const from = b?.remote ? 'remote' : b ? 'root' : archives.has(c.instanceId) ? 'archives' : hq.has(c.instanceId) ? 'hq' : rd.has(c.instanceId) ? 'rd' : 'other';
      inc(`steal_${from}`);
    }
    if (s2.winner === 'runner' && s2.runner.score >= 7 && s.runner.score < 7) {
      const stolen = s2.runner.scoreArea.filter(c => !stolen0.has(c.instanceId) && typeOf(c) === 'agenda');
      const first = stolen[0];
      const b = first ? where.get(first.instanceId) : undefined;
      const from = !first ? 'other' : b?.remote ? 'remote' : b ? 'root' : archives.has(first.instanceId) ? 'archives' : hq.has(first.instanceId) ? 'hq' : rd.has(first.instanceId) ? 'rd' : 'other';
      const server = run ? s.corp.servers[run.server] : undefined;
      const unrezzed = (server?.ice ?? []).filter(i => !i.isRezzed).map(i => core.cardDef(i).cost ?? 0);
      end = {
        from,
        corp: band(s.corp.score),
        runner5: s.runner.score >= 5,
        acc: from === 'archives' || (run?.extraAccesses ?? 0) > 0 || stolen.length > 1 ? 'multi' : 'single',
        declinedWin: unrezzed.length > 0 && Math.min(...unrezzed) <= s.corp.credits,
        afterNo: runNo === null ? null : band(runNo),
      };
    }
  }
  const st = g.state as GameState;
  return { winner: st.winner ?? null, why: st.winReason ?? null, T: st.turnNumber, cs: st.corp.score, rs: st.runner.score, end, reads: r };
}

async function main() {
  const dirs = makeTrees();
  const X = {} as Record<Name, Tree>;
  for (const n of NAMES) X[n] = await loadTree(n, dirs[n]);
  const base = dealsOf(POOLS, []);
  const deals = base.flatMap(x => Array.from({ length: GAMES }, (_, k) => ({ pool: x.pool, d: { ...x.d, seed: x.d.seed + k } }))).filter(x => !ONLY.length || ONLY.includes(String(x.d.seed)));
  out({ kind: 'start', shard, shards, base: BASE, branch: BRANCH || 'src', deals: deals.filter((_, k) => k % shards === shard).length });
  for (const [k, { pool, d }] of deals.entries()) {
    if (k % shards !== shard) continue;
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    const t0 = performance.now();
    const res = {} as Record<Name, unknown>;
    for (const n of (k % 2 ? NAMES : [...NAMES].reverse()) as Name[]) {
      try {
        res[n] = play(X[n], d);
      } catch (e) {
        res[n] = { err: String((e as Error)?.stack ?? e).slice(0, 300) };
      }
    }
    out({ kind: 'deal', pool, seed: d.seed, decks: `${d.corpDeck} v ${d.runnerDeck}`, ...res, ms: Math.round(performance.now() - t0) });
  }
  out({ kind: 'end', shard, minutes: Math.round((Date.now() - started) / 6000) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
