/**
 * Untangle U7b step 0 (brief /mnt/project-files/netrunner-ai/untangle/briefs/u7b-step0-rest-of-run.md, rev 0): does the
 * rez decision's rest-of-run reading (rezModel.ts modelRezParts: restOfRun, atRezzed, throughIce, runBypassed with their
 * iceCreditNeed, iceCost and bypassesAhead reads) lose to the walk's? Scripts only: no file under src/ changes.
 *
 * The copy (`tree`) is this checkout's src with text patches that change nothing while `U7B.mode` is 'old' and
 * `U7B.count` is off (each patch must match exactly once):
 *   rezModel.ts   `U7B` (the switch); modelRezParts in a walk mode reads U7B.parts (the walk's two branches, below) and
 *                 falls back to today's code where the walk refuses a branch; gotIn and ended exported for the walk's
 *                 boards (the same breach board both readings end on, so the count isolates the rest-of-run reading);
 *   corp/rez.ts   countedRez's bypass rule in a walk mode reads the walk's line (U7B.bypass: a free bypass step at this
 *                 ice is today's 'pass'; a paid one goes to modelRez, which prices it through the line's end board: one
 *                 rez owner over the rest of the run, F155); decideRez with U7B.count on (mode old) answers in every mode
 *                 and returns the old answer (U7B.both).
 *
 * The walk's reading of one branch (the board B after the Corp's choice at this window: `after`, the rez played as
 * modelRezParts plays it; or `passed`, the engine's PASS, the Runner moving past the unrezzed ice, 6.9.2c): the Runner's
 * line (runner/runLine.ts, the in-run riders of runner/inRun.ts inRunOptions, no memory, wary as tuned, under
 * asSide('runner'), on the Corp's decision view: its grip is the Corp's guess), and the Corp's value of the line's end
 * board (its pool plus the credits the walk kept back for unknown ice, its clicks, tags, grip losses, rig cards gone, the
 * Corp's credits and the ice rezzed on the line): a breach is gotIn(board, credits), anything else evaluate(ended(board)).
 * Two forms of the Corp's later rezzes (the ice further in that is unrezzed at the window):
 *   w2 (the walk's reading, the bar's): that ice marked known to the Runner (runnerKnows), so the walk folds the Corp's
 *      rez choice at each approach (Traversal.corpMayRez, the Corp's min of the Runner's worth). Named approximation: the
 *      Runner's line then knows those ice (the knowledge leak a build must remove, plan R2.5 M2);
 *   w1 (the Runner's own view only): that ice stays hidden (a placeholder, priced outside: D4), the Corp never rezzes it
 *      on the line. A bound: the Runner's line exact, the Corp's later rezzes left out.
 * Not carried onto the end board: counters spent (virus, power), credits spent from cards (hosted, stealth). Named.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CardInstance, GameAction, GameState } from '../../../src/core';

type Patch = [file: string, from: string, to: string];

export const PATCHES: Patch[] = [
  [
    'src/ai/rezModel.ts',
    'export function modelRezGain(',
    "// eslint-disable-next-line @typescript-eslint/no-explicit-any\nexport const U7B: any = { mode: 'old', count: false };\nexport function modelRezGain(",
  ],
  [
    'src/ai/rezModel.ts',
    '  const pass = restOfRun(state, run.icePosition - 1, synergy);\n  if (runBypassed(after, rezzed))',
    "  if (U7B.mode !== 'old') {\n    const w = U7B.parts(state, ice, synergy);\n    if (w) return w;\n  }\n  const pass = restOfRun(state, run.icePosition - 1, synergy);\n  if (runBypassed(after, rezzed))",
  ],
  ['src/ai/rezModel.ts', 'const ended = (state: GameState): GameState => ({ ...state, activeRun: null });', 'export const ended = (state: GameState): GameState => ({ ...state, activeRun: null });'],
  ['src/ai/rezModel.ts', 'function gotIn(state: GameState, spare: number): number {', 'export function gotIn(state: GameState, spare: number): number {'],
  ['src/ai/corp/rez.ts', "import { modelRezGain, runBypassed } from '../../rezModel';", "import { U7B, modelRezGain, runBypassed } from '../../rezModel';"],
  [
    'src/ai/corp/rez.ts',
    "  if (runBypassed(view, up)) return rezEffectOf(cardDef(ice).code) ? null : 'pass';",
    "  const u7b = U7B.mode !== 'old' ? U7B.bypass(state, ice) : runBypassed(view, up) ? 'free' : 'no';\n  if (u7b === 'free') return rezEffectOf(cardDef(ice).code) ? null : 'pass';\n  if (u7b === 'paid') return null;",
  ],
  [
    'src/ai/corp/rez.ts',
    'export function decideRez(state: GameState, cards: CardInstance[], synergy: boolean): GameAction | null {',
    "export function decideRez(state: GameState, cards: CardInstance[], synergy: boolean): GameAction | null {\n  if (U7B.count && U7B.mode === 'old') return U7B.both(state, cards, synergy, decideRezInner);\n  return decideRezInner(state, cards, synergy);\n}\nfunction decideRezInner(state: GameState, cards: CardInstance[], synergy: boolean): GameAction | null {",
  ],
];

/** One copy of src/ (or of `from`, another checkout's src, e.g. a git archive of BASE) under `dir`, patched. */
export function makeTree(dir: string, from = 'src'): string {
  const root = resolve(dir);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync(from, join(root, 'src'), { recursive: true });
  for (const [f, was, to] of PATCHES) {
    const path = join(root, f);
    const text = readFileSync(path, 'utf8');
    if (text.split(was).length !== 2) throw new Error(`a patch does not match once in ${f}: ${was.slice(0, 70)}`);
    writeFileSync(path, text.replace(was, to));
  }
  return root;
}

