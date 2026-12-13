/**
 * F252 fire count (issue #103; brief netrunner-ai/fixes/f252-redirect-stake/brief.md). Measurement only; nothing in src.
 *
 * Trees: base (BASE, plays both sides of every deal) and tip (TIP). At every Corp decision (chooseAction, chooseRez) of the
 * base game the tip's Corp is asked the same board with a fresh agent holding the playing agent's fields from before the
 * ask (scripts/r272b/lockstep.ts's shape; the order of the asks alternates). Deals: the keep pair's (head-to-head with
 * decks corp=std-,runner=<RUNNER>: every Standard-pool Corp against that Runner, GAMES games, seeds 1000 + ci * 10 + g + 1).
 * Per deal: Corp asks and moved picks (all, and on boards with a breach-route card installed: Eru 34007, Beatriz 34028),
 * the Archives-ice installs each tree picks on those boards, each tree's Corp ms, and the first KEEP moved picks.
 *
 *   ARGS="BASE=<full sha> TIP=<full sha> RUNNER=std-girl-wants-her-third GAMES=3" SHARD=0/64 npx vite-node scripts/f252/fires.ts
 * Summed by scripts/f252/fires-sum.mjs <files>.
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
const RUNNER = env.RUNNER ?? 'std-girl-wants-her-third';
const GAMES = Number(env.GAMES ?? 3);
const [shard, shards] = (env.SHARD ?? '0/1').split('/').map(Number);
const MAX_STEPS = Number(env.MAX_STEPS ?? 6000);
const KEEP = Number(env.KEEP ?? 20);
const ROUTE_CARDS = ['34007', '34028'];
const root = resolve(env.TROOT ?? 'node_modules/.cache/f252-fires', String(shard));
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const r1 = (x: number) => Math.round(x * 10) / 10;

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
  execSync(`git archive ${sha} src | tar -x -C ${dir}`);
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const mods: any[] = [];
  for (const p of ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'data/testDecks/standardPool.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts']) mods.push(await m(p));
  const [ai, po, core, decks, pool, hv, ev, vm, iv, runLine] = mods;
  const clear = () => {
    hv.clearHandCaches();
    ev.clearDamageThreats();
    vm.clearBuildTargets?.();
    iv.clearDeckShares?.();
    vm.valueLoops?.clear();
    runLine.clearBreachAnswers?.();
  };
  return { name, ai, po, core, decks, pool, clear, ms: 0 };
}
type Tree = Awaited<ReturnType<typeof load>>;

type Fields = { k: string; inst: boolean; v: unknown }[];
function snapshot(from: any): Fields {
  const f: Fields = [];
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (typeof v === 'function') continue;
    if (v === null || typeof v !== 'object') f.push({ k, inst: false, v });
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) f.push({ k, inst: false, v: structuredClone(v) });
    else f.push({ k, inst: true, v: structuredClone({ ...v }) });
  }
  return f;
}
function copyFields(f: Fields, to: any) {
  for (const { k, inst, v } of f) {
    if (!inst) to[k] = v !== null && typeof v === 'object' ? structuredClone(v) : v;
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone(v));
  }
  return to;
}

const routeCard = (s: GameState) => s.runner.rig.resources.some(c => ROUTE_CARDS.includes(c.cardCode));

function play(base: Tree, tip: Tree, seed: number, c: any, r: any) {
  base.clear();
  tip.clear();
  base.ms = 0;
  tip.ms = 0;
  const count = { asks: 0, moved: 0, routeAsks: 0, routeMoved: 0, archIce: { base: 0, tip: 0 } };
  const movedList: unknown[] = [];
  let step = 0;
  let asks = 0;
  const archivesIce = (s: GameState, a: any) => {
    if (a?.type !== 'INSTALL_CARD' || a.targetServerId !== 'archives') return false;
    const card = s.corp.hq.find(x => x.instanceId === a.cardInstanceId);
    return !!card && base.core.cardDef(card).type_code === 'ice';
  };
  const agent = base.ai.createAgent('corp', 'normal');
  for (const m of ['chooseAction', 'chooseRez'] as const) {
    const own = agent[m].bind(agent);
    agent[m] = (s: GameState, ...rest: unknown[]) => {
      const fields = snapshot(agent);
      const shadow = () => {
        const t0 = performance.now();
        const a = copyFields(fields, tip.ai.createAgent('corp', 'normal'))[m](s, ...rest);
        tip.ms += performance.now() - t0;
        return a;
      };
      const early = asks++ % 2 ? { a: shadow() } : null;
      const t0 = performance.now();
      const mine = own(s, ...rest);
      base.ms += performance.now() - t0;
      const theirs = early ? early.a : shadow();
      const route = routeCard(s);
      const moved = JSON.stringify(mine ?? null) !== JSON.stringify(theirs ?? null);
      count.asks++;
      if (moved) count.moved++;
      if (route) {
        count.routeAsks++;
        if (moved) count.routeMoved++;
        if (archivesIce(s, mine)) count.archIce.base++;
        if (archivesIce(s, theirs)) count.archIce.tip++;
      }
      if (moved && movedList.length < KEEP)
        movedList.push({ step, T: s.turnNumber, m, route, archIce: [archivesIce(s, mine), archivesIce(s, theirs)], base: JSON.stringify(mine ?? null).slice(0, 200), tip: JSON.stringify(theirs ?? null).slice(0, 200) });
      return mine;
    };
  }
  const agents = { corp: agent, runner: base.ai.createAgent('runner', 'normal') };
  const g = new base.po.GameRunner(base.core.createInitialGameState(base.decks.deckGameSetup(seed, c, r)), agents);
  let error: string | null = null;
  try {
    while (step < MAX_STEPS && g.step()) step++;
  } catch (e) {
    error = (e as Error).message.slice(0, 300);
  }
  const s = g.state as GameState;
  return { kind: 'deal', seed, corp: c.id, runner: r.id, steps: step, T: s.turnNumber, winner: s.winner ?? null, routeInstalled: routeCard(s), error, ...count, ms: { base: r1(base.ms), tip: r1(tip.ms) }, movedList };
}

async function main() {
  const base = await load('base', BASE);
  const tip = await load('tip', TIP);
  const decks: any[] = base.pool.STANDARD_POOL_DECKS;
  const corps = decks.filter(x => x.side === 'corp');
  const r = decks.find(x => x.id === RUNNER);
  if (!r) throw new Error(`no Runner deck ${RUNNER}`);
  const deals: { seed: number; c: any }[] = [];
  corps.forEach((c, ci) => {
    for (let g = 0; g < GAMES; g++) deals.push({ seed: 1000 + ci * Math.max(10, GAMES) + g + 1, c });
  });
  const mine = deals.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, tip: TIP, deals: mine.length });
  for (const d of mine) out(play(base, tip, d.seed, d.c, r));
  out({ kind: 'done' });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
