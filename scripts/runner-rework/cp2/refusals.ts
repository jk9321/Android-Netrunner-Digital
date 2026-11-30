/**
 * R-C1 CP2 count 7 (brief r-c1/cp2/counts-brief.md, "Added 13:30Z"; Corp-side row F142, the refusal fallback): the
 * walk's refusals inside a run. Measurement only: src is read, never patched in play (a copy of it carries a hook).
 *
 * Two module graphs (RULE-SCRIPT-RULES):
 *   source  this checkout's src: plays the deals (the pools' Normal agents); never asked.
 *   eval    a copy of src whose runner/inRun.ts walkRunAction calls globals at each ask and each refusal (unset: nothing).
 *           At each deciding Runner in-run step of the source game (a run under way, no prompt open) a copy of the playing
 *           Runner is asked chooseAction (caller `deciding`); at each Corp main decision a copy of the playing Corp is
 *           asked chooseAction, whose look-ahead plays reply Runners (caller `reply`: every in-run ask inside it).
 * At each refusal (walkView.ts Refusal: midResolution, prompt, otherServer, past, over):
 *   real     two or more legal actions that differ (distinct JSON) against forced (one)
 *   differ   for a real choice (every one for `deciding`, every REPLY_EVERY-th for `reply`): runAction's pick (the
 *            fallback, runner/run.ts) against the walk's choice one step later: each distinct legal action simulated and
 *            the walk asked from the board it leaves (a run still under way; the best worth; actions whose board is
 *            refused again, or ends the run, are not priced). `unpriced` when no action's board could be asked.
 * Line (brief): refusals with a real choice that differs, over 1 per 10 games: a CP2 part.
 *
 *   ARGS="POOL=batch DEALS=1001" npx vite-node scripts/runner-rework/cp2/refusals.ts
 *   SHARD=0/256 ... -- POOL=batch,nrdb ; sum: node scripts/runner-rework/cp2/refusals-sum.mjs <dir>
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const RECORDS = (process.env.RECORDS ?? '45794820047,45800011213').split(',');
const REPLY_EVERY = Number(process.env.REPLY_EVERY ?? 4);
/** Every CORP_EVERY-th Corp main decision is asked on the eval copy (its replies counted). */
const CORP_EVERY = Number(process.env.CORP_EVERY ?? 1);
const SAMPLES = Number(process.env.SAMPLES ?? 6);
const MAX_ACTIONS = 12;
const root = process.env.TROOT ?? join(tmpdir(), `cp2-refusals-${shard}-${process.pid}`);
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];

let S: any;
let E: any;
const rows: Record<string, number> = {};
const bump = (k: string, n = 1) => void (rows[k] = (rows[k] ?? 0) + n);
const samples: unknown[] = [];
const kept: Record<string, number> = {};
const sample = (cls: string, x: Record<string, unknown>) => {
  if ((kept[cls] = (kept[cls] ?? 0) + 1) <= SAMPLES) samples.push({ cls, ...x });
};

const PATCHES: [string, string, string][] = [
  ['ai/runner/inRun.ts', "  note('asked');\n  const a = runLine(state, run.server, inRunOptions(state, memory, wary));\n  if (a.refused) {\n", "  note('asked');\n  (globalThis as any).__c7ask?.();\n  const a = runLine(state, run.server, inRunOptions(state, memory, wary));\n  if (a.refused) {\n    (globalThis as any).__c7?.(state, legal, a.refused, memory, wary);\n"],
];

function makeEval(): string {
  const dir = join(root, 'eval');
  mkdirSync(dir, { recursive: true });
  cpSync(resolve('src'), join(dir, 'src'), { recursive: true });
  for (const [f, at, to] of PATCHES) {
    const p = join(dir, 'src', f);
    const t = readFileSync(p, 'utf8');
    if (t.split(at).length !== 2) throw new Error(`patch does not match once in ${f}`);
    writeFileSync(p, t.replace(at, () => to));
  }
  return dir;
}
async function load(dir: string, files: string[]): Promise<any[]> {
  const mods: any[] = [];
  for (const p of files) mods.push(await import(/* @vite-ignore */ join(dir, 'src', p)));
  return mods;
}
const clearOf = (hv: any, ev: any, vm: any, iv: any) => () => {
  hv.clearHandCaches();
  ev.clearDamageThreats();
  vm.clearBuildTargets?.();
  iv.clearDeckShares?.();
  vm.valueLoops?.clear();
};
function copyFields(from: any, to: any) {
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (v === null || typeof v !== 'object') to[k] = v;
    else if (Array.isArray(v) || v instanceof Map || v instanceof Set || Object.getPrototypeOf(v) === Object.prototype) to[k] = structuredClone(v);
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone({ ...v }));
  }
  return to;
}

let who: 'deciding' | 'reply' = 'deciding';
let pool = '';
let seed = 0;
let replyRefusals = 0;
let busy = false;