type Fn = (...a: any[]) => any;
export interface Tree {
  dir: string;
  U7B: any;
  createAgent: Fn;
  GameRunner: any;
  rezCandidates: Fn;
  countedRez: Fn;
  modelRezParts: Fn;
  gotIn: Fn;
  ended: Fn;
  simulate: Fn;
  answerPrompt: Fn;
  runLine: Fn;
  gatherRun: Fn;
  outsidePrice: Fn;
  inRunOptions: Fn;
  inRunStats: { on: boolean };
  asSide: Fn;
  tuning: { wary: boolean };
  CARDS: Record<string, any>;
  plannedSubroutines: Fn;
  runClick: Fn;
  counterWorthOf: Fn;
  runnerEffect: Fn;
  evaluate: Fn;
  corpView: Fn;
  core: any;
  walkWork: { q: number; w: number };
  evalCalls: { n: number };
  clear: () => void;
}

export async function loadTree(dir: string): Promise<Tree> {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  // One at a time: vite-node never settles concurrent imports of one circular graph
  const mods: any[] = [];
  for (const p of ['ai/index.ts', 'ai/playout.ts', 'ai/corp/rez.ts', 'ai/rezModel.ts', 'ai/prompts.ts', 'ai/runner/inRun.ts', 'ai/pricing.ts', 'ai/synergy.ts', 'ai/cards/index.ts', 'ai/runs.ts', 'ai/effectValues.ts', 'core/index.ts', 'ai/walk/traversal.ts', 'ai/evaluate.ts', 'ai/handValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts', 'ai/runner/walkView.ts', 'ai/runner/walkWorth.ts', 'ai/turnPlanner.ts'])
    mods.push(await m(p));
  const [ai, po, rez, model, prompts, inRun, pricing, syn, cards, runs, ev, core, trav, evalM, hv, vm, iv, rl, wv, ww, tp] = mods;
  return {
    dir,
    U7B: model.U7B,
    createAgent: ai.createAgent,
    GameRunner: po.GameRunner,
    rezCandidates: po.rezCandidates,
    countedRez: rez.countedRez,
    modelRezParts: model.modelRezParts,
    gotIn: model.gotIn,
    ended: model.ended,
    simulate: prompts.simulate,
    answerPrompt: prompts.answerPrompt,
    runLine: rl.runLine,
    gatherRun: wv.gatherRun,
    outsidePrice: ww.outsidePrice,
    inRunOptions: inRun.inRunOptions,
    inRunStats: inRun.inRunStats,
    asSide: pricing.asSide,
    tuning: syn.tuning,
    CARDS: cards.CARDS,
    plannedSubroutines: runs.plannedSubroutines,
    runClick: runs.runClick,
    counterWorthOf: ev.counterWorthOf,
    runnerEffect: ev.runnerEffect,
    evaluate: evalM.evaluate,
    corpView: tp.corpDecisionView,
    core,
    walkWork: trav.walkWork,
    evalCalls: evalM.evalCalls,
    clear: () => {
      hv.clearHandCaches();
      ev.clearDamageThreats();
      vm.clearBuildTargets();
      iv.clearDeckShares();
      vm.valueLoops?.clear();
    },
  };
}

