/**
 * Untangle U1c, commit 1's bars (brief netrunner-ai/untangle/briefs/u1c-reply-reads-walk.md rev 1, item 8 and bars 1(b),
 * 1(e); written out in netrunner-ai/untangle/u1c/bars.md before any run). Measurement only: trees by text patch on
 * scratch copies, no switch in src.
 *
 * Trees (each its own module graph, facts-trees.ts loadTree):
 *   src  the base's src (BASE, git archive): plays each deal by GameRunner and is never asked (RULE-SCRIPT-RULES)
 *   B    the base again (beta's tip: the reply on B+), asked
 *   ctl  the base again: the time control, and a check (ctl's pick equals B's on every board)
 *   C    this checkout's src (the branch), asked and timed
 *   Ct   this checkout's src again, with the one-Runner twin on (gate (i)); its pick must equal C's
 * Every tree carries the same passive hooks in runnerReply.ts (a sample begun, a step, a sample ended), so they cost the
 * trees alike.
 *
 * At a seeded sample of the playing Corp's main decisions (EVERY), each tree's Normal Corp is asked on a copy of the board
 * (its own fields copied from the playing Corp's), the trees in a seeded order per board, and per ask are recorded: the
 * pick, ms, the reply samples played, samples that hit the reply's step cap (REPLY.maxSteps: a loop), the in-run readers'
 * asks, refusals, gaps and deep fallbacks (runner/inRun.ts inRunStats), runner/run.ts runAction's asks (the old in-run
 * path: B+'s fenced runs, and every tree's refusal fallback, F142), the AI catches' swallowed throws (stepCounts.ts) and a
 * throw from the ask itself.
 *
 * Gate (i), the one-Runner twin (Ct only): at every decision of a reply sample's Runner (chooseAction, chooseOffTurn;
 * ranking, in-run and prompt), a planner-off deciding Runner made from a deep copy of the reply Runner's fields taken
 * before it decides (its kind set to 'deciding') is asked on the same board after it; any difference is a line `twin`.
 *
 * Bar 1(b), the Corp-side trace (W2 bar 11's form): where C's pick differs from B's, on the src tree the board with each
 * pick played, then both games on by copies of the playing agents to the end of the Runner's next turn, read by the
 * Corp's leaf (evaluate as the Corp), and every RESULT_EVERY-th also to the game's end (Corp win 1, else 0).
 *
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/u1c-reply.ts -- BASE=<full sha> POOL=batch,nrdb EVERY=4 RESULT_EVERY=2
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=300 EVERY=4" npx vite-node scripts/archive/untangle/u1c-reply.ts
 * Summed by scripts/archive/untangle/u1c-reply-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full 40-char sha> (git fetch --depth 1 refuses a short one)');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/u1c-reply', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const EVERY = Number(process.env.EVERY ?? 4);
const RESULT_EVERY = Number(process.env.RESULT_EVERY ?? 2);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const CONT = process.env.CONT !== '0';
const TWIN = process.env.TWIN !== '0';
const RECORDS: Record<string, string> = { batch: '45794820047', nrdb: '45800011213' };
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const key = (a: unknown) => JSON.stringify(a ?? null);
const G = globalThis as any;
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
type Patch = [file: string, at: string, to: string];

// ------------------------------------------------------------------------------------------------ trees
const HOOKS: Patch[] = [
  ['ai/runnerReply.ts', '      let runnerTurn = false;', '      let runnerTurn = false;\n      (globalThis as any).__u1c?.sample?.();'],
  ['ai/runnerReply.ts', '          if (!gr.step()) break;', '          (globalThis as any).__u1c?.step?.();\n          if (!gr.step()) break;'],
  ['ai/runnerReply.ts', '      values.push(value);', '      values.push(value);\n      (globalThis as any).__u1c?.sampleEnd?.();'],
  // runner/run.ts runAction asked (the old in-run path: the fenced path's on B+, the walk's refusal fallback, F142)
  ['ai/runner/run.ts', 'export function runAction(state: GameState, legal: GameAction[]): GameAction | undefined {', 'export function runAction(state: GameState, legal: GameAction[]): GameAction | undefined {\n  (globalThis as any).__u1c?.runAction?.();'],
];
function baseSrc(): string {
  for (let tries = 0; ; tries++) {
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
  const dir = join(root, 'basesrc');
  if (!existsSync(join(dir, 'src'))) {
    mkdirSync(dir, { recursive: true });
    execSync(`git archive ${BASE} src | tar -x -C ${dir}`);
  }
  return join(dir, 'src');
}
function makeTree(name: string, from: string): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(from, join(dir, 'src'), { recursive: true });
  for (const [f, at, to] of HOOKS) {
    const path = join(dir, 'src', f);
    const text = readFileSync(path, 'utf8');
    if (text.split(at).length !== 2) throw new Error(`tree ${name}: a hook does not match once in ${f}: ${at}`);
    writeFileSync(path, text.replace(at, () => to));
  }
  return dir;
}
type Extra = { inRun: any; swallowed: any; REPLY: any; Runner: any };
async function extras(dir: string): Promise<Extra> {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const inRun = await m('ai/runner/inRun.ts');
  const steps = await m('ai/stepCounts.ts');
  const reply = await m('ai/runnerReply.ts');
  const runner = await m('ai/runnerAI.ts');
  return { inRun: inRun.inRunStats, swallowed: steps.swallowed, REPLY: reply.REPLY, Runner: runner.HeuristicRunnerAI };
}

// ------------------------------------------------------------------------------------------------ the twin (gate (i))
/** A deep copy keeping each object's prototype (the agent's guard, Maps, the line holder). */
function cloneDeep<T>(v: T, seen = new Map<any, any>()): T {
  if (v === null || typeof v !== 'object') return v;
  if (seen.has(v)) return seen.get(v);
  if (v instanceof Map) {
    const m = new Map();
    seen.set(v, m);
    for (const [k, x] of v) m.set(cloneDeep(k, seen), cloneDeep(x, seen));
    return m as T;
  }
  if (v instanceof Set) {
    const s = new Set();
    seen.set(v, s);
    for (const x of v) s.add(cloneDeep(x, seen));
    return s as T;
  }
  if (Array.isArray(v)) {
    const a: any[] = [];
    seen.set(v, a);
    for (const x of v) a.push(cloneDeep(x, seen));
    return a as T;
  }
  const o = Object.create(Object.getPrototypeOf(v));
  seen.set(v, o);
  for (const k of Object.keys(v as object)) o[k] = cloneDeep((v as any)[k], seen);
  return o;
}
// `inSample`: inside a reply sample (runnerReply.ts's hooks). U1c commit 2b deleted the caller kind, so on a tree without
// it the reply Runner is the one deciding inside a sample, and its twin is a deep copy of it (one class, no kind field, no
// frame field: the twin then checks that the reply Runner's pick is a function of its copied fields and the board)
const twinStats = { on: false, inSample: false, inTwin: false, asked: 0, by: {} as Record<string, number>, diffs: [] as any[] };
const kindOf = (core: any, s: GameState) => (core.activePrompt(s) ? 'prompt' : s.activeRun ? 'run' : 'main');
function installTwin(t: Tree, Runner: any) {
  const proto = Runner.prototype;
  for (const method of ['chooseAction', 'chooseOffTurn'] as const) {
    const orig = proto[method];
    proto[method] = function (this: any, state: GameState) {
      const reply = this.caller === 'reply' || (this.caller === undefined && twinStats.inSample);
      if (!twinStats.on || !reply || twinStats.inTwin) return orig.call(this, state);
      const before = cloneDeep(this);
      const a = orig.call(this, state);
      const twin = this.caller === undefined ? before : Object.assign(before, { caller: 'deciding' });
      let b: unknown;
      twinStats.inTwin = true;
      try {
        b = orig.call(twin, state);
      } catch (e) {
        b = { thrown: String(e) };
      } finally {
        twinStats.inTwin = false;
      }
      const kind = method === 'chooseOffTurn' ? 'off' : kindOf(t.core, state);
      twinStats.asked++;
      twinStats.by[kind] = (twinStats.by[kind] ?? 0) + 1;
      if (key(a) !== key(b)) twinStats.diffs.push({ kind, turn: state.turnNumber, reply: a, deciding: b });
      return a;
    };
  }
}

