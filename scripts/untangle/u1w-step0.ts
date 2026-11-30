/**
 * Untangle U1w step 0 (brief netrunner-ai/untangle/briefs/u1w-work-cap.md rev 1, item 8): the work meter counted as it
 * would be built, on the tip, before any build. Scripts only; measurement only.
 *
 * Two trees from this checkout's src (text patches on scratch copies, scripts/untangle/trees.ts):
 *  - `ctl`: unpatched. Plays each deal first; its per-decision ms are the times read (no hook cost in them).
 *  - `meter`: passive calls to `globalThis.__u1w` (no value changes; the game must play the same: checked per decision).
 *    The counters: evaluate entries (evaluate.ts), walk questions (Traversal's constructor), walk nodes (approach,
 *    encounter, breach visits). Three accountings of the same work:
 *      R  raw: the work done;
 *      X  R plus the cross-question memos charged back (rev 1 item 1): breachAnswers (runner/runLine.ts), the anchor
 *         caches turnAnswers, the lazy `entries` of a turn answer, reachAnswers' sets and orders, runAnswers (corp/hold.ts);
 *      F  X plus the per-question walk memo (Traversal's `memo`, shared over a question's rez sets) charged back.
 *    The meter is opened by the Corp's planTurn (after the plan-memory early return, `side === 'corp' && ai.reply`) and
 *    read at its exit, at every reply-budget ask (`budget.next`) and around every reply step (`gr.step()`), the points a
 *    cap would check. Unit per accounting: evaluate + questions + nodes / 50 (ruling item 3).
 *    Also counted: the Runner reading's end-board worths (`ends` map in runner/runLine.ts: calls, computes, their ms), a
 *    candidate term if the unit misses the cost driver.
 *
 * Records: `dec` per Corp main decision (look-ahead decisions carry `m`), `hist` per shard (per-step meter and ms), `deal`.
 *   ARGS="POOL=batch DEALS=1191 MAX_STEPS=400" npx vite-node scripts/untangle/u1w-step0.ts
 *   SHARD=0/256 npx vite-node scripts/untangle/u1w-step0.ts -- POOL=batch,nrdb
 * Summed by scripts/untangle/u1w-step0-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree } from '../runner-rework/facts-trees';
import { type Patch, agendaKind, corpMain, dealsOf, key, makeTree, readArgs } from './trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u1w-step0', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 150);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = '(globalThis as any)';

// ------------------------------------------------------------------------------------------------ the meter tree's patches
const P = (f: string, at: string, to: string): Patch => [f, at, to];
const METER: Patch[] = [
  // Counters
  P('ai/evaluate.ts', 'export function evaluate(state: GameState, side: SideCode): number {\n', `export function evaluate(state: GameState, side: SideCode): number {\n  ${G}.__u1w?.e();\n`),
  P('ai/walk/traversal.ts', '    this.st = !!r.step;', `    ${G}.__u1w?.q();\n    this.st = !!r.step;`),
  P('ai/walk/traversal.ts', '  private approach(ws: S, j: number, pos: number): V {\n', `  private approach(ws: S, j: number, pos: number): V {\n    ${G}.__u1w?.n();\n`),
  P('ai/walk/traversal.ts', '  private encounter(ws0: S, ice: SearchIce, next: (w: S) => V, at: Step): V {\n', `  private encounter(ws0: S, ice: SearchIce, next: (w: S) => V, at: Step): V {\n    ${G}.__u1w?.n();\n`),
  P('ai/walk/traversal.ts', '  private breach(ws: S, j: number): V {\n', `  private breach(ws: S, j: number): V {\n    ${G}.__u1w?.n();\n`),
  // The per-question walk memo (F): beforeRun, approach, resolve's borrow steps
  P(
    'ai/walk/traversal.ts',
    '    const hit = this.memo.get(key);\n    if (hit !== undefined) return hit;\n    // 6.9.1b',
    `    const hit = this.memo.get(key);\n    if (hit !== undefined) {\n      ${G}.__u1w?.hd(this.memo, key);\n      return hit;\n    }\n    const u1w0 = ${G}.__u1w?.sd() ?? 0;\n    // 6.9.1b`,
  ),
  P('ai/walk/traversal.ts', '    this.memo.set(key, best);\n    return best;\n  }\n\n  /**\n   * The run begins', `    this.memo.set(key, best);\n    ${G}.__u1w?.cd(this.memo, key, u1w0);\n    return best;\n  }\n\n  /**\n   * The run begins`),
  P(
    'ai/walk/traversal.ts',
    '    const hit = this.memo.get(key);\n    if (hit !== undefined) return hit;\n    const ice = this.targets[j].ice[pos];',
    `    const hit = this.memo.get(key);\n    if (hit !== undefined) {\n      ${G}.__u1w?.hd(this.memo, key);\n      return hit;\n    }\n    const u1w0 = ${G}.__u1w?.sd() ?? 0;\n    const ice = this.targets[j].ice[pos];`,
  ),
  P('ai/walk/traversal.ts', '    this.memo.set(key, v);\n    return v;\n  }\n\n  /**\n   * R-C1 CP2 V8', `    this.memo.set(key, v);\n    ${G}.__u1w?.cd(this.memo, key, u1w0);\n    return v;\n  }\n\n  /**\n   * R-C1 CP2 V8`),
  P(
    'ai/walk/traversal.ts',
    '    const hit = this.memo.get(key);\n    if (hit !== undefined) return hit;\n    const v = go();\n    this.memo.set(key, v);',
    `    const hit = this.memo.get(key);\n    if (hit !== undefined) {\n      ${G}.__u1w?.hd(this.memo, key);\n      return hit;\n    }\n    const u1w0 = ${G}.__u1w?.sd() ?? 0;\n    const v = go();\n    this.memo.set(key, v);\n    ${G}.__u1w?.cd(this.memo, key, u1w0);`,
  ),
  // breachAnswers (X)
  P('ai/runner/runLine.ts', '    let value = key === null ? undefined : breachAnswers.get(key);\n', `    let value = key === null ? undefined : breachAnswers.get(key);\n    if (value !== undefined) ${G}.__u1w?.hx('breach', breachAnswers, key);\n    const u1w0 = ${G}.__u1w?.sx();\n`),
  P('ai/runner/runLine.ts', '      if (key !== null) {\n        if (breachAnswers.size', `      if (key !== null) {\n        ${G}.__u1w?.cx(breachAnswers, key, u1w0);\n        if (breachAnswers.size`),
  // The Runner reading's end-board worths
  P('ai/runner/runLine.ts', '    if (v === undefined) ends.set(k, (v = worth(e)));', `    ${G}.__u1w?.wc();\n    if (v === undefined) {\n      const u1wT = ${G}.__u1w?.w0();\n      ends.set(k, (v = worth(e)));\n      ${G}.__u1w?.w1(u1wT);\n    }`),
  // turnAnswers (X)
  P('ai/corp/hold.ts', '  let a = cache?.get(key);\n  if (!a) {\n    a = solveTurn(q);\n    cache?.set(key, a);\n  }', `  let a = cache?.get(key);\n  if (a && cache) ${G}.__u1w?.hx('turn', cache, key);\n  if (!a) {\n    const u1w0 = ${G}.__u1w?.sx();\n    a = solveTurn(q);\n    cache?.set(key, a);\n    if (cache) ${G}.__u1w?.cx(cache, key, u1w0);\n  }`),
  // A turn answer's lazy entries (X)
  P(
    'ai/corp/hold.ts',
    '      if (answer.entries === undefined) {\n        answer.entries = sequenceEntries(q, answer);\n        answer.memos = undefined;\n      }',
    `      if (answer.entries === undefined) {\n        const u1w0 = ${G}.__u1w?.sx();\n        answer.entries = sequenceEntries(q, answer);\n        answer.memos = undefined;\n        ${G}.__u1w?.cx(answer, 'entries', u1w0);\n      } else ${G}.__u1w?.hx('entries', answer, 'entries');`,
  ),
  // reachAnswers: sets and orders (X)
  P('ai/corp/hold.ts', '    let a = cache.sets.get(sk);\n    if (a !== undefined) return a;\n', `    let a = cache.sets.get(sk);\n    if (a !== undefined) {\n      ${G}.__u1w?.hx('sets', cache.sets, sk);\n      return a;\n    }\n    const u1w0 = ${G}.__u1w?.sx();\n`),
  P('ai/corp/hold.ts', '    cache.sets.set(sk, a);\n    return a;', `    cache.sets.set(sk, a);\n    ${G}.__u1w?.cx(cache.sets, sk, u1w0);\n    return a;`),
  P(
    'ai/corp/hold.ts',
    '      if (r === undefined) cache.orders.set(k, (r = reaches(q, order, input, memo)));',
    `      if (r !== undefined) ${G}.__u1w?.hx('orders', cache.orders, k);\n      else {\n        const u1w1 = ${G}.__u1w?.sx();\n        cache.orders.set(k, (r = reaches(q, order, input, memo)));\n        ${G}.__u1w?.cx(cache.orders, k, u1w1);\n      }`,
  ),
  // runAnswers (X)
  P(
    'ai/corp/hold.ts',
    "      let v = cache?.get(key);\n      if (!v) {\n        runStandStats.searched++;\n        v = qs.some(q => solveRun(q).holds) ? 'out' : 'in';\n        cache?.set(key, v);\n      }",
    `      let v = cache?.get(key);\n      if (v && cache) ${G}.__u1w?.hx('run', cache, key);\n      if (!v) {\n        runStandStats.searched++;\n        const u1w0 = ${G}.__u1w?.sx();\n        v = qs.some(q => solveRun(q).holds) ? 'out' : 'in';\n        cache?.set(key, v);\n        if (cache) ${G}.__u1w?.cx(cache, key, u1w0);\n      }`,
  ),
  // The frame: planTurn wrapped (below), opened after the plan-memory early return for the Corp with a reply
  P('ai/turnPlanner.ts', '  memory.line = [];\n  const open = ranked', `  memory.line = [];\n  ${G}.__u1w?.open(side, !!ai.reply);\n  const open = ranked`),
  // The cap's check points: each budget ask, and around each reply step
  P('ai/turnPlanner.ts', '      const asks = budget.next(acc, spent, open);', `      ${G}.__u1w?.chk();\n      const asks = budget.next(acc, spent, open);`),
  P('ai/runnerReply.ts', '          work++;\n          if (!gr.step()) break;', `          work++;\n          ${G}.__u1w?.st0();\n          const u1wOk = gr.step();\n          ${G}.__u1w?.st1();\n          if (!u1wOk) break;`),
  P('ai/runnerReply.ts', '      values.push(value);', `      values.push(value);\n      ${G}.__u1w?.smp();`),
];
/** planTurn renamed and wrapped: the frame's exit is read in a finally. */
function wrapPlanTurn(dir: string) {
  const path = join(dir, 'src/ai/turnPlanner.ts');
  const text = readFileSync(path, 'utf8');
  const at = 'export function planTurn(state: GameState, side: SideCode, ranked: ScoredAction[], ai: PlannerAI, synergy: boolean): GameAction | null {';
  if (text.split(at).length !== 2) throw new Error('planTurn wrap: no single match');
  const renamed = text.replace(at, at.replace('export function planTurn(', 'function planTurn__u1w('));
  writeFileSync(
    path,
    `${renamed}\nexport function planTurn(state: GameState, side: SideCode, ranked: ScoredAction[], ai: PlannerAI, synergy: boolean): GameAction | null {\n  const w = ${G}.__u1w;\n  if (!w) return planTurn__u1w(state, side, ranked, ai, synergy);\n  w.enter();\n  try {\n    return planTurn__u1w(state, side, ranked, ai, synergy);\n  } finally {\n    w.exit();\n  }\n}\n`,
  );
}