export const key = (a: GameAction | null | undefined) => (a ? JSON.stringify(Object.fromEntries(Object.entries(a).sort())) : 'null');
export const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x === Infinity ? 'inf' : x === -Infinity ? '-inf' : String(x));

const rigOf = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];

/** Answers the Corp's prompts on `s` (as modelRezParts does after its rez), at most three. */
function corpPrompts(t: Tree, s: GameState | undefined): GameState | undefined {
  for (let i = 0; s && i < 3 && t.core.activePrompt(s)?.side === 'corp'; i++) s = t.simulate(s, t.answerPrompt(s, 'corp', undefined, true));
  return s;
}

/**
 * The branch board settled for the walk's question: a prompt the rez or the pass left open (Baz Wong's install as ice is
 * rezzed) answered by that side's generic answer (prompts.ts answerPrompt, the Runner's under its own side), at most four,
 * as the game would before the run goes on. Counted by the caller (`settled`).
 */
function settle(t: Tree, s: GameState | undefined): { s: GameState | undefined; n: number } {
  let n = 0;
  for (; s && n < 4; n++) {
    const pr = t.core.activePrompt(s);
    if (!pr) break;
    const side = pr.side as 'corp' | 'runner';
    const a = side === 'runner' ? t.asSide('runner', () => t.answerPrompt(s!, 'runner', undefined, true)) : t.answerPrompt(s, 'corp', undefined, true);
    s = t.simulate(s, a);
  }
  return { s, n };
}

/** The rez played on the Corp's view as modelRezParts plays it: the engine's rez, the Corp's prompts answered. */
export function afterRez(t: Tree, state: GameState, ice: CardInstance): { after: GameState; rezzed: CardInstance } | undefined {
  const run = state.activeRun;
  if (!run || run.icePosition === null) return undefined;
  const after = corpPrompts(t, t.simulate(state, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId }));
  if (!after?.activeRun) return undefined;
  const rezzed = after.corp.servers[run.server]?.ice.find((c: CardInstance) => c.instanceId === ice.instanceId);
  return rezzed?.isRezzed ? { after, rezzed } : undefined;
}

/** The Corp passes the window (the engine's PASS): the Runner moves past the unrezzed ice (6.9.2c). */
export function afterPass(t: Tree, state: GameState): GameState | undefined {
  return corpPrompts(t, t.simulate(state, { type: 'PASS', player: 'corp' }));
}

/** The board with the ice inward of `pos` that is unrezzed at the window marked known to the Runner (form w2). */
function withKnown(s: GameState, server: string, ids: Set<string>): GameState {
  if (!ids.size) return s;
  const sv = s.corp.servers[server];
  return { ...s, corp: { ...s.corp, servers: { ...s.corp.servers, [server]: { ...sv, ice: sv.ice.map(c => (ids.has(c.instanceId) && !c.isRezzed ? { ...c, runnerKnows: true } : c)) } } } };
}

