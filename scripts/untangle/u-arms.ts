/**
 * Untangle U0: the standing harness for look-ahead parts (plan section 3.4 with R2.1; brief
 * netrunner-ai/untangle/briefs/u0-counts.md), the successor of scripts/runner-rework/w2-arms.ts. Arms are patched in the
 * script (trees.ts ARMS); no switch in src. Measurement only.
 *
 * A tree `src` (this checkout's src, unchanged) plays each deal by GameRunner and is never asked or cleared
 * (RULE-SCRIPT-RULES). At a seeded sample of the playing Corp's main decisions (EVERY), each arm's Normal Corp is asked on
 * a copy of the board, its own fields copied from the playing Corp's (its memory, its plan memory, its free-action
 * guard), and its pick and ms are recorded. Measures, the deal the unit of every SE (the summing step):
 *  1. pick stability: an arm against its salted twin (`<arm>s`: the reply's samples dealt from other indices);
 *  2. picks moved from the base arm (CONT_BASE, default Bp), by class;
 *  3. paired continuations where an arm (CONT_ARMS) and the base pick differently: on the base's tree, the board with
 *     each pick played, then both games on by copies of the PLAYING agents (the deciding Runner, planner on, the walk as
 *     the tip has it; the playing Corp, planner on) to the end of the Runner's next turn, read by the Corp's leaf
 *     (evaluate as the Corp), and every RESULT_EVERY-th one (every one for the arms in RESULT_ALL) to the game's end (Corp
 *     win 1, else 0). The engine's RNG is in the state, so the two games differ only in that one pick;
 *  4. ms per decision, against the control arm `ctl` (a second unpatched copy) in the same run.
 * Bars on every board: `Bp`'s pick on the copy equals the game's own (copy faithful), and `ctl` equals `Bp`.
 * A board whose Bp ask takes over HEAVY_MS is asked of Bp only (`heavy`), so one 4-minute decision cannot hold a shard.
 *
 *   SHARD=0/256 npx vite-node scripts/untangle/u-arms.ts -- ARMS=Bp,ctl,Bs,C,Cs,noMoney,noTag,noVeto,noPass,F138 CONT_ARMS=C,noMoney,noTag,noVeto,noPass,F138 RESULT_ALL=noMoney
 *   SHARD=0/256 npx vite-node scripts/untangle/u-arms.ts -- ARMS=Bp,C,Cs,C4,C4s,C8,C8s,R1,R1s,R2,R2s,NG,NGs CONT_BASE=C CONT_ARMS=C4,C8,R1,R2,NG
 * Summed by scripts/untangle/u-arms-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from '../runner-rework/facts-trees';
import { ARMS, agendaKind, corpMain, dealsOf, key, makeTree, readArgs } from './trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u-arms', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const EVERY = Number(process.env.EVERY ?? 8);
const RESULT_EVERY = Number(process.env.RESULT_EVERY ?? 4);
const RESULT_ALL = (process.env.RESULT_ALL ?? '').split(',').filter(Boolean);
const HEAVY_MS = Number(process.env.HEAVY_MS ?? 20000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const CONT = process.env.CONT !== '0';
const NAMES = (process.env.ARMS ?? 'Bp,ctl').split(',');
const BASE = process.env.CONT_BASE ?? 'Bp';
const CONT_ARMS = (process.env.CONT_ARMS ?? '').split(',').filter(n => n && NAMES.includes(n) && n !== BASE);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
if (!NAMES.includes('Bp') || !NAMES.includes(BASE)) throw new Error('ARMS must include Bp and CONT_BASE');
for (const n of NAMES) if (!ARMS[n]) throw new Error(`no arm ${n}`);

/** Round-based reply allocations at today's total (REPLY.samples = 2 a line, contenders off on the tip: 2L for L live lines), round 1 one sample a line. */
type Scored = { action: GameAction; value: number; ends: { state?: GameState; bonus?: number } };
/** Per allocator arm: decisions it allocated, lines, and reply samples it spent (round 1 included), for the report. */
const allocStats: Record<string, { calls: number; lines: number; samples: number }> = {};
function allocator(kind: 'R1' | 'R2', arm: string) {
  const st0 = (allocStats[arm] = { calls: 0, lines: 0, samples: 0 });
  return (scored: Scored[], _synergy: boolean, reply: (s: GameState, leaf: (s: GameState) => number, from: number, count: number) => number, leafOf: (r: Scored) => (s: GameState) => number) => {
    const live = scored.filter(r => Number.isFinite(r.value) && r.ends.state && !r.ends.state.winner);
    if (live.length < 2) return null;
    st0.calls++;
    st0.lines += live.length;
    st0.samples += 2 * live.length;
    let left = live.length;
    const st = new Map(live.map(r => [r, { n: 1, sum: r.value - (r.ends.bonus ?? 0) }]));
    const mean = (r: Scored) => st.get(r)!.sum / st.get(r)!.n + (r.ends.bonus ?? 0);
    const give = (r: Scored, count: number) => {
      if (count <= 0) return;
      const s = st.get(r)!;
      s.sum += reply(r.ends.state!, leafOf(r), s.n, count) * count;
      s.n += count;
    };
    const order = () => [...live].sort((a, b) => mean(b) - mean(a));
    // R2 (halving): the better half (rounded up) gets one more sample each before the best two share the rest
    if (kind === 'R2') {
      const half = order().slice(0, Math.ceil(live.length / 2));
      for (const r of half) give(r, 1);
      left -= half.length;
    }
    const [a, b] = order();
    give(a, Math.ceil(left / 2));
    give(b, left - Math.ceil(left / 2));
    const rest = scored.filter(r => !st.has(r));
    return [...live.map(r => ({ ...r, value: mean(r) })), ...rest].reduce((x, y) => (y.value > x.value ? y : x));
  };
}
for (const n of NAMES) if (/^R[12]s?$/.test(n)) (globalThis as any)[`__u0alloc_${n}`] = allocator(n.slice(0, 2) as 'R1' | 'R2', n);