// ------------------------------------------------------------------------------------------------ the counters
// c[v * 3 + k]: accounting v (0 R, 1 X, 2 F), k (0 evaluate, 1 questions, 2 nodes)
const c = new Float64Array(9);
const unit = (a: ArrayLike<number>, v: number, b?: ArrayLike<number>) => (a[v * 3] - (b ? b[v * 3] : 0)) + (a[v * 3 + 1] - (b ? b[v * 3 + 1] : 0)) + (a[v * 3 + 2] - (b ? b[v * 3 + 2] : 0)) / 50;
/** Charge-backs by memo kind, in F's unit (what each memo's hits added to F). */
const KINDS = ['dp', 'breach', 'turn', 'entries', 'sets', 'orders', 'run'] as const;
const charged: Record<string, number> = {};
const hits: Record<string, number> = {};
// The walk memo's stored work (F only; a walk entry costs no question or evaluate unless its reading asks one: then an array)
const dpCost = new WeakMap<Map<string, unknown>, Map<string, number | Float64Array>>();
const dpStack = new Float64Array(3 * 4096);
let dpSp = 0;
let dpOdd = 0;
// The cross-question memos' stored work: X's and F's deltas (6)
const xCost = new WeakMap<object, Map<string, Float64Array>>();

// Worths: calls, computes, ms (outermost)
let wCalls = 0;
let wComputes = 0;
let wMs = 0;
let wDepth = 0;