export interface Branch {
  /** breach / out / jack: the line's end; past: the walk refused 'past' with the run still on (it walks straight in); refused: another refusal */
  end: 'breach' | 'out' | 'jack' | 'past' | 'refused' | 'noBoard';
  refused?: string;
  value: number;
  /** Credits the Runner has as the run ends (the line's pool plus what it kept back for unknown ice), and its clicks */
  credits: number;
  clicks: number;
  /** Credits and clicks the line spends from the branch board */
  spent: number;
  spentClicks: number;
  line?: any[];
  rig?: string[];
  ms: number;
  /** Prompts answered on the branch board before the question (settle) */
  settled?: number;
}

/** The walk's reading of one branch board (see the file comment), with the Corp's value of where it ends. */
export function walkBranch(t: Tree, B: GameState | undefined, server: string): Branch {
  const at = performance.now();
  const none = (end: Branch['end'], refused?: string): Branch => ({ end, refused, value: NaN, credits: 0, clicks: 0, spent: 0, spentClicks: 0, ms: performance.now() - at });
  if (!B) return none('noBoard');
  if (!B.activeRun || B.activeRun.server !== server) {
    // The run is over (an end the rez or pass resolved at once): the board as it stands
    const value = t.evaluate(B.activeRun ? B : t.ended(B), 'corp');
    return { end: 'out', value, credits: B.runner.credits, clicks: B.runner.clicks, spent: 0, spentClicks: 0, ms: performance.now() - at };
  }
  const was = t.inRunStats.on;
  t.inRunStats.on = false;
  let a: any;
  let kept: number;
  try {
    // The Runner's question under its own side's pricing; the Corp's value of the end board below, on the Corp's
    [a, kept] = t.asSide('runner', () => {
      const opts = t.inRunOptions(B, undefined, t.tuning.wary);
      const asked = t.runLine(B, server, opts);
      if (asked.refused || !asked.end) return [asked, 0];
      const q = t.gatherRun(B, server, opts);
      return [asked, typeof q === 'string' ? 0 : t.outsidePrice(B, q, opts).credits];
    });
  } finally {
    t.inRunStats.on = was;
  }
  if (a.refused === 'past') {
    // No toll at the server's approach and nothing left to choose: the Runner goes in (as walkRunAction continues)
    return { end: 'past', value: t.gotIn(B, B.runner.credits), credits: B.runner.credits, clicks: B.runner.clicks, spent: 0, spentClicks: 0, ms: performance.now() - at };
  }
  if (a.refused || !a.end) {
    const pr = a.refused === 'prompt' ? t.core.activePrompt(B) : undefined;
    return none('refused', pr ? `prompt:${pr.side}:${String(pr.message ?? pr.type ?? '').slice(0, 50)}` : (a.refused ?? 'noEnd'));
  }
  const E = a.end;
  const credits = Math.max(0, E.pool + kept);
  const board = endBoard(B, server, E, a.rig, credits);
  const value = E.kind === 'breach' ? t.gotIn(board, credits) : t.evaluate(t.ended(board), 'corp');
  return { end: E.kind, value, credits, clicks: E.clicks, spent: B.runner.credits - credits, spentClicks: B.runner.clicks - E.clicks, line: a.line, rig: a.rig, ms: performance.now() - at };
}

/** The branch board with the line's end board on it (the fields named in the file comment). */
function endBoard(B: GameState, server: string, E: any, rig: string[], credits: number): GameState {
  const gone = new Set((E.gone as number[]).map(i => rig[i]));
  const lost = Math.max(0, Math.min(B.runner.grip.length, (E.damage ?? 0) + (E.discard ?? 0)));
  const grip = B.runner.grip.slice(0, B.runner.grip.length - lost);
  const heap = [...B.runner.heap, ...B.runner.grip.slice(B.runner.grip.length - lost), ...rigOf(B).filter(c => gone.has(c.instanceId))];
  const keep = (cs: CardInstance[]) => cs.filter(c => !gone.has(c.instanceId));
  const up = new Set(E.up as string[]);
  const sv = B.corp.servers[server];
  return {
    ...B,
    runner: { ...B.runner, credits, clicks: E.clicks, tags: E.tags, grip, heap, rig: { ...B.runner.rig, programs: keep(B.runner.rig.programs), hardware: keep(B.runner.rig.hardware), resources: keep(B.runner.rig.resources) } },
    corp: { ...B.corp, credits: E.corp, servers: { ...B.corp.servers, [server]: { ...sv, ice: sv.ice.map(c => (up.has(c.instanceId) ? { ...c, isRezzed: true } : c)) } } },
  };
}

