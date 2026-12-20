/**
 * Level-up step 1, milestone 0 (plan https://claude.ai/artifact/3YKUz7bT49kghcBc9T1xM4 rev 3, "What milestone 0 measures";
 * red team adversarial/2026-12-10-levelup-step1/findings.md, "What M0 must measure"): where decision time goes, per side
 * and per deck. Measurement only: no line of play changes.
 *
 * Two trees, both copies of this checkout's src:
 *  - `m0`: patched with timers, counters and hooks (each patch must match exactly once). It plays the measured games.
 *  - `plain`: unchanged. It plays the control arm (the same deals, only each top-level decision timed), so the
 *    instrumentation's own cost is known and the two arms' games are checked to be the same game (RULE-SCRIPT-RULES).
 *    Between control deals it also runs the probes (below), never while a control game is in play.
 *
 * Read per deal (one JSON line each, summed by scripts/levelup-m0/sum.mjs):
 *  1. Every top-level decision timed by side and kind (main, prompt, run, rez, off); the look-ahead's share; per side the
 *     look-ahead work per game (decisionWork's unit) and the share of planner decisions followed from the plan memory.
 *  2. Inclusive and self time of the named functions, by region (the chain of named regions open: planTurn, playLine,
 *     replySampled, isLegalAction, ...), every structuredClone by call site, the engine's own copy (copyPlain).
 *  3. Probes, every PROBE_EVERY-th look-ahead decision, in the plain tree on the line ends the m0 tree's planner played:
 *     the Runner's lines: one rule-Corp turn each (what a Runner-side Corp reply would cost, F2); the Corp's lines: one
 *     Runner reply sample each (replySampled, one deal), on the same tree, so the two read against each other.
 *  4. Which question decided each main-phase click (Corp Q1, Q3, Q4/Q5, Q6, tagFirst, look-ahead, ranking; Runner
 *     counted slot, look-ahead, ranking), F7.
 *  5. Cache hits and misses: builtBoard, the value memo, isLegalAction's legality cache, the Corp and Runner decision views.
 *  6. Each look-ahead decision's ms with the meter's parts (evaluate calls, walk questions, end-board worths) and the
 *     unmetered ones (engine steps, builtBoard misses, slow copies, legality misses, reply samples), for the fit.
 *  9. Each planner decision's candidate values (their spread across lines) and each reply call's sample values.
 * The slowest decisions of each deal with their breakdown.
 *
 *   ARGS="POOL=batch GAMES=1" SHARD=0/256 npx vite-node scripts/levelup-m0/profile.ts
 *   POOL: batch (the shipped decks, as corp-losses plays them), std (STANDARD_POOL_DECKS), nrdb (NRDB + identity decks);
 *   comma-separated for several. GAMES per pairing (default 1), SEED_BASE (default 1000, corp-losses' seeds),
 *   CONTROL_EVERY (default 2: every 2nd deal also plays the control arm; 0 none), PROBE_EVERY (default 4; 0 none),
 *   MAX_STEPS (default 6000), MAX_MS (a shard's wall budget), DEALS=seed,seed (only those), DECK=<deck id substring>.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import type { GameState } from '../../src/core';
import type { DeckList } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/levelup-m0', String(shard));
const POOLS = (process.env.POOL ?? 'batch').split(',');
const GAMES = Number(process.env.GAMES ?? 1);
const SEED_BASE = Number(process.env.SEED_BASE ?? 1000);
const CONTROL_EVERY = Number(process.env.CONTROL_EVERY ?? 2);
const PROBE_EVERY = Number(process.env.PROBE_EVERY ?? 4);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MS = Number(process.env.MAX_MS ?? Infinity);
const ONLY = (process.env.DEALS ?? '').split(',').filter(Boolean).map(Number);
const DECK = process.env.DECK ?? '';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const now = () => performance.now();
const r1 = (x: number) => Math.round(x * 10) / 10;

// ------------------------------------------------------------------------------------------------ the m0 tree's patches
type Patch = [file: string, at: string, to: string];
const G = '(globalThis as any)';
/** Functions timed by name: [file, name] (a function declaration). */
const TIMED: [string, string][] = [
  ['core/engine/gameEngine.ts', 'executeAction'],
  ['core/engine/gameEngine.ts', 'isLegalAction'],
  ['core/engine/gameEngine.ts', 'trialRun'],
  ['core/engine/legalActions.ts', 'getLegalActions'],
  ['ai/boards.ts', 'builtBoard'],
  ['ai/evaluate.ts', 'evaluate'],
  ['ai/turnPlanner.ts', 'planTurn'],
  ['ai/turnPlanner.ts', 'playLine'],
  ['ai/turnPlanner.ts', 'discardStep'],
  ['ai/turnPlanner.ts', 'corpDecisionView'],
  ['ai/turnPlanner.ts', 'runnerDecisionView'],
  ['ai/runnerReply.ts', 'replySampled'],
  ['ai/runnerReply.ts', 'guessHidden'],
  ['ai/runnerReply.ts', 'guessRunnerView'],
  ['ai/winNow.ts', 'winNowAction'],
  ['ai/winNow.ts', 'scoreNowPlan'],
  ['ai/incomeLine.ts', 'moneyPick'],
  ['ai/corp/core.ts', 'lineAsk'],
  ['ai/corp/placement.ts', 'scoreInTwoPick'],
  ['ai/corp/placement.ts', 'lineStep'],
  ['ai/corp/candidates.ts', 'corpCandidates'],
  ['ai/corp/rez.ts', 'decideRez'],
  ['ai/corp/hold.ts', 'serverHold'],
  ['ai/prompts.ts', 'answerPrompt'],
  ['ai/prompts.ts', 'archivesRuleAnswers'],
  ['ai/runner/inRun.ts', 'walkPromptStep'],
  ['ai/runner/inRun.ts', 'walkRunAction'],
  ['ai/runner/inRun.ts', 'holdRunLine'],
  ['ai/runner/read.ts', 'runOutcome'],
  ['ai/runner/read.ts', 'rankRunRows'],
];
/** Class methods timed: [file, header as written (unique), timer name]. */
const METHODS: [string, string, string][] = [
  ['ai/runnerAI.ts', `  rankMainActions(state: GameState, legal = getLegalActions(state, 'runner')): ScoredAction[] {`, 'rankRunner'],
  ['ai/corpAI.ts', `  rankMainActions(state: GameState, legal = getLegalActions(state, 'corp'), held: CorpMemory['heldLine'] = this.memory.heldLine): ScoredAction[] {`, 'rankCorp'],
];
/** The regions a self time is filed under (the chain of these names open when it was spent). */
const REGIONS = new Set(['planTurn', 'playLine', 'replySampled', 'isLegalAction', 'winNowAction', 'scoreNowPlan', 'answerPrompt', 'serverHold', 'runOutcome', 'rankRunner', 'rankCorp', 'moneyPick', 'decideRez', 'walkPromptStep', 'walkRunAction', 'holdRunLine', 'discardStep', 'corpDecisionView', 'runnerDecisionView']);