type Frame = { c0: Float64Array; t0: number; cross: number[][]; stepMax: number[]; stepMaxMs: number; stepMs: number; samples: number; steps: number; w0: number[]; ch0: Record<string, number> };
let decT0 = 0;
let frameDepth = 0;
let openAt = -1;
let F: Frame | null = null;
let finished: (Frame & { m: number[][]; ms: number; w: number[]; ch: Record<string, number> }) | null = null;
let st0c: Float64Array | null = null;
let st0t = 0;
// Threshold grid for the crossings: 100 * 1.1^i
const GRID = Array.from({ length: 200 }, (_, i) => 100 * 1.1 ** i);
const nextIdx = [0, 0, 0];
// Per-step histograms (whole shard, inside frames): unit F and R in quarter-log2 bins, and ms in quarter-log2 bins of µs
const hist: Record<string, Record<number, number>> = { F: {}, X: {}, R: {}, ms: {} };
const bin = (x: number) => (x <= 0 ? -99 : Math.floor(Math.log2(x) * 4));

function check() {
  if (!F) return;
  const t = now() - decT0;
  for (let v = 0; v < 3; v++) {
    const u = unit(c, v, F.c0);
    while (nextIdx[v] < GRID.length && u >= GRID[nextIdx[v]]) {
      F.cross[v].push(nextIdx[v], Math.round(t));
      nextIdx[v]++;
    }
  }
}

