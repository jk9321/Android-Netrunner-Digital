/**
 * Level-up step 1, milestone 1, first item (tracker L-37 with L-52; plan https://claude.ai/artifact/3YKUz7bT49kghcBc9T1xM4,
 * "Milestone 0 results" and the M1 table): the gate for a play-identical speed change. The same deals are played on two
 * trees in one process, in alternating order so warm-up favours neither (RULE-SCRIPT-RULES: time is read against a
 * control arm in the same run):
 *  - `base`: src of the commit BASE (git archive; fetched if missing), the control arm.
 *  - `new`: this checkout's src.
 * Per deal and arm: every applied action (GameRunner.last) in order, the final board's hash, steps, turns, winner,
 * score, and each side's decision ms (every top-level chooseAction, chooseRez and chooseOffTurn). The `new` arm also
 * reports its kept legality boards (gameEngine.ts keptCounts: kept, taken, dropped). A `same` line per deal says
 * whether the two games are the same game (every action and the final board) and, if not, the first step that differs.
 *
 *   ARGS="BASE=<sha> POOL=batch GAMES=1" SHARD=0/64 npx vite-node scripts/levelup-m1/lockstep.ts
 *   POOL: batch (the starter + sample pool, as corp-losses plays them), std (STANDARD_POOL_DECKS), nrdb (NRDB + identity decks);
 *   comma-separated for several. GAMES per pairing (default 1), SEED_BASE (default 1000, corp-losses' seeds),
 *   MAX_STEPS (default 6000), MAX_MS (a shard's wall budget), DEALS=seed,seed (only those), DECK=<deck id substring>,
 *   AUDIT=1 (the new arm checks every taken board against a fresh build; costs time, so off for a timing run).
 * Summed by scripts/levelup-m1/lockstep-sum.mjs <out dir or files>.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import type { DeckList } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/levelup-m1', String(shard));
const BASE = process.env.BASE ?? '';
const POOLS = (process.env.POOL ?? 'batch').split(',');
const GAMES = Number(process.env.GAMES ?? 1);
const SEED_BASE = Number(process.env.SEED_BASE ?? 1000);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MS = Number(process.env.MAX_MS ?? Infinity);
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const DECK = process.env.DECK ?? '';
const AUDIT = process.env.AUDIT === '1';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const r1 = (x: number) => Math.round(x * 10) / 10;

// ------------------------------------------------------------------------------------------------ the trees
function makeTrees(): { base: string; next: string } {
  if (!/^[0-9a-f]{7,40}$/.test(BASE)) throw new Error('BASE=<commit sha> is required');
  const base = join(root, 'base');
  const next = join(root, 'new');
  for (const d of [base, next]) {
    rmSync(d, { recursive: true, force: true });
    mkdirSync(d, { recursive: true });
  }
  try {
    execSync(`git cat-file -e ${BASE}^{commit}`, { stdio: 'ignore' });
  } catch {
    // Pieces on one runner start together and share the checkout: a fetch that finds git's shallow.lock taken retries
    for (let tries = 1; ; tries++) {
      try {
        execSync(`git fetch --quiet --depth 1 origin ${BASE}`, { stdio: 'inherit' });
        break;
      } catch (e) {
        if (tries >= 8) throw e;
        execSync(`sleep ${2 + Math.floor(Math.random() * 6)}`);
      }
    }
  }
  execSync(`git archive ${BASE} src | tar -x -C ${base}`);
  cpSync('src', join(next, 'src'), { recursive: true });
  return { base, next };
}

/** One tree's modules (as scripts/levelup-m0/profile.ts loads them, with the same caches cleared between deals). */
async function load(dir: string) {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const names = ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts', 'core/engine/gameEngine.ts'];
  const mods: any[] = [];
  // One at a time: vite-node never settles concurrent imports of one circular graph
  for (const p of names) mods.push(await m(p));
  const [ai, po, core, decks, hv, ev, vm, iv, runLine, engine] = mods;
  return {
    ai, po, core, decks, kept: engine.keptCounts as { on: boolean; audit: boolean; kept: number; taken: number; dropped: number } | undefined,
    clear: () => {
      hv.clearHandCaches();
      ev.clearDamageThreats();
      vm.clearBuildTargets?.();
      iv.clearDeckShares?.();
      vm.valueLoops?.clear();
      runLine.clearBreachAnswers?.();
    },
  };
}
type Loaded = Awaited<ReturnType<typeof load>>;

