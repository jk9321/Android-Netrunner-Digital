/**
 * F257 fire count and deck-outs (brief netrunner-ai/fixes/f257-no-self-deck/brief.md). Measurement only; nothing in src.
 * A copy of scripts/f254/fires.ts.
 *
 * Each tree (BASE, TIP: full SHAs) plays a pool's every pairing GAMES times in self-play (GameRunner), one seed per deal,
 * the same for both trees: POOL=shipped (scripts/nsg-sample-decks.ts ALL_DECKS, the keep batch's) or standard
 * (src/data/testDecks/standardPool.ts). Per game: the winner and whether the Corp decked (winReason, rule 1.7.2c), and on
 * a tree with the guard its diagnostics counters (selfDeck: actions taken off the legal list, answers replaced; real*
 * outside look-ahead).
 *
 *   ARGS="BASE=<full sha> TIP=<full sha> GAMES=1 POOL=standard" SHARD=0/256 npx vite-node scripts/fixes/f257/fires.ts
 * Summed by scripts/fixes/f257/fires-sum.mjs <dir>.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { readArgs } from '../../untangle/trees';

readArgs();
const env = process.env;
const BASE = env.BASE ?? '';
const TIP = env.TIP ?? '';
for (const [k, v] of [['BASE', BASE], ['TIP', TIP]]) if (!/^[0-9a-f]{40}$/.test(v)) throw new Error(`${k}=<full sha> is required`);
const GAMES = Number(env.GAMES ?? 1);
const POOL = env.POOL ?? 'shipped';
const [shard, shards] = (env.SHARD ?? '0/1').split('/').map(Number);
const MAX_STEPS = Number(env.MAX_STEPS ?? 6000);
const root = resolve(env.TROOT ?? 'node_modules/.cache/f257-fires', String(shard));
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));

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

async function load(name: string, sha: string) {
  fetchSha(sha);
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  execSync(`git archive ${sha} src scripts/nsg-sample-decks.ts | tar -x -C ${dir}`);
  const m = (p: string) => import(/* @vite-ignore */ join(dir, p));
  const mods: any[] = [];
  for (const p of ['src/ai/index.ts', 'src/ai/playout.ts', 'src/core/index.ts', 'src/data/decks.ts', 'scripts/nsg-sample-decks.ts', 'src/ai/handValues.ts', 'src/ai/effectValues.ts', 'src/ai/valueModel.ts', 'src/ai/iceValues.ts', 'src/ai/runner/runLine.ts', 'src/data/testDecks/standardPool.ts', 'src/ai/diagnostics.ts']) mods.push(await m(p));
  const [ai, po, core, decks, sample, hv, ev, vm, iv, runLine, std, diag] = mods;
  const clear = () => {
    hv.clearHandCaches();
    ev.clearDamageThreats();
    vm.clearBuildTargets?.();
    iv.clearDeckShares?.();
    vm.valueLoops?.clear();
    runLine.clearBreachAnswers?.();
  };
  const sink = diag.installDiagnostics();
  return { name, ai, po, core, decks, sample, std, sink, clear };
}
type Tree = Awaited<ReturnType<typeof load>>;

function play(t: Tree, seed: number, c: any, r: any) {
  t.clear();
  const before = { ...(t.sink.selfDeck ?? {}) };
  const g = new t.po.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(seed, c, r)), { corp: t.ai.createAgent('corp', 'normal'), runner: t.ai.createAgent('runner', 'normal') });
  let step = 0;
  let error: string | null = null;
  try {
    while (step < MAX_STEPS && g.step()) step++;
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  const s = g.state as GameState;
  const after = t.sink.selfDeck;
  const fires = after ? Object.fromEntries(Object.entries(after).map(([k, v]) => [k, (v as number) - ((before as Record<string, number>)[k] ?? 0)])) : null;
  return { kind: 'deal', tree: t.name, seed, corp: c.id ?? c.name, runner: r.id ?? r.name, steps: step, T: s.turnNumber, winner: s.winner ?? null, decked: /decked/i.test(s.winReason ?? ''), rd: s.corp.rd.length, error, fires };
}

async function main() {
  // Each tree installs its own sink at load; the trees are separate module graphs, so each counts only its own Corp
  const trees = [await load('base', BASE), await load('tip', TIP)];
  const decks: any[] = POOL === 'standard' ? trees[0].std.STANDARD_POOL_DECKS : trees[0].sample.ALL_DECKS;
  const deals: { seed: number; c: any; r: any }[] = [];
  let pairing = 0;
  for (const c of decks.filter(d => d.side === 'corp'))
    for (const r of decks.filter(d => d.side === 'runner')) {
      for (let g = 0; g < GAMES; g++) deals.push({ seed: 1000 + pairing * 10 + g + 1, c, r });
      pairing++;
    }
  const mine = deals.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, tip: TIP, pool: POOL, deals: mine.length });
  for (const d of mine) for (const t of trees) out(play(t, d.seed, d.c, d.r));
  out({ kind: 'done' });
}

main().catch(e => {
  out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
  process.exitCode = 1;
});