const OTHER: Patch[] = [
  // The engine's own fast copy, timed as engineCopy
  ['core/engine/gameEngine.ts', `const state: GameState = { ...(copyPlain(rest) as typeof rest),`, `const state: GameState = { ...((${G}.__m0T ? ${G}.__m0T('engineCopy', copyPlain, [rest]) : copyPlain(rest)) as typeof rest),`],
  // The legality cache
  ['core/engine/gameEngine.ts', `  if (cached !== undefined) return cached;`, `  if (cached !== undefined) {\n    ${G}.__m0C?.('legal.hit');\n    return cached;\n  }\n  ${G}.__m0C?.('legal.miss');`],
  // The value memo
  ['ai/valueModel.ts', `  if (entry.values.has(key)) {`, `  if (entry.values.has(key)) {\n    ${G}.__m0C?.('memo.hit');`],
  ['ai/valueModel.ts', `  const value = work();\n  entry.values.set(key, value);`, `  ${G}.__m0C?.('memo.miss');\n  const value = work();\n  entry.values.set(key, value);`],
  // The decision views
  ['ai/turnPlanner.ts', `  const kept = runnerViews.get(state);\n  if (kept?.sig === sig) return kept.view;`, `  const kept = runnerViews.get(state);\n  ${G}.__m0C?.(kept?.sig === sig ? 'runnerView.hit' : 'runnerView.miss');\n  if (kept?.sig === sig) return kept.view;`],
  ['ai/turnPlanner.ts', `  const kept = corpViews.get(state);\n  if (kept?.sig === sig) return kept.view;`, `  const kept = corpViews.get(state);\n  ${G}.__m0C?.(kept?.sig === sig ? 'corpView.hit' : 'corpView.miss');\n  if (kept?.sig === sig) return kept.view;`],
  // The plan memory followed, and a planner decision with one candidate or no clicks
  ['ai/turnPlanner.ts', `    memory.line.shift();\n    return next.action;`, `    memory.line.shift();\n    ${G}.__m0P?.('followed', side);\n    return next.action;`],
  ['ai/turnPlanner.ts', `  if (candidates.length <= 1 || clicksOf(state, side) <= 0) return null;`, `  if (candidates.length <= 1 || clicksOf(state, side) <= 0) {\n    ${G}.__m0P?.('trivial', side);\n    return null;\n  }\n  ${G}.__m0P?.('searched', side, candidates.length);`],
  // The line ends a decision's playouts reach (the probes start from them)
  ['ai/turnPlanner.ts', `      const played = playLine(root, side, c.action, ai, line, ends, 'rule', runnerStop);`, `      const played = playLine(root, side, c.action, ai, line, ends, 'rule', runnerStop);\n      ${G}.__m0L?.(side, played?.state ?? null);`],
  // Each line's reply sample values, once the budget is done (item 9: the spread within a line and across lines)
  ['ai/turnPlanner.ts', `    const replied = rounds ? rounds.close() : [];`, `    const replied = rounds ? rounds.close() : [];\n    ${G}.__m0R?.(replied.map(r => r.values));`],
  // Which question decided the Corp's click (corp/core.ts decideIn)
  ['ai/corp/core.ts', `    if (win) return { action: win, note: true };`, `    if (win) {\n      ${G}.__m0Q?.('corp', { q: 'Q1' });\n      return { action: win, note: true };\n    }`],
  ['ai/corp/core.ts', `    return { action: first, note: true };\n  }\n  // Q0. A prompt`, `    ${G}.__m0Q?.('corp', { q: 'Q3prompt' });\n    return { action: first, note: true };\n  }\n  // Q0. A prompt`],
  ['ai/corp/core.ts', `    if (!lineFirst && plan().corpDebts.tagFirst && ranked[0]?.action.type === 'TRASH_RESOURCE' && ranked[0].tagFirst) chosen = ranked[0].action;\n    return chosen;`, `    const __tag = !lineFirst && plan().corpDebts.tagFirst && ranked[0]?.action.type === 'TRASH_RESOURCE' && ranked[0].tagFirst;\n    if (__tag) chosen = ranked[0].action;\n    ${G}.__m0Q?.('corp', { q: 'choose', decided, turnStart, lineFirst: !!lineFirst, money: !!money && money !== planned, planned: !!planned, tag: !!__tag && chosen !== planned, chosen });\n    return chosen;`],
  ['ai/corp/core.ts', `    let picked = choose(true, null);\n    if (!keepsScore(view, picked, score)) picked = score.first;`, `    let picked = choose(true, null);\n    const __keeps = keepsScore(view, picked, score);\n    if (!__keeps) picked = score.first;\n    ${G}.__m0Q?.('corp', { q: 'Q3', keeps: __keeps });`],
  // The Runner's (runner/core.ts decide)
  ['ai/runner/core.ts', `  if (full) {\n    if (ctx.noteCounted)`, `  if (full) {\n    ${G}.__m0Q?.('runner', { q: 'counted' });\n    if (ctx.noteCounted)`],
  ['ai/runner/core.ts', `  const pick = ctx.lookahead?.(state, ranked) ?? {`, `  const __la = ctx.lookahead?.(state, ranked);\n  ${G}.__m0Q?.('runner', { q: 'choose', planned: !!__la });\n  const pick = __la ?? {`],
];

