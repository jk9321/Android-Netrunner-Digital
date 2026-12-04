/**
 * R-C1 CP2 speed, rev 1's counts on A to C's tip (brief rc1-cp2-speed-f143-f144.md, ruling 2026-11-30 14:45Z items 3
 * and 4). Measurement only: a scratch copy of this checkout's src with passive hooks (patches.ts TRACE, MUSE,
 * MUSE_SCORES, MUSE_BUDGET; no line of logic changes) plays each deal by GameRunner.
 *  - D's figure: every runLine question of the game, either side's decision (the outermost askRun; its walk nodes in the
 *    walk's unit, approach, encounter and breach, as run T's walkN), by kind (breach: the shortfall's breach-only
 *    question; own: a caller's worth; line: the owners' worth with the line pass; search: without it) and whether a
 *    run is under way. Per deal: a histogram by kind (buckets of powers of 2) and every question of 20,000 nodes or more.
 *  - F144 (i)'s N: every answered prompt scored by the generic chain at its top (answerPrompt without a chain position),
 *    by source card and step: the answers scored at its top (its options), the evaluate calls and ms inside it, and
 *    whether the chain budget sent it to one step. Per deal: by source, a histogram of the option counts and the sums;
 *    every prompt of 20 options or more listed.
 * Corp main decisions over 5 s are listed with their questions' nodes, for the bar.
 *
 *   SHARD=0/256 npx vite-node scripts/archive/runner-rework/cp2-speed/qdist.ts -- POOL=batch,nrdb
 *   ARGS="POOL=batch DEALS=2041 MAX_STEPS=300" npx vite-node scripts/archive/runner-rework/cp2-speed/qdist.ts
 * Summed by scripts/archive/runner-rework/cp2-speed/qdist-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { resolve } from 'node:path';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { loadTree } from '../../../runner-rework/facts-trees';
import { MUSE, MUSE_BUDGET, MUSE_SCORES, TRACE, makeTree } from '../../../runner-rework/cp2-speed/patches';
import { corpMain, dealsOf, readArgs } from '../../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/cp2-qdist', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const BIG_Q = Number(process.env.BIG_Q ?? 20000);
const BIG_P = Number(process.env.BIG_P ?? 20);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const bucket = (n: number) => (n <= 0 ? 0 : Math.ceil(Math.log2(n + 1)));

async function main() {
  const dir = makeTree(root, [...TRACE, ...MUSE, ...MUSE_SCORES, ...MUSE_BUDGET]);
  const t = await loadTree('qdist', dir);
  const pool = [...ALL_DECKS, ...NRDB_TEST_DECKS];
  const sources = dealsOf(POOLS, DEALS);
  out({ kind: 'start', shard, shards, sources: sources.length });
  for (let i = shard; i < sources.length; i += shards) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool: sources[i].pool, seed: sources[i].d.seed });
      continue;
    }
    const { pool: p, d } = sources[i];
    try {
      deal(t, pool, p, d);
    } catch (e) {
      out({ kind: 'error', pool: p, seed: d.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}

function deal(t: any, decks: any[], p: string, d: any) {
  t.clear();
  const c = decks.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
  const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r)), agents);
  // Questions: histogram by kind|inRun; the big ones listed
  const hist: Record<string, number[]> = {};
  const bigQ: any[] = [];
  let nodes = 0;
  let qDepth = 0;
  let decQ: number[] | null = null;
  let T = 0;
  let step = 0;
  (globalThis as any).__f143 = {
    n: () => void nodes++,
    wrap: (f: () => any, state: any, server: string, _options: any, opts: any) => {
      if (qDepth > 0) return f();
      qDepth++;
      const n0 = nodes;
      const t0 = now();
      try {
        return f();
      } finally {
        qDepth--;
        const n = nodes - n0;
        const kind = opts.worth ? 'own' : opts.line === false ? 'search' : 'line';
        const k = `${kind}|${state.activeRun ? 'run' : 'out'}`;
        const h = (hist[k] ??= []);
        const b = bucket(n);
        while (h.length <= b) h.push(0);
        h[b]++;
        if (decQ) decQ.push(n);
        if (n >= BIG_Q) bigQ.push({ T, step, side: t.core.actingSide(state), server, kind: k, nodes: n, ms: Math.round(now() - t0) });
      }
    },
  };
  // Prompts: the stack of answered prompts open (each event goes to the innermost)
  type Open = { src: string; side: string; opts: number; one: boolean; ev: number; t0: number };
  const open: Open[] = [];
  const bySrc: Record<string, { n: number; opts: number[]; ev: number; ms: number; oneStep: number; maxOpts: number; maxEv: number }> = {};
  const bigP: any[] = [];
  (globalThis as any).__f144 = {
    ev: () => {
      if (open.length) open[open.length - 1].ev++;
    },
    scored: (_s: any, _prompt: any, _a: any, _score: number, depth: number, oneStep?: boolean) => {
      const top = open[open.length - 1];
      if (!top || depth !== 0) return;
      if (oneStep) top.one = true;
      else top.opts++;
    },
    wrap: (f: () => any, state: any, side: string) => {
      const pr = t.core.activePrompt(state);
      const src = pr && 'source' in pr ? `${pr.source.cardCode}:${pr.source.step ?? ''}` : (pr?.kind ?? '-');
      const o: Open = { src, side, opts: 0, one: false, ev: 0, t0: now() };
      open.push(o);
      try {
        return f();
      } finally {
        open.pop();
        const ms = now() - o.t0;
        const s = (bySrc[`${side}|${src}`] ??= { n: 0, opts: [], ev: 0, ms: 0, oneStep: 0, maxOpts: 0, maxEv: 0 });
        s.n++;
        const b = bucket(o.opts);
        while (s.opts.length <= b) s.opts.push(0);
        s.opts[b]++;
        s.ev += o.ev;
        s.ms += ms;
        s.maxOpts = Math.max(s.maxOpts, o.opts);
        s.maxEv = Math.max(s.maxEv, o.ev);
        if (o.one) s.oneStep++;
        if (o.opts >= BIG_P) bigP.push({ T, step, side, src, opts: o.opts, ev: o.ev, ms: Math.round(ms), one: o.one, corpMain: !!decQ });
      }
    },
  };
  const corp = agents.corp as any;
  const corpChoose = corp.chooseAction.bind(corp);
  const slow: any[] = [];
  corp.chooseAction = (s: any) => {
    if (!corpMain(t.core, s)) return corpChoose(s);
    decQ = [];
    const t0 = now();
    try {
      return corpChoose(s);
    } finally {
      const ms = now() - t0;
      if (ms >= 5000) slow.push({ T: s.turnNumber, step, ms: Math.round(ms), qs: decQ.length, nodes: decQ.reduce((a, b) => a + b, 0), max: Math.max(0, ...decQ) });
      decQ = null;
    }
  };
  const t0 = now();
  for (; step < MAX_STEPS && !g.state.winner; step++) {
    T = g.state.turnNumber;
    if (!g.step()) break;
  }
  (globalThis as any).__f143 = (globalThis as any).__f144 = undefined;
  out({ kind: 'deal', pool: p, seed: d.seed, steps: step, T: g.state.turnNumber, winner: g.state.winner ?? null, ms: Math.round(now() - t0), hist, bigQ, bySrc, bigP, slow });
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
