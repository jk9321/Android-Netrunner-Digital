/**
 * F201/F202 review R1 (review-fbd36c9.md): bar 2's named reads the batch output does not hold, counted by replaying bar 2's
 * 60 deals (bar2-deals-*.json, from runs 47380102671 base and 47386915958 tip) in each tree, Normal v Normal, as
 * corp-losses plays them. Measurement only; nothing in src.
 *   base  BASE's src from git, tip  TIP's src (default this checkout's src); each patched with one counter: the Corp's
 *   decisions where win-now (plan.winNow, corp/core.ts Q1) returned a move.
 * Per deal and tree: Issuaq's power counters at the game's end (the identity's), win-now fires, Ontological Dependence /
 * Freedom of Information / Regulatory Capture stolen (in the Runner's score area at the end) and scored by the Corp, the
 * winner, and whether it matches the batch's recorded winner (a check the replay plays the batch's games).
 *   ARGS="BASE=<full sha> TIP=<full sha>" npx vite-node scripts/fixes/f201-f202/replay-count.ts
 *   SHARD=0/64 ... ; summed by scripts/fixes/f201-f202/replay-count-sum.mjs
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../../src/data/testDecks/identityDecks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { readArgs } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
const TIP = process.env.TIP ?? '';
const sha = (x: string) => /^[0-9a-f]{40}$/.test(x);
if (!sha(BASE)) throw new Error('BASE=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/f201-replay', String(shard));
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS];
const CHEAP: Record<string, string> = { '33096': 'od', '33112': 'foi', '33120': 'regcap' };
const ISSUAQ = '33104';
const recorded: Record<'base' | 'tip', Record<number, string | null>> = { base: {}, tip: {} };
for (const n of ['base', 'tip'] as const)
  for (const d of JSON.parse(readFileSync(`scripts/fixes/f201-f202/bar2-deals-${n}.json`, 'utf8'))) recorded[n][d.seed] = d.winner ?? null;
const deals: { seed: number; corpDeck: string; runnerDeck: string }[] = JSON.parse(readFileSync('scripts/fixes/f201-f202/bar2-deals-base.json', 'utf8'));

const WIN_FROM = '    const win = winNowAction(view);\n    if (win) return { action: win, note: true };';
const WIN_TO = '    const win = winNowAction(view);\n    if (win) ((globalThis as any).__f2r ??= { win: 0 }).win++;\n    if (win) return { action: win, note: true };';

// Retries: the job's four parallel pieces fetch into one repo and collide on git's shallow lock (run 47400724279)
function fetchSha(x: string) {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${x}^{commit}`, { stdio: 'ignore' });
      return;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${x}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
}

function trees(): Record<'base' | 'tip', string> {
  rmSync(root, { recursive: true, force: true });
  fetchSha(BASE);
  if (sha(TIP)) fetchSha(TIP);
  const dirs = { base: join(root, 'base'), tip: join(root, 'tip') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.base}`);
  if (sha(TIP)) execSync(`git archive ${TIP} src | tar -x -C ${dirs.tip}`);
  else cpSync('src', join(dirs.tip, 'src'), { recursive: true });
  for (const d of Object.values(dirs)) {
    const f = join(d, 'src/ai/corp/core.ts');
    const text = readFileSync(f, 'utf8');
    if (text.split(WIN_FROM).length !== 2) throw new Error(`patch: ${f} does not hold the win-now call once`);
    writeFileSync(f, text.replace(WIN_FROM, () => WIN_TO));
  }
  return dirs;
}

async function main() {
  const dirs = trees();
  const T: Record<string, Tree> = {};
  for (const n of ['base', 'tip'] as const) T[n] = await loadTree(n, dirs[n]);
  const mine = deals.filter((d, k) => k % shards === shard && (!DEALS.length || DEALS.includes(String(d.seed))));
  out({ kind: 'start', shard, shards, base: BASE, tip: TIP || 'checkout', deals: mine.length });
  for (const d of mine) {
    for (const n of ['base', 'tip'] as const) {
      try {
        const t = T[n];
        t.clear();
        const g0 = ((globalThis as any).__f2r ??= { win: 0 });
        const win0 = g0.win;
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
        const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
        if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
        const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
        const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
        let step = 0;
        for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
        const s = g.state;
        const stolen: Record<string, number> = {};
        const scored: Record<string, number> = {};
        for (const a of s.runner.scoreArea) if (CHEAP[a.cardCode]) stolen[CHEAP[a.cardCode]] = (stolen[CHEAP[a.cardCode]] ?? 0) + 1;
        for (const a of s.corp.scoreArea) if (CHEAP[a.cardCode]) scored[CHEAP[a.cardCode]] = (scored[CHEAP[a.cardCode]] ?? 0) + 1;
        out({
          kind: 'deal',
          tree: n,
          seed: d.seed,
          corpDeck: d.corpDeck,
          runnerDeck: d.runnerDeck,
          steps: step,
          T: s.turnNumber,
          winner: s.winner ?? null,
          recorded: recorded[n][d.seed] ?? null,
          issuaqCounters: s.corp.identity.cardCode === ISSUAQ ? (s.corp.identity.tokens?.power ?? 0) : null,
          winNowFires: g0.win - win0,
          stolen,
          scored,
          corpScore: s.corp.score,
        });
      } catch (e) {
        out({ kind: 'error', tree: n, seed: d.seed, error: String((e as Error)?.stack ?? e).slice(0, 600) });
      }
    }
  }
  out({ kind: 'end', shard });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