(globalThis as any).__u1w = {
  e() {
    c[0]++;
    c[3]++;
    c[6]++;
  },
  q() {
    c[1]++;
    c[4]++;
    c[7]++;
  },
  n() {
    c[2]++;
    c[5]++;
    c[8]++;
  },
  sd() {
    if (dpSp >= dpStack.length) return dpSp;
    dpStack[dpSp] = c[6];
    dpStack[dpSp + 1] = c[7];
    dpStack[dpSp + 2] = c[8];
    dpSp += 3;
    return dpSp;
  },
  cd(memo: Map<string, unknown>, k: string, sp: number) {
    if (!sp || sp > dpStack.length) return;
    const de = c[6] - dpStack[sp - 3];
    const dq = c[7] - dpStack[sp - 2];
    const dn = c[8] - dpStack[sp - 1];
    dpSp = sp - 3;
    let m = dpCost.get(memo);
    if (!m) dpCost.set(memo, (m = new Map()));
    if (de || dq) {
      dpOdd++;
      m.set(k, Float64Array.of(de, dq, dn));
    } else m.set(k, dn);
  },
  hd(memo: Map<string, unknown>, k: string) {
    const w = dpCost.get(memo)?.get(k);
    if (w === undefined) return;
    hits.dp = (hits.dp ?? 0) + 1;
    if (typeof w === 'number') {
      c[8] += w;
      charged.dp = (charged.dp ?? 0) + w / 50;
    } else {
      c[6] += w[0];
      c[7] += w[1];
      c[8] += w[2];
      charged.dp = (charged.dp ?? 0) + w[0] + w[1] + w[2] / 50;
    }
  },
  sx() {
    return c.slice(3, 9);
  },
  cx(cache: object, k: string, s0: Float64Array | undefined) {
    if (!s0) return;
    let m = xCost.get(cache);
    if (!m) xCost.set(cache, (m = new Map()));
    const d = new Float64Array(6);
    for (let i = 0; i < 6; i++) d[i] = c[3 + i] - s0[i];
    m.set(k, d);
  },
  hx(kind: string, cache: object, k: string) {
    const d = xCost.get(cache)?.get(k);
    if (!d) return;
    hits[kind] = (hits[kind] ?? 0) + 1;
    for (let i = 0; i < 6; i++) c[3 + i] += d[i];
    charged[kind] = (charged[kind] ?? 0) + d[3] + d[4] + d[5] / 50;
  },
  wc() {
    wCalls++;
  },
  w0() {
    wComputes++;
    wDepth++;
    return now();
  },
  w1(t: number) {
    wDepth--;
    if (!wDepth) wMs += now() - t;
  },
  enter() {
    frameDepth++;
  },
  open(side: string, reply: boolean) {
    // The Corp's frame only, and only the outermost (a nested planner adds to it)
    if (F || side !== 'corp' || !reply) return;
    openAt = frameDepth;
    F = { c0: c.slice(), t0: now(), cross: [[], [], []], stepMax: [0, 0, 0], stepMaxMs: 0, stepMs: 0, samples: 0, steps: 0, w0: [wCalls, wComputes, wMs], ch0: { ...charged } };
    nextIdx.fill(0);
  },
  exit() {
    if (F && frameDepth === openAt) {
      check();
      const m = [0, 1, 2].map(v => [c[v * 3] - F!.c0[v * 3], c[v * 3 + 1] - F!.c0[v * 3 + 1], c[v * 3 + 2] - F!.c0[v * 3 + 2]]);
      const ch: Record<string, number> = {};
      for (const k of KINDS) {
        const d = (charged[k] ?? 0) - (F.ch0[k] ?? 0);
        if (d) ch[k] = Math.round(d);
      }
      finished = { ...F, m, ms: now() - F.t0, w: [wCalls - F.w0[0], wComputes - F.w0[1], Math.round(wMs - F.w0[2])], ch };
      F = null;
      openAt = -1;
    }
    frameDepth--;
  },
  chk: check,
  st0() {
    if (!F) return;
    st0c = c.slice();
    st0t = now();
  },
  st1() {
    if (!F || !st0c) return;
    const ms = now() - st0t;
    F.steps++;
    for (let v = 0; v < 3; v++) {
      const u = unit(c, v, st0c);
      if (u > F.stepMax[v]) {
        F.stepMax[v] = u;
        if (v === 2) F.stepMaxMs = ms;
      }
      const h = hist[['R', 'X', 'F'][v]];
      const b = bin(u);
      h[b] = (h[b] ?? 0) + 1;
    }
    if (ms > F.stepMs) F.stepMs = ms;
    const b = bin(ms * 1000);
    hist.ms[b] = (hist.ms[b] ?? 0) + 1;
    st0c = null;
    check();
  },
  smp() {
    if (F) F.samples++;
  },
};

