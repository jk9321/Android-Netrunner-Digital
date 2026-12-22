/**
 * F254 fire count (issue #105; brief netrunner-ai/fixes/f254-unique-rez/brief.md). Measurement only; nothing in src.
 *
 * Each tree (BASE, TIP: full SHAs) plays the starter + sample pool's every pairing GAMES times in self-play (GameRunner, so the
 * Corp's rez windows are asked), seeds as head-to-head's (1000 + pairing * 10 + game + 1 is not needed: one seed per
 * deal, the same for both trees). Per game: the Corp's picks (chooseAction, chooseRez) that rez a second copy of an
 * active unique card (rule 10.1.1: a rezzed installed Corp card of the same title, the engine's sameNameUniques for the
 * Corp's installed cards), and its installs of such a copy.
 *
 *   ARGS="BASE=<full sha> TIP=<full sha> GAMES=1" SHARD=0/256 npx vite-node scripts/f254/fires.ts
 * Summed by scripts/f254/fires-sum.mjs <files or dirs>.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import { readArgs } from '../untangle/trees';

readArgs();
const env = process.env;
const BASE = env.BASE ?? '';
const TIP = env.TIP ?? '';
for (const [k, v] of [['BASE', BASE], ['TIP', TIP]]) if (!/^[0-9a-f]{40}$/.test(v)) throw new Error(`${k}=<full sha> is required`);
const GAMES = Number(env.GAMES ?? 1);
const [shard, shards] = (env.SHARD ?? '0/1').split('/').map(Number);
const MAX_STEPS = Number(env.MAX_STEPS ?? 6000);
const root = resolve(env.TROOT ?? 'node_modules/.cache/f254-fires', String(shard));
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
  for (const p of ['src/ai/index.ts', 'src/ai/playout.ts', 'src/core/index.ts', 'src/data/decks.ts', 'scripts/nsg-sample-decks.ts', 'src/ai/handValues.ts', 'src/ai/effectValues.ts', 'src/ai/valueModel.ts', 'src/ai/iceValues.ts', 'src/ai/runner/runLine.ts']) mods.push(await m(p));
  const [ai, po, core, decks, sample, hv, ev, vm, iv, runLine] = mods;
  const clear = () => {
    hv.clearHandCaches();
    ev.clearDamageThreats();
    vm.clearBuildTargets?.();
    iv.clearDeckShares?.();
    vm.valueLoops?.clear();
    runLine.clearBreachAnswers?.();
  };
  return { name, ai, po, core, decks, sample, clear };
}
type Tree = Awaited<ReturnType<typeof load>>;

/** A rezzed installed Corp card of the same title as the unique card `id` (rule 10.1.1), read off the board. */
function copyActive(t: Tree, s: GameState, id: string): boolean {
  const installed = Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice]);
  const card = [...installed, ...s.corp.hq].find(c => c.instanceId === id);
  if (!card) return false;
  const def = t.core.cardDef(card);
  return !!def.uniqueness && installed.some(c => c.instanceId !== id && c.isRezzed && t.core.cardDef(c).title === def.title);
}

function play(t: Tree, seed: number, c: any, r: any) {
  t.clear();
  const count = { rez: 0, install: 0, titles: [] as string[] };
  const agent = t.ai.createAgent('corp', 'normal');
  for (const m of ['chooseAction', 'chooseRez'] as const) {
    const own = agent[m].bind(agent);
    agent[m] = (s: GameState, ...rest: unknown[]) => {
      const a = own(s, ...rest);
      if ((a?.type === 'REZ_CARD' || a?.type === 'INSTALL_CARD') && copyActive(t, s, a.cardInstanceId)) {
        if (a.type === 'REZ_CARD') count.rez++;
        else count.install++;
        const card = [...Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice]), ...s.corp.hq].find(x => x.instanceId === a.cardInstanceId)!;
        count.titles.push(`${a.type === 'REZ_CARD' ? 'rez' : 'install'} ${t.core.cardDef(card).title} T${s.turnNumber}`);
      }
      return a;
    };
  }
  const g = new t.po.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(seed, c, r)), { corp: agent, runner: t.ai.createAgent('runner', 'normal') });
  let step = 0;
  let error: string | null = null;
  try {
    while (step < MAX_STEPS && g.step()) step++;
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  const s = g.state as GameState;
  return { kind: 'deal', tree: t.name, seed, corp: c.id, runner: r.id, steps: step, T: s.turnNumber, winner: s.winner ?? null, error, ...count };
}

async function main() {
  const trees = [await load('base', BASE), await load('tip', TIP)];
  const decks: any[] = trees[0].sample.ALL_DECKS;
  const deals: { seed: number; c: any; r: any }[] = [];
  let pairing = 0;
  for (const c of decks.filter(d => d.side === 'corp'))
    for (const r of decks.filter(d => d.side === 'runner')) {
      for (let g = 0; g < GAMES; g++) deals.push({ seed: 1000 + pairing * 10 + g + 1, c, r });
      pairing++;
    }
  const mine = deals.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, tip: TIP, deals: mine.length });
  for (const d of mine) for (const t of trees) out(play(t, d.seed, d.c, d.r));
  out({ kind: 'done' });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
