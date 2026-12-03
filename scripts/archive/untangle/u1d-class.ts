/**
 * Untangle U1d bar 4 (brief netrunner-ai/untangle/briefs/u1d-reply-budget.md rev 1 items 1 and 7; bars in
 * netrunner-ai/untangle/u1d/bars.md): commit 3 (F138, a line's unseen draws dealt with R&D in each reply sample) on its
 * class, against commit 2's play. Built on U0's u-arms.ts (branch ai-untangle-u0); arms are patches (trees.ts ARMS).
 *
 * A tree `src` (this checkout, commit 3) plays each deal by GameRunner and is never asked or cleared (RULE-SCRIPT-RULES).
 * At every playing Corp main decision (EVERY=1), `noF138` (commit 3 with the set emptied, plus the class marks) is asked
 * on a copy, its fields copied from the playing Corp's. The board is in the class when one of its reply samples ran on HQ
 * and accessed a card of a line's re-dealable set (`__u1dClass`); `set` when a reply call carried a non-empty set. On a
 * class board `F138on` (commit 3 with the marks) and `noF138s` (noF138's salted twin: the seed noise) are asked too.
 * Where F138on's pick differs from noF138's, both picks are played on the noF138 tree by copies of the playing agents to
 * the end of the Runner's next turn (the Corp's leaf) and on to the game's end (Corp win 1, else 0), every one.
 * PASSES=1,2: pass 1 the deal list's seeds, pass 2 the same pairings' next game (seed + 1).
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u1d-class.ts -- POOL=batch,nrdb PASSES=1,2
 *   ARGS="POOL=batch DEALS=1101 PASSES=1" npx vite-node scripts/archive/untangle/u1d-class.ts
 * Summed by scripts/archive/untangle/u1d-class-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { ARMS, agendaKind, corpMain, dealsOf, key, makeTree, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u1d-class', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const PASSES = (process.env.PASSES ?? '1').split(',').map(Number);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = globalThis as any;

/** The playing agent's own fields onto `to` (an agent of another tree): plain data copied, class instances by their fields (u-arms.ts). */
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

/** From `s`, `first` played, then copies of the playing agents to the end of the Runner's next turn, and on to the game's end. */
function continuation(t: Tree, s: GameState, first: GameAction, agents: { corp: any; runner: any }): { leaf: number; result: number; steps: number } {
  const T0 = s.turnNumber;
  const g = new t.GameRunner(t.core.executeAction(structuredClone(s), first), { corp: agentLike(t, 'corp', agents.corp), runner: agentLike(t, 'runner', agents.runner) });
  let steps = 0;
  while (steps < 3000 && !g.state.winner && g.state.turnNumber === T0 && g.step()) steps++;
  const v = g.state.winner ? (g.state.winner === 'corp' ? 1e3 : -1e3) : leaf(t, g.state);
  while (steps < MAX_STEPS && !g.state.winner && g.step()) steps++;
  return { leaf: Math.round(v * 100) / 100, result: g.state.winner === 'corp' ? 1 : 0, steps };
}

async function main() {
  // Throws the AI's catches turn into "no board" (stepCounts.ts swallowed) and the deal tripwire, per tree: the 0-errors bar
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
  const NAMES = ['noF138', 'F138on', 'noF138s'];
  const trees: Record<string, Tree> = {};
  for (const n of NAMES) trees[n] = await load(n, makeTree(root, n, ARMS[n]));
  const all = PASSES.flatMap(p => dealsOf(POOLS, DEALS).map(x => ({ ...x, pass: p, seed: x.d.seed + (p - 1) })));
  const mine = all.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, passes: PASSES });
  for (const { pool, d, pass, seed } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed, pass });
      continue;
    }
    try {
      src.clear();
      const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
      const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${seed}: deck not found`);
      const agents = { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') };
      const g = new src.GameRunner(src.core.createInitialGameState(src.decks.deckGameSetup(seed, c, r)), agents);
      const boards: any[] = [];
      let asked = 0;
      let sets = 0;
      let late = false;
      const swallowedBy: Record<string, number> = {};
      let swallowedFirst = '';
      const srcSw0 = swN('src');
      const ask = (n: string, s: GameState) => {
        const t = trees[n];
        t.clear();
        G.__u1dClass = false;
        G.__u1dSet = false;
        const sw0 = swN(n);
        const t0 = performance.now();
        const a = agentLike(t, 'corp', agents.corp).chooseAction(structuredClone(s));
        const ms = Math.round(performance.now() - t0);
        if (swN(n) > sw0) {
          swallowedBy[n] = (swallowedBy[n] ?? 0) + swN(n) - sw0;
          swallowedFirst ||= `${n}: ${[...sw[n].s.failures, ...sw[n].d.failures].at(-1)?.slice(0, 200)}`;
        }
        return { a, ms, cls: !!G.__u1dClass, set: !!G.__u1dSet };
      };
      for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
        const s: GameState = g.state;
        let rec: any = null;
        if (!late && corpMain(src.core, s)) {
          if ((Date.now() - started) / 60000 > MAX_MIN) late = true;
          asked++;
          const base = ask('noF138', s);
          if (base.set) sets++;
          if (base.cls) {
            const on = ask('F138on', s);
            const noise = ask('noF138s', s);
            rec = { step: i, T: s.turnNumber, kindA: agendaKind(src.core, s), base: key(base.a), moved: key(on.a) !== key(base.a), noise: key(noise.a) !== key(base.a), onPick: key(on.a), ms: { noF138: base.ms, F138on: on.ms, noF138s: noise.ms } };
            if (rec.moved) {
              const t = trees.noF138;
              const cs0 = swN('noF138');
              t.clear();
              const b = continuation(t, s, base.a, agents);
              t.clear();
              const f = continuation(t, s, on.a, agents);
              rec.cont = { base: b, arm: f };
              if (swN('noF138') > cs0) swallowedBy['cont'] = (swallowedBy['cont'] ?? 0) + swN('noF138') - cs0;
            }
            boards.push(rec);
          }
        }
        if (!g.step()) break;
        // F138on asked on the copy equals the game's own pick (src is commit 3): the copy of the agent's fields is faithful
        if (rec) rec.played = key(g.last) === rec.onPick ? 'same' : 'differs';
      }
      out({ kind: 'deal', pool, seed, pass, T: g.state.turnNumber, winner: g.state.winner ?? null, asked, sets, boards, ...(late ? { late: true } : {}), swallowed: swallowedBy, swallowedSrc: swN('src') - srcSw0, ...(swallowedFirst ? { swallowedFirst } : {}) });
    } catch (e) {
      out({ kind: 'error', pool, seed, pass, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
