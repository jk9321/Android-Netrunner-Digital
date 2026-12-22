/**
 * Switch cleanup gate (brief netrunner-ai/cleanup-1215/brief.md, "Invariants and evidence"): the branch at its defaults
 * against BASE with the folded set applied by settings, play identical on both sides. scripts/levelup-m1/lockstep.ts's
 * game-by-game compare (every applied action in order, the final board's hash) with two additions:
 *   BASE_PLAN_OFF / NEW_PLAN_OFF  each tree's own PLAN_OFF (synergy.ts applyPlanOff on that tree's modules), comma-
 *                                 separated; e.g. BASE_PLAN_OFF=tollStops,corp:rezPlacement.assetRisk,...
 *   work                          each tree's work meter counters over the deal (evaluate.ts evalCalls, walk/traversal.ts
 *                                 walkWork), compared beside the actions: a play-identical tree spends the same work
 * Per deal and arm: every applied action (GameRunner.last) in order, the final board's hash, steps, turns, winner,
 * score, each side's decision ms and the work counters. A `same` line per deal says whether the two games are the same
 * game (every action, the final board and the work) and, if not, the first step that differs.
 *
 *   ARGS="BASE=<sha> BASE_PLAN_OFF=tollStops,corp:rezPlacement.assetRisk POOL=batch,std GAMES=1" SHARD=0/256 bun scripts/cleanup-1215/lockstep.ts
 *   POOL: batch (the starter + sample pool, as corp-losses plays them), std (STANDARD_POOL_DECKS), nrdb (NRDB + identity decks);
 *   comma-separated for several. GAMES per pairing (default 1), SEED_BASE (default 1000, corp-losses' seeds),
 *   MAX_STEPS (default 6000), MAX_MS (a shard's wall budget), DEALS=seed,seed (only those), DECK=<deck id substring>.
 *   FOLLOW=corp  the new tree's Corp decides as usual, then plays the base tree's answer to the same call, so every Runner
 *                 decision of the whole game is compared on the same boards (`changed`: how many Corp answers differed).
 * Summed by scripts/cleanup-1215/lockstep-sum.mjs <out dir or files>.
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
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/cleanup-1215', String(shard));
const BASE = process.env.BASE ?? '';
const POOLS = (process.env.POOL ?? 'batch').split(',');
const GAMES = Number(process.env.GAMES ?? 1);
const SEED_BASE = Number(process.env.SEED_BASE ?? 1000);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MS = Number(process.env.MAX_MS ?? Infinity);
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const DECK = process.env.DECK ?? '';
const AUDIT = process.env.AUDIT === '1';
const FOLLOW = process.env.FOLLOW ?? '';
const PLAN_OFF: Record<string, string> = { base: process.env.BASE_PLAN_OFF ?? '', new: process.env.NEW_PLAN_OFF ?? '' };
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const r1 = (x: number) => Math.round(x * 10) / 10;

// ------------------------------------------------------------------------------------------------ the trees
function makeTrees(): { base: string; next: string } {
  if (!/^[0-9a-f]{7,40}$/.test(BASE)) throw new Error('BASE=<commit sha> is required');
  // git fetch origin <sha> needs the full SHA: a short one fails on every runner, so stop here unless it is already local
  if (BASE.length < 40) {
    try {
      execSync(`git cat-file -e ${BASE}^{commit}`, { stdio: 'ignore' });
    } catch {
      throw new Error(`BASE=${BASE} is a short SHA not in this checkout: give all 40 characters (git rev-parse ${BASE})`);
    }
  }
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
  // NEW_SHA=<commit>: the new arm from a commit too (a tree against itself measures the meters' own noise)
  if (process.env.NEW_SHA) execSync(`git archive ${process.env.NEW_SHA} src | tar -x -C ${next}`);
  else cpSync('src', join(next, 'src'), { recursive: true });
  return { base, next };
}

/** One tree's modules (as scripts/levelup-m0/profile.ts loads them, with the same caches cleared between deals). */
async function load(dir: string, planOff: string) {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const names = ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts', 'core/engine/gameEngine.ts', 'ai/synergy.ts', 'ai/evaluate.ts', 'ai/walk/traversal.ts'];
  const mods: any[] = [];
  // One at a time: vite-node never settles concurrent imports of one circular graph
  for (const p of names) mods.push(await m(p));
  const [ai, po, core, decks, hv, ev, vm, iv, runLine, engine, synergy, evaluate, traversal] = mods;
  // The damage clock's own file (damageClock.ts); a tree from before it has the clear in effectValues.ts
  const dc = existsSync(join(dir, 'src/ai/damageClock.ts')) ? await m('ai/damageClock.ts') : ev;
  if (planOff) synergy.applyPlanOff(planOff);
  const work = () => ({ e: evaluate.evalCalls.n as number, q: traversal.walkWork.q as number, w: traversal.walkWork.w as number });
  return {
    ai, po, core, decks, work, kept: engine.keptCounts as { on: boolean; audit: boolean; kept: number; taken: number; dropped: number } | undefined,
    clear: () => {
      hv.clearHandCaches();
      dc.clearDamageThreats();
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
function playDeal(t: Loaded, d: Deal, script?: unknown[]) {
  const answers: unknown[] = [];
  let changed = 0;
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
          const own = f.call(agent, s, ...rest);
          if (side !== FOLLOW) return own;
          const k = answers.length;
          const played = script && k < script.length ? script[k] : own;
          if (JSON.stringify(played) !== JSON.stringify(own)) changed++;
          answers.push(played);
          return played;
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
  const steps: string[] = [];
  let error: string | null = null;
  const w0 = t.work();
  const t0 = now();
  try {
    while (actions.length < MAX_STEPS && g.step()) {
      actions.push(JSON.stringify(g.last));
      const wn = t.work();
      steps.push(`${wn.e - w0.e}/${wn.q - w0.q}/${wn.w - w0.w}`);
    }
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  const wall = now() - t0;
  const w1 = t.work();
  const work = { e: w1.e - w0.e, q: w1.q - w0.q, w: w1.w - w0.w };
  const hash = createHash('sha1').update(JSON.stringify(g.state)).digest('hex').slice(0, 16);
  const kept = t.kept ? { kept: t.kept.kept, taken: t.kept.taken, dropped: t.kept.dropped } : null;
  if (t.kept) t.kept.on = false;
  const rec = { pool: d.pool, seed: d.seed, corp: d.c.id, runner: d.r.id, steps: actions.length, T: g.state.turnNumber, winner: g.state.winner ?? null, score: [g.state.corp.score, g.state.runner.score], error, wall: r1(wall), ms: { corp: r1(ms.corp), runner: r1(ms.runner) }, n, hash, kept, work, ...(FOLLOW && { changed }) };
  return { rec, actions, steps, answers };
}

// ------------------------------------------------------------------------------------------------ main
async function main() {
  const trees = makeTrees();
  const arms: Record<string, Loaded> = { base: await load(trees.base, PLAN_OFF.base), new: await load(trees.next, PLAN_OFF.new) };
  out({ kind: 'start', shard, shards, base: BASE, pools: POOLS, games: GAMES, audit: AUDIT, planOff: PLAN_OFF });
  let i = 0;
  for (const [k, d] of deals().entries()) {
    if (k % shards !== shard) continue;
    if (Date.now() - started > MAX_MS) break;
    const order = i++ % 2 === 0 || FOLLOW ? ['base', 'new'] : ['new', 'base'];
    const played: Record<string, ReturnType<typeof playDeal>> = {};
    for (const arm of order) {
      try {
        played[arm] = playDeal(arms[arm], d, arm === 'new' ? played.base?.answers : undefined);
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
    const sameWork = JSON.stringify(a.rec.work) === JSON.stringify(b.rec.work);
    // The first step whose running work differs (a work-only diff's decision)
    const workStep = sameWork ? -1 : a.steps.findIndex((w, s) => w !== b.steps[s]);
    const same = first < 0 && a.rec.hash === b.rec.hash && a.rec.error === b.rec.error && sameWork;
    out({ kind: 'same', pool: d.pool, seed: d.seed, same, sameWork, firstDiff: first, work: { base: a.rec.work, new: b.rec.work }, ...(workStep >= 0 && { workStep, workAction: a.actions[workStep], workBase: a.steps[workStep], workNew: b.steps[workStep], workPrev: a.steps[workStep - 1] ?? null }), ...(first >= 0 && { baseAction: a.actions[first] ?? null, newAction: b.actions[first] ?? null }) });
  }
  out({ kind: 'done', shard, ms: Date.now() - started });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, 'done'), 'ok');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