export interface Reading {
  rez: Branch;
  pass: Branch;
  /** The rez branch's line at this ice: a bypass step (free or paid, priced as U7a's priceOf), else what it does here */
  bypass: 'free' | 'paid' | 'no';
  by?: string;
  price?: { credits: number; value: number };
  inner: number;
}

/** The walk's reading at this window in one form (memoized per decision board, form and ice by the caller). */
export function walkReading(t: Tree, state: GameState, ice: CardInstance, form: 'w1' | 'w2'): Reading | undefined {
  const run = state.activeRun;
  if (!run || run.icePosition === null) return undefined;
  const server = run.server;
  const sv = state.corp.servers[server];
  const inner = new Set(sv.ice.filter((c, i) => i < run.icePosition! && !c.isRezzed).map(c => c.instanceId));
  const known = form === 'w2' ? inner : new Set<string>();
  const a = afterRez(t, state, ice);
  if (!a) return undefined;
  const rb = settle(t, a.after);
  const pb = settle(t, afterPass(t, state));
  const rez = walkBranch(t, rb.s && withKnown(rb.s, server, known), server);
  const pass = walkBranch(t, pb.s && withKnown(pb.s, server, known), server);
  rez.settled = rb.n;
  pass.settled = pb.n;
  let bypass: Reading['bypass'] = 'no';
  let by: string | undefined;
  let price: Reading['price'];
  const step = rez.line?.find((s: any) => s.kind === 'bypass' && s.ice === ice.instanceId);
  if (step) {
    const p = t.asSide('runner', () => priceOf(t, a.after, a.rezzed, step, rez.rig!));
    bypass = p.cls;
    by = p.by;
    price = { credits: p.credits, value: p.value };
  }
  return { rez, pass, bypass, by, price, inner: inner.size };
}

/** The price of the line's bypass step at this ice (U7a's S1): credits paid, and a non-credit price as value (credits). */
function priceOf(t: Tree, after: GameState, ice: CardInstance, step: any, rig: string[]): { cls: 'free' | 'paid'; credits: number; value: number; by: string } {
  if (step.card === 'run') {
    const run = after.activeRun!;
    const src = [run.eventCode, ...run.runEffects.map((e: any) => e.cardCode)].find(c => c && t.CARDS[c]?.runFacts?.firstIce);
    const f = src ? t.CARDS[src].runFacts.firstIce : undefined;
    const clicks = !f ? 0 : step.mode <= 1 ? f.clicks : (f.next?.clicks ?? 0);
    return { cls: clicks > 0 ? 'paid' : 'free', credits: 0, value: clicks * t.runClick(after), by: `run:${src ?? '?'}@${step.mode}:${clicks}clk` };
  }
  const id = rig[step.card];
  const card = rigOf(after).find(c => c.instanceId === id);
  if (!card) return { cls: 'paid', credits: 0, value: 0, by: `rig?${step.card}` };
  const host = t.CARDS[card.cardCode]?.holdFacts?.hostBypass;
  if (host && card.hostedOnId === ice.instanceId) {
    const credits = host.creditsPerSubroutine * t.plannedSubroutines(after, ice).length;
    return { cls: credits > 0 ? 'paid' : 'free', credits, value: 0, by: `host:${card.cardCode}:${credits}cr` };
  }
  const cost = t.CARDS[card.cardCode]?.runFacts?.bypass?.[step.mode]?.cost ?? {};
  let value = 0;
  let what = 'once';
  if (cost.counter) {
    value = cost.counter.n * t.counterWorthOf(after, card.cardCode, cost.counter.kind);
    what = `${cost.counter.n}${cost.counter.kind}`;
  } else if (cost.trashed || cost.removed) {
    value = t.runnerEffect(after, card.cardCode, card) ?? 0;
    what = cost.trashed ? 'trash' : 'remove';
  }
  return { cls: value > 0 ? 'paid' : 'free', credits: 0, value, by: `rig:${card.cardCode}#${step.mode}:${what}` };
}

