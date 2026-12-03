/**
 * Untangle U1w commit 1's lockstep and step 0b (brief netrunner-ai/untangle/briefs/u1w-work-cap.md rev 2, items 5 and
 * rev 1 item 7). Scripts only; measurement only.
 *
 * Two trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   base    BASE's src from git (default beta 89c409a, the tip U1w branches from);
 *   branch  this checkout's src, with passive hooks (no value changes): the reply budget's `over` reports the meter it is
 *           asked with, and every reply step is bracketed, so the meter is read where a cap would check it.
 * Each deal is played whole on base, then on branch. At every top-level agent answer (both sides' chooseAction, the Corp's
 * chooseRez) the two must agree; at every planner decision (diagnostics onCandidates, both sides) the candidates' values
 * must agree bit for bit. A deal stops at its first difference (reported). The game is the same, so every Corp main
 * decision is timed on both trees (base first).
 * Step 0b (branch only, Corp look-ahead decisions, the meter decisionWork's unit): the decision's work (onWork), the ms
 * into the decision at which the meter first reached each of CAPS at a check point, and the largest single reply step.
 *
 *
 * CONTROL=nocap (bars 2 and 3, commit 2): `base` is this checkout's src with the cap patched to infinity (PLANNER.workCap),
 * both trees with the hooks, so the cap is the one difference. Bar 2: each deal's first difference is at or after its
 * first capped decision (the arm's). Bar 3: each game's Corp main time, its slowest decision, the decisions served from
 * plan memory (re-plans: control less arm), the cap's fires and the candidates they left unplayed, on both trees.
 *
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/archive/untangle/u1w-lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u1w-lockstep.ts -- POOL=batch,nrdb
 *   SHARD=0/256 CONTROL=nocap npx vite-node scripts/archive/untangle/u1w-lockstep.ts
 * Summed by scripts/archive/untangle/u1w-lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree } from '../../runner-rework/facts-trees';
import { type Patch, applyPatches, corpMain, dealsOf, key, readArgs } from '../../untangle/trees';

readArgs();
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u1w-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 150);
const BASE = process.env.BASE ?? '89c409a070438555b1a2a4df4fbbd513fedfcfbe';
const CAPS = (process.env.CAPS ?? '35000,85000,140000').split(',').map(Number);
const CONTROL = process.env.CONTROL ?? 'git';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const G = '(globalThis as any)';

const HOOKS: Patch[] = [
  ['ai/runnerReply.ts', '    over: meter => meter >= cap,', `    over: meter => (${G}.__u1wOver?.(meter), meter >= cap),`],
  ['ai/runnerReply.ts', '          const stepped = gr.step();', `          ${G}.__u1wS?.(0);\n          const stepped = gr.step();\n          ${G}.__u1wS?.(1);`],
  // A decision served from plan memory (bar 3's re-plans: a capped decision keeps no line)
  ['ai/turnPlanner.ts', '    memory.line.shift();', `    memory.line.shift();\n    ${G}.__u1wMem?.();`],
];
/** CONTROL=nocap: the cap off, nothing else. */
const NOCAP: Patch[] = [['ai/turnPlanner.ts', '  workCap: 85000,', '  workCap: Infinity,']];