/** The refusal hook (eval tree): kind, real or forced, and for real choices runAction's pick against the walk's next step. */
function onRefusal(state: any, legal: any[], kind: string, memory: any, wary: boolean) {
  if (busy) return; // the analysis below asks the walk itself; never counted twice
  const P = (k: string, n = 1) => bump(`${pool}:${who}:${k}`, n);
  P('refused');
  P(`refused:${kind}`);
  const distinct = [...new Map(legal.map(a => [JSON.stringify(a), a])).values()];
  const real = distinct.length >= 2;
  P(real ? `real:${kind}` : `forced:${kind}`);
  if (!real) return;
  sample(`real:${who}:${kind}`, { pool, seed, T: state.turnNumber, server: state.activeRun?.server, phase: state.activeRun?.phase, breached: !!state.activeRun?.breached, success: !!state.activeRun?.isSuccessful, actions: distinct.map(a => `${a.type}${a.cardInstanceId ? ':' + a.cardInstanceId : ''}`) });
  if (who === 'reply' && replyRefusals++ % REPLY_EVERY !== 0) return;
  P(`judged:${kind}`);
  busy = true;
  try {
    const fallback = E.run.runAction(state, legal) ?? legal[0];
    let best: { a: any; w: number } | null = null;
    let priced = 0;
    for (const a of distinct.slice(0, MAX_ACTIONS)) {
      const next = E.prompts.simulate(state, a);
      if (!next?.activeRun || next.winner) continue;
      const ask = E.runLine.runLine(next, next.activeRun.server, E.inRun.inRunOptions(next, memory, wary), { line: false });
      if (ask.refused || !Number.isFinite(ask.worth)) continue;
      priced++;
      if (!best || ask.worth > best.w) best = { a, w: ask.worth };
    }
    if (!best) {
      P(`unpriced:${kind}`);
      return;
    }
    const same = JSON.stringify(best.a) === JSON.stringify(fallback);
    P(same ? `same:${kind}` : `differ:${kind}`);
    if (!same) sample(`differ:${who}:${kind}`, { pool, seed, T: state.turnNumber, server: state.activeRun?.server, phase: state.activeRun?.phase, fallback: fallback?.type, walk: best.a.type, priced, of: distinct.length });
  } catch (e) {
    P('judgeError');
    if ((kept.judgeError = (kept.judgeError ?? 0) + 1) <= 3) out({ kind: 'judgeError', pool, seed, error: (e as Error).stack?.slice(0, 400) });
  } finally {
    busy = false;
  }
}

const runnerInRun = (s: any) => !s.winner && !!s.activeRun && S.core.actingSide(s) === 'runner' && !S.core.activePrompt(s);
const corpMain = (s: any) => !s.winner && S.core.actingSide(s) === 'corp' && s.activePlayer === 'corp' && !s.activeRun && !S.core.activePrompt(s) && (!s.priority || s.priority.holder === s.activePlayer);

function playDeal(p: string, d: Deal) {
  pool = p;
  seed = d.seed;
  S.clear();
  E.clear();
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found`);
  const agents = { runner: S.createAgent('runner', 'normal'), corp: S.createAgent('corp', 'normal') };
  const g = new S.GameRunner(S.core.createInitialGameState(S.decks.deckGameSetup(d.seed, c, r)), agents);
  bump(`${p}:games`);
  const before0 = { ...rows };
  let corpN = 0;
  for (let i = 0; i < MAX_STEPS && !g.state.winner; i++) {
    const s = g.state;
    const ask = runnerInRun(s) ? 'deciding' : corpMain(s) && corpN++ % CORP_EVERY === 0 ? 'reply' : null;
    if (!g.step()) break;
    if (!ask) continue;
    who = ask;
    try {
      E.clear();
      const agent = copyFields(ask === 'deciding' ? agents.runner : agents.corp, E.createAgent(ask === 'deciding' ? 'runner' : 'corp', 'normal'));
      if (ask === 'deciding') bump(`${p}:deciding:steps`);
      else bump(`${p}:reply:corpDecisions`);
      agent.chooseAction(structuredClone(s));
    } catch (e) {
      bump(`${p}:${ask}:askError`);
      if ((kept.askError = (kept.askError ?? 0) + 1) <= 3) out({ kind: 'askError', pool: p, seed: d.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  const delta = Object.fromEntries(Object.entries(rows).map(([k, v]) => [k, v - (before0[k] ?? 0)]).filter(([, v]) => v));
  out({ kind: 'deal', pool: p, seed: d.seed, T: g.state.turnNumber, rows: delta });
}

async function main() {
  const t0 = Date.now();
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  {
    const [ai, po, core, decks, hv, ev, vm, iv] = await load(process.cwd(), ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts']);
    S = { createAgent: ai.createAgent, GameRunner: po.GameRunner, core, decks, clear: clearOf(hv, ev, vm, iv) };
  }
  {
    const dir = makeEval();
    const [ai, hv, ev, vm, iv, run, prompts, runLine, inRun] = await load(dir, ['ai/index.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/run.ts', 'ai/prompts.ts', 'ai/runner/runLine.ts', 'ai/runner/inRun.ts']);
    E = { createAgent: ai.createAgent, run, prompts, runLine, inRun, clear: clearOf(hv, ev, vm, iv) };
  }
  (globalThis as any).__c7ask = () => {
    if (!busy) bump(`${pool}:${who}:asked`);
  };
  (globalThis as any).__c7 = onRefusal;
  const sources: { pool: string; d: Deal }[] = [];
  for (const p of POOLS) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/runner-rework/b4/deals-${RECORDS[p === 'batch' ? 0 : 1]}.json`, 'utf8'));
    for (const d of recs) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool: p, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, sources: mine.length });
  for (const src of mine) {
    try {
      playDeal(src.pool, src.d);
    } catch (e) {
      out({ kind: 'error', pool: src.pool, seed: src.d.seed, error: (e as Error).stack?.slice(0, 600) });
    }
  }
  out({ kind: 'done', shard, rows, samples, seconds: Math.round((Date.now() - t0) / 1000) });
  rmSync(root, { recursive: true, force: true });
}
main();