const read = (dir: string, f: string) => readFileSync(join(dir, 'src', f), 'utf8');
const write = (dir: string, f: string, t: string) => writeFileSync(join(dir, 'src', f), t);
function patchOnce(text: string, at: string, to: string, f: string): string {
  if (text.split(at).length !== 2) throw new Error(`a patch does not match once in ${f}: ${at.slice(0, 90)}`);
  return text.replace(at, () => to);
}

function applyPatches(dir: string) {
  for (const [f, at, to] of OTHER) write(dir, f, patchOnce(read(dir, f), at, to, f));
  for (const [f, name] of TIMED) {
    const text = read(dir, f);
    const re = new RegExp(`^(export )?function ${name}(<[^>(]*>)?\\(`, 'gm');
    const hits = text.match(re) ?? [];
    if (hits.length !== 1) throw new Error(`timer ${name}: ${hits.length} definitions in ${f}`);
    const exported = hits[0].startsWith('export ');
    const renamed = text.replace(re, m => m.replace(` ${name}`, ` __${name}`));
    write(dir, f, `${renamed}\n${exported ? 'export ' : ''}function ${name}(...a: any[]): any {\n  const w = ${G}.__m0T;\n  return w ? w('${name}', __${name}, a) : (__${name} as any)(...a);\n}\n`);
  }
  for (const [f, header, name] of METHODS) {
    const text = read(dir, f);
    const inner = header.replace('  rankMainActions(', '  __rankMainActions(');
    const wrapper = `  rankMainActions(...a: any[]): any {\n    const w = ${G}.__m0T;\n    return w ? w('${name}', (...b: any[]) => (this as any).__rankMainActions(...b), a) : (this as any).__rankMainActions(...a);\n  }\n${inner}`;
    write(dir, f, patchOnce(text, header, wrapper, f));
  }
  // Every structuredClone in src, timed by its site (file:line), as clone:<site>
  const walk = (d: string): string[] => readdirSync(d).flatMap(n => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : n.endsWith('.ts') && !n.endsWith('.test.ts') ? [join(d, n)] : []));
  for (const path of walk(join(dir, 'src'))) {
    const text = readFileSync(path, 'utf8');
    if (!text.includes('structuredClone(')) continue;
    const rel = relative(join(dir, 'src'), path).replace(/\.ts$/, '');
    const lines = text.split('\n').map((line, i) => (line.trim().startsWith('*') || line.trim().startsWith('//') ? line : line.replace(/structuredClone\(/g, `${G}.__m0SC('${rel}:${i + 1}', `)));
    writeFileSync(path, lines.join('\n'));
  }
}