// ------------------------------------------------------------------------------------------------ the deals
type Deal = { pool: string; seed: number; c: DeckList; r: DeckList };
function deals(): Deal[] {
  const pools: Record<string, DeckList[]> = { batch: ALL_DECKS, std: STANDARD_POOL_DECKS, nrdb: [...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS] };
  const list: Deal[] = [];
  for (const pool of POOLS) {
    const decks = pools[pool];
    if (!decks) throw new Error(`unknown pool ${pool}`);
    let pairing = 0;
    for (const c of decks.filter(d => d.side === 'corp'))
      for (const r of decks.filter(d => d.side === 'runner')) {
        pairing++;
        for (let g = 0; g < GAMES; g++) {
          // corp-losses' seeds (a pairing's deals 10 apart), so a batch's game of the same deal is the same game
          const seed = SEED_BASE + (pairing - 1) * Math.max(10, GAMES) + g + 1;
          if (ONLY.length && !ONLY.includes(seed)) continue;
          if (DECK && !c.id.includes(DECK) && !r.id.includes(DECK)) continue;
          list.push({ pool, seed, c, r });
        }
      }
  }
  return list;
}

// ------------------------------------------------------------------------------------------------ one game
function playDeal(t: Loaded, d: Deal) {
  t.clear();
  const ms = { corp: 0, runner: 0 };
  const n = { corp: 0, runner: 0 };
  let nested = 0;
  const wrap = (agent: any, side: 'corp' | 'runner') => {
    for (const m of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
      const f = agent[m];
      if (typeof f !== 'function') continue;
      agent[m] = (s: GameState, ...rest: unknown[]) => {
        if (nested) return f.call(agent, s, ...rest);
        nested++;
        const t0 = now();
        try {
          return f.call(agent, s, ...rest);
        } finally {
          ms[side] += now() - t0;
          n[side]++;
          nested--;
        }
      };
    }
    return agent;
  };
  if (t.kept) Object.assign(t.kept, { on: true, audit: AUDIT, kept: 0, taken: 0, dropped: 0 });
  const agents = { corp: wrap(t.ai.createAgent('corp', 'normal'), 'corp'), runner: wrap(t.ai.createAgent('runner', 'normal'), 'runner') };
  const g = new t.po.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, d.c, d.r)), agents);
  const actions: string[] = [];
  let error: string | null = null;
  const t0 = now();
  try {
    while (actions.length < MAX_STEPS && g.step()) actions.push(JSON.stringify(g.last));
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  const wall = now() - t0;
  const hash = createHash('sha1').update(JSON.stringify(g.state)).digest('hex').slice(0, 16);
  const kept = t.kept ? { kept: t.kept.kept, taken: t.kept.taken, dropped: t.kept.dropped } : null;
  if (t.kept) t.kept.on = false;
  const rec = { pool: d.pool, seed: d.seed, corp: d.c.id, runner: d.r.id, steps: actions.length, T: g.state.turnNumber, winner: g.state.winner ?? null, score: [g.state.corp.score, g.state.runner.score], error, wall: r1(wall), ms: { corp: r1(ms.corp), runner: r1(ms.runner) }, n, hash, kept };
  return { rec, actions };
}

// ------------------------------------------------------------------------------------------------ main
async function main() {
  const trees = makeTrees();
  const arms: Record<string, Loaded> = { base: await load(trees.base), new: await load(trees.next) };
  out({ kind: 'start', shard, shards, base: BASE, pools: POOLS, games: GAMES, audit: AUDIT });
  let i = 0;
  for (const [k, d] of deals().entries()) {
    if (k % shards !== shard) continue;
    if (Date.now() - started > MAX_MS) break;
    const order = i++ % 2 === 0 ? ['base', 'new'] : ['new', 'base'];
    const played: Record<string, ReturnType<typeof playDeal>> = {};
    for (const arm of order) {
      try {
        played[arm] = playDeal(arms[arm], d);
        out({ kind: 'deal', arm, first: arm === order[0], ...played[arm].rec });
      } catch (e) {
        out({ kind: 'error', arm, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
      }
    }
    const a = played.base;
    const b = played.new;
    if (!a || !b) continue;
    let first = -1;
    for (let s = 0; s < Math.max(a.actions.length, b.actions.length); s++)
      if (a.actions[s] !== b.actions[s]) {
        first = s;
        break;
      }
    const same = first < 0 && a.rec.hash === b.rec.hash && a.rec.error === b.rec.error;
    out({ kind: 'same', pool: d.pool, seed: d.seed, same, firstDiff: first, ...(first >= 0 && { baseAction: a.actions[first] ?? null, newAction: b.actions[first] ?? null }) });
  }
  out({ kind: 'done', shard, ms: Date.now() - started });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, 'done'), 'ok');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