/**
 * Installs U7B.parts and U7B.bypass on the tree for the mode set (w1 or w2): one reading per decision board, form and ice
 * (keyed on the board's runner object, which countedRez's hand-flipped view shares with the state modelRezParts gets).
 * A reading with a refused branch gives undefined (today's code answers: counted as `fallback`).
 */
export function installWalk(t: Tree, sink: { asks: number; ms: number; fallback: number }) {
  const memo = new WeakMap<object, Map<string, Reading | null>>();
  const read = (state: GameState, ice: CardInstance): Reading | null => {
    let m = memo.get(state.runner);
    if (!m) memo.set(state.runner, (m = new Map()));
    const k = `${t.U7B.mode}|${ice.instanceId}`;
    if (m.has(k)) return m.get(k)!;
    sink.asks++;
    const at = performance.now();
    const r = walkReading(t, state, ice, t.U7B.mode) ?? null;
    sink.ms += performance.now() - at;
    m.set(k, r);
    return r;
  };
  t.U7B.read = read;
  t.U7B.parts = (state: GameState, ice: CardInstance) => {
    const r = read(state, ice);
    if (!r || !Number.isFinite(r.rez.value) || !Number.isFinite(r.pass.value)) {
      sink.fallback++;
      return undefined;
    }
    return { pass: r.pass.value, rez: r.rez.value, stops: r.rez.end !== 'breach' && r.rez.end !== 'past' };
  };
  t.U7B.bypass = (state: GameState, ice: CardInstance) => read(state, ice)?.bypass ?? 'no';
}

export interface WindowRec {
  scope: string;
  ice: { code: string; title: string; pos: number; of: number; id: string; inner: number };
  server: string;
  counted: { old: string | null; w2: string | null; w1: string | null };
  gain: { old: number | string | null; w2: number | string | null; w1: number | string | null };
  pick: { old: boolean; w2: boolean; w1: boolean };
  w2?: Reading;
  w1?: Reading;
  ms: { old: number; w2: number; w1: number };
  corpCredits: number;
  runnerCredits: number;
  runnerClicks: number;
}

const slim = (r: Reading | null | undefined) =>
  r
    ? {
        bypass: r.bypass,
        by: r.by,
        price: r.price,
        inner: r.inner,
        rez: { end: r.rez.end, refused: r.rez.refused, value: r2(r.rez.value), credits: r.rez.credits, spent: r.rez.spent, spentClicks: r.rez.spentClicks, settled: r.rez.settled, ms: Math.round(r.rez.ms * 10) / 10 },
        pass: { end: r.pass.end, refused: r.pass.refused, value: r2(r.pass.value), credits: r.pass.credits, spent: r.pass.spent, spentClicks: r.pass.spentClicks, settled: r.pass.settled, ms: Math.round(r.pass.ms * 10) / 10 },
      }
    : undefined;

/**
 * U7B.both: decideRez answered in the three modes (old, w2, w1), the old answer returned. At every approach-ice window
 * with an unrezzed ice candidate (synergy on), a record: countedRez and modelRezGain in each mode, the picks, the two
 * readings, and the time of today's modelRezParts against the walk's reading. `scope` names who decides.
 */