function makeTree(name: string, patched: boolean): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  if (patched) applyPatches(dir);
  return dir;
}

// ------------------------------------------------------------------------------------------------ the counters
type Frame = { name: string; t0: number; child: number; region: string };
type Kind = string;
const S = {
  on: false,
  kind: '' as Kind,
  stack: [] as Frame[],
  depth: {} as Record<string, number>,
  /** inclusive [ms, outermost calls, all calls] by kind and name */
  incl: {} as Record<Kind, Record<string, number[]>>,
  /** self ms by kind and `region|name` */
  self: {} as Record<Kind, Record<string, number>>,
  cnt: {} as Record<string, number>,
  /** this decision's inclusive ms by name */
  dec: {} as Record<string, number>,
};
const bump = (o: Record<string, number>, k: string, by: number) => (o[k] = (o[k] ?? 0) + by);

function timer(name: string, f: (...a: any[]) => any, a: any[]) {
  if (!S.on) return f(...a);
  const parent = S.stack[S.stack.length - 1];
  const pr = parent?.region ?? '';
  const region = REGIONS.has(name) && !S.depth[name] ? (pr ? `${pr}/${name}` : name) : pr;
  const fr: Frame = { name, t0: now(), child: 0, region };
  const outer = !S.depth[name];
  S.depth[name] = (S.depth[name] ?? 0) + 1;
  S.stack.push(fr);
  if (name === 'planTurn' && outer) laOpen();
  try {
    return f(...a);
  } finally {
    const el = now() - fr.t0;
    S.stack.pop();
    S.depth[name]--;
    if (parent) parent.child += el;
    bump((S.self[S.kind] ??= {}), `${region}|${name}`, el - fr.child);
    const row = ((S.incl[S.kind] ??= {})[name] ??= [0, 0, 0]);
    row[2]++;
    if (outer) {
      row[0] += el;
      row[1]++;
      bump(S.dec, name, el);
      if (name === 'planTurn') laClose(el);
    }
  }
}
const count = (k: string) => {
  if (S.on) S.cnt[k] = (S.cnt[k] ?? 0) + 1;
};
const sc = (site: string, x: unknown) => timer(`clone:${site}`, structuredClone, [x]);