// ------------------------------------------------------------------------------------------------ asks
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
function agendaKind(core: any, s: any): 'installed' | 'hq' | 'neither' {
  const isAgenda = (c: any) => core.cardDef(c).type_code === 'agenda';
  if (Object.values(s.corp.servers).some((v: any) => v.root.some(isAgenda))) return 'installed';
  return s.corp.hq.some(isAgenda) ? 'hq' : 'neither';
}
const corpMain = (core: any, s: any): boolean => !s.winner && core.actingSide(s) === 'corp' && s.activePlayer === 'corp' && !s.activeRun && !core.activePrompt(s) && !s.turnStep;

type AskOut = { pick: string; action: GameAction | null; ms: number; samples: number; capped: number; steps: number; runAction: number; asked: number; refused: number; gaps: number; deep: number; swallowed: number; error?: string };
function ask(t: Tree, x: Extra, s: GameState, corp: any): AskOut {
  const st = { samples: 0, capped: 0, steps: 0, cur: 0, runAction: 0 };
  G.__u1c = {
    sample: () => {
      st.samples++;
      st.cur = 0;
      twinStats.inSample = true;
    },
    step: () => {
      st.steps++;
      st.cur++;
    },
    sampleEnd: () => {
      if (st.cur >= x.REPLY.maxSteps) st.capped++;
      twinStats.inSample = false;
    },
    runAction: () => void st.runAction++,
  };
  const r0 = { ...x.inRun };
  x.inRun.on = true;
  x.swallowed.on = true;
  const sw0 = x.swallowed.failures.length;
  const agent = agentLike(t, 'corp', corp);
  const board = structuredClone(s);
  let action: GameAction | null = null;
  let error: string | undefined;
  const t0 = performance.now();
  try {
    action = agent.chooseAction(board);
  } catch (e) {
    error = String(e).slice(0, 300);
  }
  const ms = performance.now() - t0;
  G.__u1c = undefined;
  x.inRun.on = false;
  const swallowed = x.swallowed.failures.length - sw0;
  if (swallowed) out({ kind: 'swallowed', tree: t.name, failures: x.swallowed.failures.slice(sw0, sw0 + 5) });
  x.swallowed.failures.length = 0;
  const d = (k: string) => x.inRun[k] - r0[k];
  return { pick: key(action), action, ms: Math.round(ms), samples: st.samples, capped: st.capped, steps: st.steps, runAction: st.runAction, asked: d('asked'), refused: d('refused'), gaps: d('gaps'), deep: d('deep'), swallowed, ...(error ? { error } : {}) };
}