/** The playing agent's own fields onto `to` (an agent of another tree): plain data copied, class instances by their fields (w2-arms.ts). */
function copyFields(from: any, to: any) {
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (v === null || typeof v !== 'object') to[k] = v;
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) to[k] = structuredClone(v);
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone({ ...v }));
  }
  return to;
}
const agentLike = (t: Tree, side: 'corp' | 'runner', from: any) => copyFields(from, t.createAgent(side, 'normal'));
const leaf = (t: Tree, s: GameState) => t.pricing.asSide('corp', () => t.evaluate.evaluate(s, 'corp'));

/** From `s`, `first` played, then copies of the playing agents to the end of the Runner's next turn (and to the game's end with `full`). */
function continuation(t: Tree, s: GameState, first: GameAction, agents: { corp: any; runner: any }, full: boolean): { leaf: number; result?: number; steps: number } {
  const T0 = s.turnNumber;
  const g = new t.GameRunner(t.core.executeAction(structuredClone(s), first), { corp: agentLike(t, 'corp', agents.corp), runner: agentLike(t, 'runner', agents.runner) });
  let steps = 0;
  // turnNumber counts rounds (one a Corp turn): it moves on when the Corp's next turn begins, after the Runner's turn
  while (steps < 3000 && !g.state.winner && g.state.turnNumber === T0 && g.step()) steps++;
  const v = g.state.winner ? (g.state.winner === 'corp' ? 1e3 : -1e3) : leaf(t, g.state);
  if (!full) return { leaf: Math.round(v * 100) / 100, steps };
  while (steps < MAX_STEPS && !g.state.winner && g.step()) steps++;
  return { leaf: Math.round(v * 100) / 100, result: g.state.winner === 'corp' ? 1 : 0, steps };
}