// The tree's always-on counters, read as differences
let T: any;
const parts = () => ({
  ev: T.evaluate.evalCalls.n as number,
  q: T.walk.walkWork.q as number,
  w: T.walk.walkWork.w as number,
  exec: S.incl[S.kind]?.executeAction?.[2] ?? 0,
  built: T.boards.boardCounts.misses as number,
  clones: Object.entries(S.cnt).reduce((n, [k, v]) => (k.startsWith('clone') ? n + v : n), 0),
  legalMiss: S.cnt['legal.miss'] ?? 0,
  samples: S.cnt.samples ?? 0,
});
type Parts = ReturnType<typeof parts>;
const diff = (a: Parts, b: Parts) => Object.fromEntries(Object.keys(a).map(k => [k, (b as any)[k] - (a as any)[k]])) as Parts;

// ------------------------------------------------------------------------------------------------ the look-ahead records
type LA = { side: string; how: 'followed' | 'trivial' | 'searched' | 'none'; cands: number; p0: Parts; reply0: number; work: number | null; ends: (GameState | null)[] };
let la: LA | null = null;
/** Look-ahead decisions of this deal: [side, ms, replyMs, cands, work, ev, q, w, exec, built, clones, legalMiss, samples, kind] */
let laRows: unknown[][] = [];
const laCount: Record<string, Record<string, number>> = {};
let probeQueue: { side: string; ends: GameState[] }[] = [];
let laIndex = 0;
function laOpen() {
  const p0 = parts();
  la = { side: '', how: 'none', cands: 0, p0, reply0: S.incl[S.kind]?.replySampled?.[0] ?? 0, work: null, ends: [] };
}
function laClose(ms: number) {
  if (!la) return;
  const side = la.side || S.kind.split(':')[0];
  bump((laCount[side] ??= {}), la.how, 1);
  if (la.how === 'searched') {
    const d = diff(la.p0, parts());
    const replyMs = (S.incl[S.kind]?.replySampled?.[0] ?? 0) - la.reply0;
    laRows.push([side, r1(ms), r1(replyMs), la.cands, la.work === null ? null : Math.round(la.work), d.ev, d.q, d.w, d.exec, d.built, d.clones, d.legalMiss, d.samples, S.kind]);
    if (PROBE_EVERY && laIndex++ % PROBE_EVERY === 0) {
      const ends = la.ends.filter((s): s is GameState => !!s && !s.winner);
      if (ends.length) probeQueue.push({ side, ends });
    }
  }
  la = null;
}
/** Hooks: plan memory followed / trivial / searched (outermost planTurn only), line ends, questions. */
function hookP(how: 'followed' | 'trivial' | 'searched', side: string, n = 0) {
  if (!S.on || S.depth.planTurn !== 1 || !la) return;
  la.how = how;
  la.side = side;
  la.cands = n;
}
function hookL(side: string, end: GameState | null) {
  if (!S.on || S.depth.planTurn !== 1 || !la || la.side !== side) return;
  la.ends.push(end);
}
let lastQ: any = null;
function hookQ(side: string, q: any) {
  if (!S.on || S.depth.planTurn || S.depth.replySampled || S.depth.playLine) return;
  if (side !== S.kind.split(':')[0]) return;
  lastQ = q;
}