// ------------------------------------------------------------------------------------------------ the games
async function main() {
  const ctlDir = makeTree(root, 'ctl', []);
  const meterDir = makeTree(root, 'meter', METER);
  wrapPlanTurn(meterDir);
  const ctl = await loadTree('ctl', ctlDir);
  const met = await loadTree('meter', meterDir);
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length });
  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    const c0 = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
    const r0 = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    if (!c0 || !r0) {
      out({ kind: 'error', pool, seed: d.seed, error: 'deck not found' });
      continue;
    }
    // Pass 1: ctl, the times
    const ctlDec = new Map<number, { ms: number; a: string }>();
    const play = (t: any, onMain: (step: number, s: any, choose: () => any) => any) => {
      t.clear();
      const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
      const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c0, r0)), agents);
      const corp = agents.corp as any;
      const choose = corp.chooseAction.bind(corp);
      let step = 0;
      corp.chooseAction = (s: any) => (corpMain(t.core, s) ? onMain(step, s, () => choose(s)) : choose(s));
      for (; step < MAX_STEPS && !g.state.winner; step++) if (!g.step()) break;
      return { T: g.state.turnNumber, steps: step, winner: g.state.winner ?? null };
    };
    try {
      const t0 = Date.now();
      const endCtl = play(ctl, (step, _s, choose) => {
        const a0 = now();
        const a = choose();
        ctlDec.set(step, { ms: now() - a0, a: key(a) });
        return a;
      });
      const ctlMin = (Date.now() - t0) / 60000;
      // Pass 2: the meter tree
      let diff: number | null = null;
      const endMet = play(met, (step, s, choose) => {
        finished = null;
        decT0 = now();
        const a = choose();
        const ms = now() - decT0;
        const cd = ctlDec.get(step);
        const ak = key(a);
        if ((!cd || cd.a !== ak) && diff === null) diff = step;
        const f = finished as (typeof finished & object) | null;
        const rec: Record<string, unknown> = { kind: 'dec', pool, seed: d.seed, step, T: s.turnNumber, clicks: s.corp.clicks, kindA: agendaKind(met.core, s), ms: cd ? Math.round(cd.ms * 10) / 10 : null, mms: Math.round(ms * 10) / 10 };
        if (f) {
          rec.fms = Math.round(f.ms * 10) / 10;
          rec.fAt = Math.round(f.t0 - decT0);
          rec.m = f.m;
          rec.w = f.w;
          rec.ch = f.ch;
          rec.sm = f.stepMax.map(x => Math.round(x));
          rec.smMs = Math.round(f.stepMaxMs);
          rec.sMs = Math.round(f.stepMs);
          rec.n = f.samples;
          rec.steps = f.steps;
          rec.cross = f.cross;
        }
        out(rec);
        return a;
      });
      out({ kind: 'deal', pool, seed: d.seed, ...endMet, ctl: endCtl, ctlMin: Math.round(ctlMin * 100) / 100, firstDiff: diff, dpOdd });
    } catch (e) {
      F = null;
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'hist', hist, hits, dpOdd });
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