async function main() {
  // Throws the AI's catches turn into "no board" (stepCounts.ts swallowed) and the deal tripwire, per tree: part of the 0-errors bar
  const sw: Record<string, { s: { on: boolean; failures: string[] }; d: { failures: string[] } }> = {};
  const load = async (n: string, dir: string) => {
    const t = await loadTree(n, dir);
    const { swallowed } = await import(/* @vite-ignore */ join(dir, 'src/ai/stepCounts.ts'));
    const { dealTripwire } = await import(/* @vite-ignore */ join(dir, 'src/core/engine/helpers.ts'));
    swallowed.on = true;
    sw[n] = { s: swallowed, d: dealTripwire };
    return t;
  };
  const swN = (n: string) => sw[n].s.failures.length + sw[n].d.failures.length;
  const src = await load('src', makeTree(root, 'src', []));
  const trees: Record<string, Tree> = {};
  for (const n of NAMES) trees[n] = await load(n, makeTree(root, n, ARMS[n]));
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, arms: NAMES, base: BASE, cont: CONT_ARMS, rss: Math.round(process.memoryUsage().rss / 1e6) });
  let contN = 0;
  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    try {
      src.clear();
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents = { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') };
      const g = new src.GameRunner(src.core.createInitialGameState(src.decks.deckGameSetup(d.seed, c, r)), agents);
      const boards: any[] = [];
      let late = false;
      const swallowedBy: Record<string, number> = {};
      let swallowedFirst = '';
      const srcSw0 = swN('src');
      for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
        const s: GameState = g.state;
        let asked: any = null;
        if (!late && corpMain(src.core, s) && (d.seed * 31 + i) % EVERY === 0) {
          if ((Date.now() - started) / 60000 > MAX_MIN) late = true;
          const picks: Record<string, string> = {};
          const acts: Record<string, GameAction> = {};
          const ms: Record<string, number> = {};
          const fires: Record<string, number> = {};
          let heavy = false;
          // Bp first (the heavy guard reads it), the rest in a seeded order per board, so no arm is always asked right after another (ms)
          const rest = NAMES.filter(x => x !== 'Bp');
          for (let j = rest.length - 1; j > 0; j--) {
            const k = (d.seed * 7919 + i * 104729 + j * 31) % (j + 1);
            [rest[j], rest[k]] = [rest[k], rest[j]];
          }
          for (const n of ['Bp', ...rest]) {
            if (heavy || late) break;
            const t = trees[n];
            t.clear();
            const corp = agentLike(t, 'corp', agents.corp);
            (globalThis as any).__u0f138n = 0;
            const sw0 = swN(n);
            const t0 = performance.now();
            const a = corp.chooseAction(structuredClone(s));
            if (swN(n) > sw0) {
              swallowedBy[n] = (swallowedBy[n] ?? 0) + swN(n) - sw0;
              swallowedFirst ||= `${n}: ${[...sw[n].s.failures, ...sw[n].d.failures].at(-1)?.slice(0, 200)}`;
            }
            ms[n] = Math.round(performance.now() - t0);
            if (n === 'F138') fires[n] = (globalThis as any).__u0f138n;
            picks[n] = key(a);
            acts[n] = a;
            if (n === 'Bp' && ms[n] > HEAVY_MS) heavy = true;
          }
          const base = picks[BASE];
          asked = { step: i, T: s.turnNumber, kindA: agendaKind(src.core, s), clicks: s.corp.clicks, bpPick: picks.Bp, base: base ?? null, picks: Object.fromEntries(Object.keys(picks).map(n => [n, picks[n] === base ? '=' : picks[n].slice(0, 160)])), ms, ...(heavy ? { heavy: true } : {}), ...(Object.keys(fires).length ? { fires } : {}) };
          if (CONT && base && !heavy)
            for (const n of CONT_ARMS) {
              if (!picks[n] || picks[n] === base) continue;
              const full = RESULT_ALL.includes(n) || contN++ % RESULT_EVERY === 0;
              const t = trees[BASE];
              const cs0 = swN(BASE);
              t.clear();
              const mineC = continuation(t, s, acts[BASE], agents, full);
              t.clear();
              const theirs = continuation(t, s, acts[n], agents, full);
              asked[`cont_${n}`] = { base: mineC, arm: theirs };
              if (swN(BASE) > cs0) swallowedBy[`cont:${n}`] = (swallowedBy[`cont:${n}`] ?? 0) + swN(BASE) - cs0;
            }
          boards.push(asked);
        }
        if (!g.step()) break;
        // The Bp arm's pick asked on a copy equals the game's own pick (the copy of the agent's fields is faithful)
        if (asked?.bpPick) asked.played = key(g.last) === asked.bpPick ? 'same' : 'differs';
      }
      out({ kind: 'deal', pool, seed: d.seed, T: g.state.turnNumber, winner: g.state.winner ?? null, boards, ...(late ? { late: true } : {}), swallowed: swallowedBy, swallowedSrc: swN('src') - srcSw0, ...(swallowedFirst ? { swallowedFirst } : {}) });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'alloc', stats: allocStats });
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100, rss: Math.round(process.memoryUsage().rss / 1e6) });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