function trees(): { base: string; branch: string } {
  rmSync(root, { recursive: true, force: true });
  const base = join(root, 'base');
  const branch = join(root, 'branch');
  mkdirSync(base, { recursive: true });
  mkdirSync(branch, { recursive: true });
  for (let tries = 0; CONTROL !== 'nocap'; tries++) {
    try {
      execSync(`git cat-file -e ${BASE}^{commit}`, { stdio: 'ignore' });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${BASE}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
  if (CONTROL === 'nocap') {
    cpSync('src', join(base, 'src'), { recursive: true });
    applyPatches(base, [...HOOKS, ...NOCAP], 'tree base (nocap)');
    cpSync('src', join(branch, 'src'), { recursive: true });
    applyPatches(branch, HOOKS, 'tree branch');
    return { base, branch };
  }
  execSync(`git archive ${BASE} src | tar -x -C ${base}`);
  cpSync('src', join(branch, 'src'), { recursive: true });
  applyPatches(branch, HOOKS, 'tree branch');
  return { base, branch };
}

// ------------------------------------------------------------------------------------------------ the branch's meter
let meterNow: () => number = () => 0;
type Dec = { t0: number; m0: number; fire: (number | null)[]; s0: number; stepMax: number; stepMaxMs: number; st: number; steps: number };
let D: Dec | null = null;
(globalThis as any).__u1wOver = (meter: number) => {
  if (!D) return;
  const t = Math.round(now() - D.t0);
  CAPS.forEach((c, i) => {
    if (D!.fire[i] === null && meter >= c) D!.fire[i] = t;
  });
};
(globalThis as any).__u1wS = (end: number) => {
  if (!D) return;
  if (!end) {
    D.s0 = meterNow();
    D.st = now();
    return;
  }
  const d = meterNow() - D.s0;
  D.steps++;
  if (d > D.stepMax) {
    D.stepMax = d;
    D.stepMaxMs = Math.round(now() - D.st);
  }
};

async function main() {
  const dirs = trees();
  const base = await loadTree('base', dirs.base);
  const branch = await loadTree('branch', dirs.branch);
  const imp = (dir: string, p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const diag = { base: await imp(dirs.base, 'ai/diagnostics.ts'), branch: await imp(dirs.branch, 'ai/diagnostics.ts') };
  const ev = await imp(dirs.branch, 'ai/evaluate.ts');
  const tr = await imp(dirs.branch, 'ai/walk/traversal.ts');
  const tp = await imp(dirs.branch, 'ai/turnPlanner.ts');
  meterNow = () => tp.WORK_UNIT.evaluate * ev.evalCalls.n + tp.WORK_UNIT.question * tr.walkWork.q + tp.WORK_UNIT.worth * tr.walkWork.w;
  const mine = dealsOf(POOLS, DEALS).filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, base: CONTROL === 'nocap' ? 'nocap' : BASE, caps: CAPS });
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
    type Rec = { step: number; side: string; what: string; a: string; vals?: string; ms?: number; main?: boolean; work?: number; capped?: boolean; skipped?: number; T?: number; dec?: Dec };
    const play = (name: 'base' | 'branch', t: any, limit: number): { recs: Rec[]; end: any } => {
      t.clear();
      const recs: Rec[] = [];
      const sink = diag[name].installDiagnostics();
      let cur: Rec | null = null;
      sink.onCandidates = (side: string, values: number[], actions: unknown[]) => {
        if (!cur) return;
        cur.vals = values.map(v => (Object.is(v, -0) ? '-0' : String(v))).join(',');
        // The candidates the cap left unplayed (M6)
        if (side === 'corp') cur.skipped = (actions?.length ?? values.length) - values.length;
      };
      let mem = 0;
      (globalThis as any).__u1wMem = () => mem++;
      sink.onWork = (work: number, capped: boolean) => {
        if (cur) {
          cur.work = work;
          cur.capped = capped;
        }
      };
      const agents = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
      const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c0, r0)), agents);
      let step = 0;
      const wrap = (agent: any, side: string, method: string) => {
        const f = agent[method]?.bind(agent);
        if (!f) return;
        agent[method] = (...a: any[]) => {
          const main = side === 'corp' && method === 'chooseAction' && corpMain(t.core, a[0]);
          const rec: Rec = { step, side, what: method, a: '', T: a[0]?.turnNumber };
          const outer = cur;
          cur = rec;
          if (main && name === 'branch') D = { t0: now(), m0: meterNow(), fire: CAPS.map(() => null), s0: 0, stepMax: 0, stepMaxMs: 0, st: 0, steps: 0 };
          const t0 = now();
          try {
            const r = f(...a);
            rec.a = key(r);
            return r;
          } finally {
            if (main) {
              rec.ms = Math.round((now() - t0) * 10) / 10;
              rec.main = true;
              if (D) rec.dec = D;
              D = null;
            }
            cur = outer;
            recs.push(rec);
          }
        };
      };
      wrap(agents.corp, 'corp', 'chooseAction');
      wrap(agents.corp, 'corp', 'chooseRez');
      wrap(agents.runner, 'runner', 'chooseAction');
      for (; step < Math.min(MAX_STEPS, limit) && !g.state.winner; step++) if (!g.step()) break;
      diag[name].installDiagnostics();
      (globalThis as any).__u1wMem = undefined;
      const mains = recs.filter(x => x.main);
      const time = { corpMs: Math.round(mains.reduce((s, x) => s + (x.ms ?? 0), 0)), maxMs: Math.round(Math.max(0, ...mains.map(x => x.ms ?? 0))), mains: mains.length, mem, capped: mains.filter(x => x.capped).length, skipped: mains.reduce((s, x) => s + (x.skipped ?? 0), 0), top: [...mains].sort((x, y) => (y.ms ?? 0) - (x.ms ?? 0)).slice(0, 3).map(x => [x.step, x.T, Math.round(x.ms ?? 0), x.capped ? 1 : 0]) };
      return { recs, end: { T: g.state.turnNumber, steps: step, winner: g.state.winner ?? null, score: [g.state.corp.score, g.state.runner.score] }, time };
    };
    try {
      const b = play('base', base, Infinity);
      const r = play('branch', branch, Infinity);
      let first: Record<string, unknown> | null = null;
      let vdiff = 0;
      const n = Math.min(b.recs.length, r.recs.length);
      for (let i = 0; i < n; i++) {
        const x = b.recs[i];
        const y = r.recs[i];
        if (x.step !== y.step || x.side !== y.side || x.what !== y.what || x.a !== y.a) {
          first = { i, step: x.step, side: x.side, what: x.what, base: x.a.slice(0, 160), branch: y.a.slice(0, 160) };
          break;
        }
        if ((x.vals ?? '') !== (y.vals ?? '')) {
          vdiff++;
          if (!first) first = { i, step: x.step, side: x.side, what: 'values', base: (x.vals ?? '').slice(0, 160), branch: (y.vals ?? '').slice(0, 160) };
        }
        if (y.main && y.dec)
          out({ kind: 'dec', pool, seed: d.seed, step: y.step, msBase: x.ms, msBranch: y.ms, work: y.work ?? null, capped: y.capped ?? null, fire: y.dec.fire, stepMax: Math.round(y.dec.stepMax), stepMaxMs: y.dec.stepMaxMs, steps: y.dec.steps });
      }
      if (!first && b.recs.length !== r.recs.length) first = { i: n, what: 'length', base: b.recs.length, branch: r.recs.length };
      // Bar 2: the arm's first capped decision (index in the records); a first difference before it is a fault
      const firstCapped = r.recs.findIndex(x => x.capped);
      // Every capped decision of the arm's game (bar 3; after the first difference the boards are the arm's own)
      for (const y of r.recs) if (y.main && y.capped) out({ kind: 'fire', pool, seed: d.seed, step: y.step, T: y.T, ms: y.ms, work: y.work ?? null, skipped: y.skipped ?? 0 });
      out({ kind: 'deal', pool, seed: d.seed, base: b.end, branch: r.end, decisions: n, first, vdiff, firstCapped, timeBase: b.time, timeBranch: r.time });
    } catch (e) {
      D = null;
      out({ kind: 'error', pool, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}
main().catch(e => {
  console.error(e);
  process.exit(1);
});