// ------------------------------------------------------------------------------------------------ the deals
type Deal = { pool: string; seed: number; c: DeckList; r: DeckList };
function deals(): Deal[] {
  const pools: Record<string, DeckList[]> = {
    batch: ALL_DECKS,
    std: STANDARD_POOL_DECKS,
    nrdb: [...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS],
  };
  const list: Deal[] = [];
  for (const pool of POOLS) {
    const decks = pools[pool];
    if (!decks) throw new Error(`unknown pool ${pool}`);
    let pairing = 0;
    for (const c of decks.filter(d => d.side === 'corp'))
      for (const r of decks.filter(d => d.side === 'runner')) {
        pairing++;
        for (let g = 0; g < GAMES; g++) {
          // corp-losses' seeds (a pairing's deals 10 apart), so a batch's game of the same deal is the same game
          const seed = SEED_BASE + (pairing - 1) * Math.max(10, GAMES) + g + 1;
          if (ONLY.length && !ONLY.includes(seed)) continue;
          if (DECK && !c.id.includes(DECK) && !r.id.includes(DECK)) continue;
          list.push({ pool, seed, c, r });
        }
      }
  }
  return list;
}

/** One tree's modules. */
async function load(dir: string) {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  const names = ['ai/index.ts', 'ai/playout.ts', 'core/index.ts', 'data/decks.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts', 'ai/evaluate.ts', 'ai/walk/traversal.ts', 'ai/boards.ts', 'ai/diagnostics.ts', 'ai/runnerReply.ts', 'ai/corpAI.ts', 'ai/runnerAI.ts'];
  const mods: any[] = [];
  // One at a time: vite-node never settles concurrent imports of one circular graph
  for (const p of names) mods.push(await m(p));
  const [ai, po, core, decks, hv, ev, vm, iv, runLine, evaluate, walk, boards, diagnostics, reply, corpAI, runnerAI] = mods;
  return {
    ai, po, core, decks, evaluate, walk, boards, diagnostics, reply, corpAI, runnerAI,
    clear: () => {
      hv.clearHandCaches();
      ev.clearDamageThreats();
      vm.clearBuildTargets?.();
      iv.clearDeckShares?.();
      vm.valueLoops?.clear();
      runLine.clearBreachAnswers?.();
    },
  };
}
type Loaded = Awaited<ReturnType<typeof load>>;

function kindOf(t: Loaded, side: string, method: string, s: GameState): string {
  if (method === 'chooseRez') return `${side}:rez`;
  if (method === 'chooseOffTurn') return `${side}:off`;
  if (t.core.activePrompt(s)) return `${side}:prompt`;
  if (s.activeRun) return `${side}:run`;
  return `${side}:main`;
}