export function installBoth(t: Tree, scope: () => string, sink: (r: WindowRec) => void, stats: Record<string, number>) {
  t.U7B.both = (state: GameState, cards: CardInstance[], synergy: boolean, inner: (...a: any[]) => GameAction | null) => {
    const old = inner(state, cards, synergy);
    // The work the answers below cost is put back (U1w's cap cuts the old answer's decision as without the count)
    const work = { q: t.walkWork.q, w: t.walkWork.w, n: t.evalCalls.n };
    try {
      return both(state, cards, synergy, inner, old);
    } finally {
      t.U7B.mode = 'old';
      t.walkWork.q = work.q;
      t.walkWork.w = work.w;
      t.evalCalls.n = work.n;
    }
  };
  const gainOf = (state: GameState, ice: CardInstance, synergy: boolean) => {
    const p = t.modelRezParts(state, ice, synergy);
    return p ? r2(p.rez - p.pass) : '-inf';
  };
  const both = (state: GameState, cards: CardInstance[], synergy: boolean, inner: (...a: any[]) => GameAction | null, old: GameAction | null) => {
    const run = state.activeRun;
    const sc = scope();
    stats[`windows:${sc}`] = (stats[`windows:${sc}`] ?? 0) + 1;
    if (!run || run.phase !== 'approach_ice' || !synergy) return old;
    const ice = cards.find(c => t.core.cardDef(c).type_code === 'ice' && !c.isRezzed);
    if (!ice) return old;
    stats[`iceWindows:${sc}`] = (stats[`iceWindows:${sc}`] ?? 0) + 1;
    const isRez = (a: GameAction | null) => a?.type === 'REZ_CARD' && (a as any).cardInstanceId === ice.instanceId;
    let at = performance.now();
    const gOld = gainOf(state, ice, synergy);
    const msOld = performance.now() - at;
    const cOld: string | null = t.countedRez(state, ice);
    const res: Record<string, { pick: boolean; counted: string | null; gain: number | string; ms: number; r: Reading | null }> = {};
    for (const mode of ['w2', 'w1']) {
      t.U7B.mode = mode;
      at = performance.now();
      const r = t.U7B.read(state, ice) as Reading | null;
      const ms = performance.now() - at;
      const neu = inner(state, cards, synergy);
      res[mode] = { pick: isRez(neu), counted: t.countedRez(state, ice), gain: gainOf(state, ice, synergy), ms, r };
      t.U7B.mode = 'old';
    }
    const sv = state.corp.servers[run.server];
    sink({
      scope: sc,
      ice: { code: ice.cardCode, title: t.core.cardDef(ice).title, pos: run.icePosition!, of: sv.ice.length, id: ice.instanceId, inner: sv.ice.filter((c: CardInstance, i: number) => i < run.icePosition! && !c.isRezzed).length },
      server: run.server,
      counted: { old: cOld, w2: res.w2.counted, w1: res.w1.counted },
      gain: { old: gOld, w2: res.w2.gain, w1: res.w1.gain },
      pick: { old: isRez(old), w2: res.w2.pick, w1: res.w1.pick },
      w2: slim(res.w2.r) as any,
      w1: slim(res.w1.r) as any,
      ms: { old: Math.round(msOld * 100) / 100, w2: Math.round(res.w2.ms * 100) / 100, w1: Math.round(res.w1.ms * 100) / 100 },
      corpCredits: state.corp.credits,
      runnerCredits: state.runner.credits,
      runnerClicks: state.runner.clicks,
    });
    return old;
  };
}

export interface JudgeBranch {
  /** access: the run succeeded (a breach); stopped: ended by the Corp (not a jack-out); jacked; open: still on after the cap */
  did: 'access' | 'stopped' | 'jacked' | 'open' | 'error';
  /** Where the run was when it ended: the ice position, or -1 at the server */
  at: number | null;
  value: number;
  credits: number;
  clicks: number;
  corpTrashed: number;
  runnerLost: number;
  stolen: number;
  tags: number;
  /** The approached ice (rez branch): bypassed, and what that cost from the rez to the bypass (credits, clicks, counters, cards) */
  bypass?: { credits: number; clicks: number; counters: number; cards: number; by?: string };
  err?: string;
}

const archiveIds = (s: GameState) => new Set([...s.corp.archives.faceUp, ...s.corp.archives.faceDown].map(c => c.instanceId));
const counterSum = (s: GameState) => rigOf(s).reduce((n, c: any) => n + Object.values(c.counters ?? {}).reduce((a: number, b: any) => a + (Number(b) || 0), 0), 0);