/** From `s`, `first` played, then copies of the playing agents to the end of the Runner's next turn (and to the game's end with `full`). */
function continuation(t: Tree, s: GameState, first: GameAction, agents: { corp: any; runner: any }, full: boolean): { leaf: number; result?: number; steps: number } {
  const T0 = s.turnNumber;
  const g = new t.GameRunner(t.core.executeAction(structuredClone(s), first), { corp: agentLike(t, 'corp', agents.corp), runner: agentLike(t, 'runner', agents.runner) });
  let steps = 0;
  while (steps < 3000 && !g.state.winner && g.state.turnNumber === T0 && g.step()) steps++;
  const v = g.state.winner ? (g.state.winner === 'corp' ? 1e3 : -1e3) : leaf(t, g.state);
  if (!full) return { leaf: Math.round(v * 100) / 100, steps };
  while (steps < MAX_STEPS && !g.state.winner && g.step()) steps++;
  return { leaf: Math.round(v * 100) / 100, result: g.state.winner === 'corp' ? 1 : 0, steps };
}

async function main() {
  const from = baseSrc();
  const names = ['B', 'ctl', 'C', 'Ct'] as const;
  const src = await loadTree('src', makeTree('src', from));
  const trees = {} as Record<(typeof names)[number], Tree>;
  const x = {} as Record<(typeof names)[number], Extra>;
  for (const n of names) {
    const dir = makeTree(n, n === 'C' || n === 'Ct' ? 'src' : from);
    trees[n] = await loadTree(n, dir);
    x[n] = await extras(dir);
  }
  installTwin(trees.Ct, x.Ct.Runner);
  const pools: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[pool]}.json`, 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) pools.push({ pool, d });
  }
  const mine = pools.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length, base: BASE, twin: TWIN, rss: Math.round(process.memoryUsage().rss / 1e6) });
  let contN = 0;
  for (const { pool, d } of mine) {
    if ((Date.now() - started) / 60000 > MAX_MIN) {
      out({ kind: 'cut', pool, seed: d.seed });
      continue;
    }
    try {
      src.clear();
      const c = DECK_POOL.find(z => z.side === 'corp' && z.name === d.corpDeck);
      const r = DECK_POOL.find(z => z.side === 'runner' && z.name === d.runnerDeck);
      if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
      const agents = { corp: src.createAgent('corp', 'normal'), runner: src.createAgent('runner', 'normal') };
      const g = new src.GameRunner(src.core.createInitialGameState(src.decks.deckGameSetup(d.seed, c, r)), agents);
      let boards = 0;
      let late = false;
      for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
        const s: GameState = g.state;
        let asked: Record<string, AskOut> | null = null;
        if (!late && corpMain(src.core, s) && (d.seed * 31 + i) % EVERY === 0) {
          if ((Date.now() - started) / 60000 > MAX_MIN) late = true;
          asked = {};
          const order = [...names];
          for (let j = order.length - 1; j > 0; j--) {
            const k = (d.seed * 7 + i * 13 + j * 31) % (j + 1);
            [order[j], order[k]] = [order[k], order[j]];
          }
          for (const n of order) {
            twinStats.on = n === 'Ct' && TWIN;
            const t0 = twinStats.diffs.length;
            const a0 = twinStats.asked;
            asked[n] = ask(trees[n], x[n], s, agents.corp);
            twinStats.on = false;
            if (n === 'Ct') {
              (asked[n] as any).twinAsked = twinStats.asked - a0;
              (asked[n] as any).twinDiffs = twinStats.diffs.length - t0;
              for (const diff of twinStats.diffs.slice(t0, t0 + 3)) out({ kind: 'twin', pool, seed: d.seed, step: i, ...diff });
            }
          }
          boards++;
        }
        if (!g.step()) break;
        if (asked) {
          const played = key(g.last);
          const rec: any = { kind: 'board', pool, seed: d.seed, step: i, turn: s.turnNumber, agenda: agendaKind(src.core, s), played, copyOk: asked.B.pick === played };
          for (const n of names) rec[n] = { ...asked[n], action: undefined };
          rec.moved = asked.C.pick !== asked.B.pick;
          if (CONT && rec.moved && asked.B.action && asked.C.action) {
            const full = contN++ % RESULT_EVERY === 0;
            try {
              rec.cont = { full, B: continuation(src, s, asked.B.action, agents, full), C: continuation(src, s, asked.C.action, agents, full) };
            } catch (e) {
              rec.cont = { error: String(e).slice(0, 300) };
            }
          }
          out(rec);
        }
      }
      out({ kind: 'deal', pool, seed: d.seed, boards, winner: g.state.winner, turns: g.state.turnNumber });
    } catch (e) {
      out({ kind: 'error', pool, seed: d.seed, error: String((e as Error)?.stack ?? e).slice(0, 600) });
    }
  }
  out({ kind: 'end', shard, min: Math.round((Date.now() - started) / 600) / 100 });
}
main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  },
);