/** Plays one deal on `t`; `measure` wraps the decisions with the full counters (the m0 tree), else only a clock (control). */
function playDeal(t: Loaded, d: Deal, measure: boolean) {
  t.clear();
  const byKind: Record<Kind, { n: number; ms: number; max: number; laMs: number }> = {};
  const q: Record<string, number> = {};
  const slow: { ms: number; kind: string; turn: number; q: string; top: [string, number][] }[] = [];
  const cands: number[][] = [];
  const samples: unknown[] = [];
  const works: { side: string; work: number; capped: boolean }[] = [];
  let nested = 0;
  let probeMs = 0;
  if (measure) {
    S.incl = {};
    S.self = {};
    S.cnt = {};
    laRows = [];
    for (const k of Object.keys(laCount)) delete laCount[k];
    probeQueue = [];
    T.diag.onCandidates = (_side: string, values: number[]) => {
      if (S.on && !S.depth.replySampled && S.depth.planTurn === 1) cands.push(values.map(v => (Number.isFinite(v) ? r1(v * 10) / 10 : null)) as number[]);
    };
    T.diag.onReplySamples = (values: number[]) => {
      if (S.on) S.cnt.samples = (S.cnt.samples ?? 0) + values.length;
    };
    (globalThis as any).__m0R = (lines: number[][]) => {
      if (S.on && S.depth.planTurn === 1) samples.push(lines.map(l => l.map(v => r1(v * 10) / 10)) as unknown as number[]);
    };
    T.diag.onWork = (work: number, capped: boolean, side: string) => {
      if (!S.on) return;
      works.push({ side, work, capped });
      if (la && S.depth.planTurn === 1) la.work = work;
    };
  }
  const wrap = (agent: any, side: 'corp' | 'runner') => {
    for (const m of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
      const f = agent[m];
      if (typeof f !== 'function') continue;
      agent[m] = (s: GameState, ...rest: unknown[]) => {
        if (nested) return f.call(agent, s, ...rest);
        const kind = kindOf(t, side, m, s);
        nested++;
        if (measure) {
          S.on = true;
          S.kind = kind;
          S.dec = {};
          lastQ = null;
        }
        const t0 = now();
        let action: any;
        try {
          return (action = f.call(agent, s, ...rest));
        } finally {
          const ms = now() - t0;
          nested--;
          const k = (byKind[kind] ??= { n: 0, ms: 0, max: 0, laMs: 0 });
          k.n++;
          k.ms += ms;
          k.max = Math.max(k.max, ms);
          if (measure) {
            S.on = false;
            k.laMs += S.dec.planTurn ?? 0;
            let qk = '';
            if (kind.endsWith(':main')) {
              qk = questionOf(side, lastQ, action);
              bump(q, `${side}:${qk}`, 1);
            }
            if (ms > 500) {
              const top = Object.entries(S.dec).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([n, v]) => [n, r1(v)] as [string, number]);
              slow.push({ ms: r1(ms), kind, turn: s.turnNumber, q: qk, top });
              slow.sort((a, b) => b.ms - a.ms);
              if (slow.length > 8) slow.pop();
            }
            // The probes, outside every decision's clock, on the plain tree (never the tree playing this game)
            if (probeQueue.length) {
              const p0 = now();
              for (const job of probeQueue.splice(0)) runProbe(job);
              probeMs += now() - p0;
            }
          }
        }
      };
    }
    return agent;
  };
  const agents = { corp: wrap(t.ai.createAgent('corp', 'normal'), 'corp'), runner: wrap(t.ai.createAgent('runner', 'normal'), 'runner') };
  const g = new t.po.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, d.c, d.r)), agents);
  let steps = 0;
  let error: string | null = null;
  const t0 = now();
  try {
    while (steps < MAX_STEPS && g.step()) steps++;
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  const wall = now() - t0 - probeMs;
  const base = { pool: d.pool, seed: d.seed, corp: d.c.id, runner: d.r.id, steps, T: g.state.turnNumber, winner: g.state.winner ?? null, score: [g.state.corp.score, g.state.runner.score], error, wall: r1(wall) };
  const kinds = Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, { n: v.n, ms: r1(v.ms), max: r1(v.max), laMs: r1(v.laMs) }]));
  if (!measure) return { arm: 'control', ...base, kinds };
  const round = (o: Record<string, Record<string, number[]>>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([n, x]) => [n, [r1(x[0]), x[1], x[2]]]))]));
  const roundSelf = (o: Record<string, Record<string, number>>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).filter(([, x]) => x >= 0.5).map(([n, x]) => [n, r1(x)]))]));
  return { arm: 'm0', ...base, probeMs: r1(probeMs), kinds, q, laCount: structuredClone(laCount), la: laRows, incl: round(S.incl), self: roundSelf(S.self), cnt: { ...S.cnt }, slow, cands, samples, works };
}

/** The question that decided a main-phase click (see the header, item 4). */
function questionOf(side: string, q: any, action: any): string {
  if (!q) return 'none';
  if (side === 'runner') return q.q === 'counted' ? 'counted' : q.planned ? 'lookahead' : 'rank';
  if (q.q !== 'choose') return q.q === 'Q3' ? (q.keeps ? 'Q3kept' : 'Q3line') : q.q;
  if (q.turnStart) return 'turnStart';
  const moved = JSON.stringify(q.chosen) !== JSON.stringify(action) ? '+Q5moved' : '';
  if (q.lineFirst) return 'Q5first' + moved;
  if (q.decided) return 'Q4later' + moved;
  if (q.money) return 'Q6money' + moved;
  if (q.tag) return 'tagFirst' + moved;
  return (q.planned ? 'lookahead' : 'rank') + moved;
}