/**
 * The judge (brief item 1): from the real state at the window, the engine plays the rest of the run with the ice rezzed
 * and with it passed, the copy's fresh Normal agents (old mode, count off) on both sides, to the run's end. The Corp's
 * value of each end board is evaluate (Corp view, the run over), the same scale both readings price on.
 */
export function judge(t: Tree, real: GameState, ice: CardInstance): { rez: JudgeBranch; pass: JudgeBranch } {
  const was = t.U7B.count;
  t.U7B.count = false;
  try {
    return {
      rez: playOut(t, real, ice, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId }),
      pass: playOut(t, real, ice, { type: 'PASS', player: 'corp' }),
    };
  } finally {
    t.U7B.count = was;
  }
}

function playOut(t: Tree, real: GameState, ice: CardInstance, first: GameAction): JudgeBranch {
  try {
    t.clear();
    const s0 = structuredClone(real);
    const g = new t.GameRunner(t.core.executeAction(s0, first), { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') });
    const title = t.core.cardDef(ice).title;
    const logFrom = (s0.log ?? []).length;
    const arch0 = archiveIds(s0);
    const c0 = s0.runner.credits;
    const k0 = s0.runner.clicks;
    const cnt0 = counterSum(s0);
    const rig0 = rigOf(s0).length;
    const server = s0.activeRun!.server;
    let bypass: JudgeBranch['bypass'];
    let success = false;
    let lastPos: number | null = s0.activeRun!.icePosition;
    for (let n = 0; n < 400; n++) {
      const s: GameState = g.state;
      if (!bypass) {
        const log = (s.log ?? []).slice(logFrom).map((e: any) => e.message ?? String(e));
        if (log.includes(`Runner bypassed ${title}.`)) {
          const by = log.find((m: string) => /bypass|Physarum|Malandragem|Curupira|Alarm|Dobrado|Laser/i.test(m) && m !== `Runner bypassed ${title}.`);
          bypass = { credits: c0 - s.runner.credits, clicks: k0 - s.runner.clicks, counters: cnt0 - counterSum(s), cards: rig0 - rigOf(s).length, by };
        }
      }
      if (s.activeRun) {
        if (s.activeRun.isSuccessful || s.activeRun.breached) success = true;
        lastPos = s.activeRun.phase === 'approach_server' || s.activeRun.icePosition === null ? -1 : s.activeRun.icePosition;
      }
      if (!s.activeRun || s.winner) {
        const msgs = (s.log ?? []).slice(logFrom).map((e: any) => String(e.message ?? e));
        if (msgs.some((m: string) => m.startsWith('Run successful on') || m.includes('Breaching anyway'))) success = true;
        const jacked = msgs.some((m: string) => m.includes('Runner jacked out'));
        const archNow = [...s.corp.archives.faceUp, ...s.corp.archives.faceDown].filter(c => !arch0.has(c.instanceId));
        return {
          did: success ? 'access' : jacked ? 'jacked' : 'stopped',
          at: lastPos,
          value: t.evaluate(s, 'corp'),
          credits: c0 - s.runner.credits,
          clicks: k0 - s.runner.clicks,
          corpTrashed: archNow.length,
          runnerLost: rig0 - rigOf(s).length,
          stolen: s.runner.score - s0.runner.score,
          tags: s.runner.tags - s0.runner.tags,
          ...(bypass ? { bypass } : {}),
        };
      }
      if (s.activeRun.server !== server && !success) break;
      if (!g.step()) break;
    }
    const s: GameState = g.state;
    return { did: 'open', at: lastPos, value: t.evaluate(s.activeRun ? t.ended(s) : s, 'corp'), credits: c0 - s.runner.credits, clicks: k0 - s.runner.clicks, corpTrashed: 0, runnerLost: 0, stolen: 0, tags: 0 };
  } catch (e) {
    return { did: 'error', at: null, value: NaN, credits: 0, clicks: 0, corpTrashed: 0, runnerLost: 0, stolen: 0, tags: 0, err: (e as Error).message.slice(0, 80) };
  }
}