// ------------------------------------------------------------------------------------------------ the probes (plain tree)
let P: Loaded;
const probes: Record<string, { n: number; ms: number; work: number; steps: number; corpMs: number }> = {};
function workOf(t: Loaded) {
  return 10 * t.evaluate.evalCalls.n + t.walk.walkWork.q + t.walk.walkWork.w / 3;
}
/** One probe job: the Runner's line ends each get one rule-Corp turn; the Corp's line ends one Runner reply sample. */
function runProbe(job: { side: string; ends: GameState[] }) {
  for (const end of job.ends) {
    const w0 = workOf(P);
    const t0 = now();
    let steps = 0;
    let corpMs = 0;
    try {
      if (job.side === 'runner') {
        // The Runner's turn ended by its own rule AI (END_TURN, a discard), then one Corp turn by the rule Corp, as a
        // Runner-side reply would play it (runnerReply.ts replySampled, the sides swapped); corpMs from the Corp's turn start
        const gr = new P.po.GameRunner(end, { corp: new P.corpAI.HeuristicCorpAI({ planner: false }), runner: new P.runnerAI.HeuristicRunnerAI({ planner: false }) }, true);
        let corpTurn = false;
        let c0 = 0;
        for (let i = 0; i < 300 && !gr.state.winner; i++) {
          if (!gr.step()) break;
          steps++;
          const s = gr.state;
          if (s.activePlayer === 'corp' && !corpTurn) {
            corpTurn = true;
            c0 = now();
          } else if (corpTurn && s.activePlayer === 'runner' && !s.activeRun) break;
        }
        corpMs = corpTurn ? now() - c0 : 0;
        P.evaluate.evaluate(gr.state, 'runner');
      } else {
        const leaf = (s: GameState) => P.evaluate.evaluate(s, 'corp');
        // Trees from R-357 to R-403 hand the reply its agents (corpAI.ts REPLY_AGENTS); older and newer trees take none (newer: registered by index.ts)
        const r = P.corpAI.REPLY_AGENTS ? P.reply.replySampled(end, leaf, P.corpAI.REPLY_AGENTS, { range: { from: 0, count: 1 } }) : P.reply.replySampled(end, leaf, { range: { from: 0, count: 1 } });
        steps = r.work;
      }
    } catch {
      // a probe that breaks the engine is counted where it stopped
    }
    const p = (probes[job.side] ??= { n: 0, ms: 0, work: 0, steps: 0, corpMs: 0 });
    p.n++;
    p.ms += now() - t0;
    p.work += workOf(P) - w0;
    p.steps += steps;
    p.corpMs += corpMs;
  }
}

// ------------------------------------------------------------------------------------------------ main
async function main() {
  const m0Dir = makeTree('m0', true);
  const plainDir = makeTree('plain', false);
  const g = globalThis as any;
  g.__m0T = timer;
  g.__m0C = count;
  g.__m0SC = (site: string, x: unknown) => {
    count('clone');
    return sc(site, x);
  };
  g.__m0P = hookP;
  g.__m0L = hookL;
  g.__m0Q = hookQ;
  const t = await load(m0Dir);
  P = await load(plainDir);
  T = { evaluate: t.evaluate, walk: t.walk, boards: t.boards, diag: t.diagnostics.installDiagnostics() };
  t.boards.boardCounts.on = true;
  out({ kind: 'start', shard, shards, pools: POOLS, games: GAMES });
  const list = deals();
  let i = 0;
  for (const [k, d] of list.entries()) {
    if (k % shards !== shard) continue;
    if (Date.now() - started > MAX_MS) break;
    const control = CONTROL_EVERY > 0 && i % CONTROL_EVERY === 0;
    // Alternate which arm plays first, so warm-up favours neither
    const order = control ? (i % (2 * CONTROL_EVERY) === 0 ? ['m0', 'control'] : ['control', 'm0']) : ['m0'];
    i++;
    for (const arm of order) {
      try {
        for (const key of Object.keys(probes)) delete probes[key];
        const rec = arm === 'm0' ? playDeal(t, d, true) : playDeal(P, d, false);
        out({ kind: 'deal', ...rec, ...(arm === 'm0' ? { probes: Object.fromEntries(Object.entries(probes).map(([s, p]) => [s, { n: p.n, ms: r1(p.ms), work: Math.round(p.work), steps: p.steps, corpMs: r1(p.corpMs) }])) } : {}) });
      } catch (e) {
        out({ kind: 'error', arm, seed: d.seed, error: (e as Error).stack?.slice(0, 600) });
      }
    }
  }
  out({ kind: 'done', shard, ms: Date.now() - started });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, 'done'), 'ok');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
