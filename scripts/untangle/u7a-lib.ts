/**
 * Untangle U7a step 0 (brief /mnt/project-files/netrunner-ai/untangle/briefs/u7a-rez-reads-walk-bypass.md, rev 1 wins;
 * red team u7a/redteam/findings.md): the asked copy of src/ and the Corp-form ask of the Runner's in-run reading.
 *
 * Scripts only: no file under src/ changes. The copy (`tree`) is this checkout's src with text patches that change
 * nothing while `U7A.mode` is 'old' and `U7A.count` is off (each patch must match exactly once):
 *   rezModel.ts   `U7A` (the switch); modelRezParts in mode 'new' reads U7A.ask (one ask on `after`, S3) instead of
 *                 runBypassed: a free bypass is today's bypassed branch, a paid bypass is a toll of its price (S1: the
 *                 Runner poorer by its credits on `after`, plus a non-credit price as value, as throughIce adds an unpaid
 *                 toll), anything else today's encounter branch;
 *   corp/rez.ts   countedRez:61 in mode 'new' reads the same ask: only a free bypass is 'pass'; decideRez with
 *                 U7A.count on (mode 'old') answers both ways and returns the old answer (U7A.both: the reply's count).
 *
 * U7A.ask (S2, rev 1 item 2): the Runner's own in-run decision, `runner/inRun.ts` walkRunAction with a fresh LineHolder,
 * under asSide('runner'), on `after` (the Corp's view with the rez played as modelRezParts plays it), no RunnerMemory (the
 * Corp has none, M2), wary as the Runner reads it, inRunStats off (M8). Gated (rev 1 item 5): asked only where a bypass can
 * happen at this ice on `after` (a rig bypass mode that fits it, a hosted bypasser whose unlessSubtype it lacks, a run's
 * first-ice use); elsewhere 'none' without asking. No line (refused) = not bypassed (rev 1 item 6), counted.
 * The walk's work counters (walkWork, evalCalls) are put back after a 'new' answer made inside a count, so the old answer
 * the copy plays is cut by U1w's cap as it would be without the count.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CardInstance, GameAction, GameState } from '../../src/core';

type Patch = [file: string, from: string, to: string];

export const PATCHES: Patch[] = [
  [
    'src/ai/rezModel.ts',
    'export function modelRezGain(',
    "// eslint-disable-next-line @typescript-eslint/no-explicit-any\nexport const U7A: any = { mode: 'old', count: false };\nexport function modelRezGain(",
  ],
  [
    'src/ai/rezModel.ts',
    '  if (runBypassed(after, rezzed)) return { pass, rez: restOfRun(after, run.icePosition - 1, synergy), stops: false };',
    "  if (U7A.mode === 'new') {\n    const w = U7A.ask(state, ice);\n    if (w.cls === 'free') return { pass, rez: restOfRun(after, run.icePosition - 1, synergy), stops: false };\n    if (w.cls === 'paid') {\n      const poorer: GameState = { ...after, runner: { ...after.runner, credits: after.runner.credits - w.credits } };\n      return { pass, rez: restOfRun(poorer, run.icePosition - 1, synergy) + w.value, stops: false };\n    }\n  } else if (runBypassed(after, rezzed)) return { pass, rez: restOfRun(after, run.icePosition - 1, synergy), stops: false };",
  ],
  ['src/ai/corp/rez.ts', "import { modelRezGain, runBypassed } from '../rezModel';", "import { U7A, modelRezGain, runBypassed } from '../rezModel';"],
  [
    'src/ai/corp/rez.ts',
    "  if (runBypassed(view, up)) return rezEffectOf(cardDef(ice).code) ? null : 'pass';",
    "  if (U7A.mode === 'new' ? U7A.ask(state, ice).cls === 'free' : runBypassed(view, up)) return rezEffectOf(cardDef(ice).code) ? null : 'pass';",
  ],
  [
    'src/ai/corp/rez.ts',
    'export function decideRez(state: GameState, cards: CardInstance[], synergy: boolean): GameAction | null {',
    "export function decideRez(state: GameState, cards: CardInstance[], synergy: boolean): GameAction | null {\n  if (U7A.count && U7A.mode === 'old') return U7A.both(state, cards, synergy, decideRezInner);\n  return decideRezInner(state, cards, synergy);\n}\nfunction decideRezInner(state: GameState, cards: CardInstance[], synergy: boolean): GameAction | null {",
  ],
];

/** The golden boards' lib in the copy (hand traces): a hook at its corpRez window, and the board's name. */
export const GOLDEN_PATCHES: Patch[] = [
  ['scripts/runner-rework/facts-golden-lib.ts', '        const pick = agent.chooseRez(st, cands);', '        (globalThis as any).__u7aWindow?.(st, ice);\n        const pick = agent.chooseRez(st, cands);'],
  ['scripts/runner-rework/facts-golden-lib.ts', '  const read = readers(b, opts(b));', "  (globalThis as any).__u7aBoard = `${board.case} / ${board.branch}`;\n  (globalThis as any).__u7aTwin = false;\n  const read = readers(b, opts(b));"],
  ['scripts/runner-rework/facts-golden-lib.ts', '  const twin = readers(t, ', '  (globalThis as any).__u7aTwin = true;\n  const twin = readers(t, '],
];

/** One copy of src/ (and, with `golden`, the golden lib and the test helpers it reads) under `dir`, patched. */
export function makeTree(dir: string, golden = false): string {
  const root = resolve(dir);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync('src', join(root, 'src'), { recursive: true });
  const patches = [...PATCHES];
  if (golden) {
    mkdirSync(join(root, 'scripts/runner-rework'), { recursive: true });
    mkdirSync(join(root, 'tests'), { recursive: true });
    cpSync('scripts/runner-rework/facts-golden-lib.ts', join(root, 'scripts/runner-rework/facts-golden-lib.ts'));
    for (const f of ['helpers.ts', 'sampleDecks.ts']) cpSync(join('tests', f), join(root, 'tests', f));
    patches.push(...GOLDEN_PATCHES);
  }
  for (const [f, from, to] of patches) {
    const path = join(root, f);
    const text = readFileSync(path, 'utf8');
    if (text.split(from).length !== 2) throw new Error(`a patch does not match once in ${f}: ${from.slice(0, 70)}`);
    writeFileSync(path, text.replace(from, to));
  }
  return root;
}

type Fn = (...a: any[]) => any;
export interface Tree {
  dir: string;
  U7A: any;
  createAgent: Fn;
  GameRunner: any;
  rezCandidates: Fn;
  countedRez: Fn;
  modelRezGain: Fn;
  runBypassed: Fn;
  simulate: Fn;
  answerPrompt: Fn;
  walkRunAction: Fn;
  inRunStats: { on: boolean };
  asSide: Fn;
  tuning: { wary: boolean };
  CARDS: Record<string, any>;
  plannedSubroutines: Fn;
  runClick: Fn;
  bypassModes: Fn;
  counterWorthOf: Fn;
  runnerEffect: Fn;
  iceSubtypes: Fn;
  core: any;
  walkWork: { q: number; w: number };
  evalCalls: { n: number };
  corpDecisionView: Fn;
  runnerView: Fn;
  decisionContext: Fn;
  clear: () => void;
}

export async function loadTree(dir: string): Promise<Tree> {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  // One at a time: vite-node never settles concurrent imports of one circular graph
  const mods: any[] = [];
  for (const p of ['ai/index.ts', 'ai/playout.ts', 'ai/corp/rez.ts', 'ai/rezModel.ts', 'ai/prompts.ts', 'ai/runner/inRun.ts', 'ai/pricing.ts', 'ai/synergy.ts', 'ai/cards/index.ts', 'ai/runs.ts', 'ai/effectValues.ts', 'core/engine/ice.ts', 'core/index.ts', 'ai/walk/traversal.ts', 'ai/evaluate.ts', 'ai/turnPlanner.ts', 'ai/handValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts'])
    mods.push(await m(p));
  const [ai, po, rez, model, prompts, inRun, pricing, syn, cards, runs, ev, ice, core, trav, evalM, tp, hv, vm, iv] = mods;
  return {
    dir,
    U7A: model.U7A,
    createAgent: ai.createAgent,
    GameRunner: po.GameRunner,
    rezCandidates: po.rezCandidates,
    countedRez: rez.countedRez,
    modelRezGain: model.modelRezGain,
    runBypassed: model.runBypassed,
    simulate: prompts.simulate,
    answerPrompt: prompts.answerPrompt,
    walkRunAction: inRun.walkRunAction,
    inRunStats: inRun.inRunStats,
    asSide: pricing.asSide,
    tuning: syn.tuning,
    CARDS: cards.CARDS,
    plannedSubroutines: runs.plannedSubroutines,
    runClick: runs.runClick,
    bypassModes: runs.bypassModes,
    counterWorthOf: ev.counterWorthOf,
    runnerEffect: ev.runnerEffect,
    iceSubtypes: ice.iceSubtypes,
    core,
    walkWork: trav.walkWork,
    evalCalls: evalM.evalCalls,
    corpDecisionView: tp.corpDecisionView,
    runnerView: tp.runnerDecisionView,
    decisionContext: hv.decisionContext,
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

// ------------------------------------------------------------------------------------------------ the Corp-form ask
export interface Answer {
  /** free / paid: the line bypasses this ice; encounter: it has no bypass step for it; refused: no line (= not bypassed);
   * none: not asked (the gate: no bypass can happen here), or no board after the rez */
  cls: 'free' | 'paid' | 'encounter' | 'refused' | 'none';
  credits: number;
  value: number;
  gate: string[];
  by?: string;
  /** encounter: what the line does at this ice (break / toll / jack before / nothing) */
  line?: string;
  ms?: number;
}

const rigOf = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];

/** The rez played on the Corp's view as modelRezParts plays it: the engine's rez, the Corp's prompts answered. */
export function afterRez(t: Tree, state: GameState, ice: CardInstance): { after: GameState; rezzed: CardInstance } | undefined {
  const run = state.activeRun;
  if (!run || run.icePosition === null) return undefined;
  let after = t.simulate(state, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId });
  for (let i = 0; after && i < 3 && t.core.activePrompt(after)?.side === 'corp'; i++) after = t.simulate(after, t.answerPrompt(after, 'corp', undefined, true));
  if (!after?.activeRun) return undefined;
  const rezzed = after.corp.servers[run.server]?.ice.find((c: CardInstance) => c.instanceId === ice.instanceId);
  return rezzed?.isRezzed ? { after, rezzed } : undefined;
}

/** Rev 1 item 5: where a bypass can happen at this ice on `after`. */
export function gateOf(t: Tree, after: GameState, ice: CardInstance): string[] {
  const g: string[] = [];
  const types: string[] = t.iceSubtypes(ice, after);
  for (const p of after.runner.rig.programs) {
    const b = t.CARDS[p.cardCode]?.holdFacts?.hostBypass;
    if (b && p.hostedOnId === ice.instanceId && !types.includes(b.unlessSubtype)) g.push(`host:${p.cardCode}`);
  }
  for (const m of t.bypassModes(after, [ice])) if (m.fits.length) g.push(`rig:${m.code}#${m.mode}`);
  const run = after.activeRun!;
  const srcs = [run.eventCode, ...run.runEffects.map((e: any) => e.cardCode)].filter(Boolean) as string[];
  for (const c of srcs) if (t.CARDS[c]?.runFacts?.firstIce) g.push(`first:${c}`);
  return g;
}

/** The price of the line's bypass step at this ice (S1): credits paid, and a non-credit price as value (credits). */
function priceOf(t: Tree, after: GameState, ice: CardInstance, step: any, rig: string[]): { cls: 'free' | 'paid'; credits: number; value: number; by: string } {
  if (step.card === 'run') {
    const run = after.activeRun!;
    const src = [run.eventCode, ...run.runEffects.map((e: any) => e.cardCode)].find(c => c && t.CARDS[c]?.runFacts?.firstIce);
    const f = src ? t.CARDS[src].runFacts.firstIce : undefined;
    const clicks = !f ? 0 : step.mode <= 1 ? f.clicks : (f.next?.clicks ?? 0);
    const value = clicks * t.runClick(after);
    return { cls: clicks > 0 ? 'paid' : 'free', credits: 0, value, by: `run:${src ?? '?'}@${step.mode}:${clicks}clk` };
  }
  const id = rig[step.card];
  const card = rigOf(after).find(c => c.instanceId === id);
  if (!card) return { cls: 'paid', credits: 0, value: 0, by: `rig?${step.card}` };
  const host = t.CARDS[card.cardCode]?.holdFacts?.hostBypass;
  if (host && card.hostedOnId === ice.instanceId) {
    const credits = host.creditsPerSubroutine * t.plannedSubroutines(after, ice).length;
    return { cls: credits > 0 ? 'paid' : 'free', credits, value: 0, by: `host:${card.cardCode}:${credits}cr` };
  }
  const mode = t.CARDS[card.cardCode]?.runFacts?.bypass?.[step.mode];
  const cost = mode?.cost ?? {};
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

/** What the line does at this ice when it does not bypass it. */
function lineAt(line: any[], ice: string): string {
  const here = line.filter(s => s.ice === ice || (s.kind === 'jack' && String(s.after).startsWith(ice)));
  if (!here.length) return line.some(s => s.kind === 'jack') ? 'jack-or-nothing' : 'nothing';
  return here.map(s => (s.kind === 'toll' ? `toll:${s.answer}` : s.kind)).join(',');
}

/** The Runner's in-run reading asked in the Corp's form at the approached ice once rezzed (S2), memoized per decision board. */
export function walkAnswer(t: Tree, state: GameState, ice: CardInstance): Answer & { after?: GameState; rezzed?: CardInstance } {
  const a = afterRez(t, state, ice);
  if (!a) return { cls: 'none', credits: 0, value: 0, gate: ['noAfter'] };
  const gate = gateOf(t, a.after, a.rezzed);
  if (!gate.length) return { cls: 'none', credits: 0, value: 0, gate, ...a };
  const holder: any = {};
  const was = t.inRunStats.on;
  t.inRunStats.on = false;
  const at = performance.now();
  try {
    t.asSide('runner', () => t.walkRunAction(a.after, t.core.getLegalActions(a.after, 'runner'), undefined, t.tuning.wary, holder));
  } finally {
    t.inRunStats.on = was;
  }
  const ms = performance.now() - at;
  if (!holder.last) return { cls: 'refused', credits: 0, value: 0, gate, ms, ...a };
  const step = holder.last.at.line.find((s: any) => s.kind === 'bypass' && s.ice === a.rezzed.instanceId);
  if (!step) return { cls: 'encounter', credits: 0, value: 0, gate, line: lineAt(holder.last.at.line, a.rezzed.instanceId), ms, ...a };
  const p = t.asSide('runner', () => priceOf(t, a.after, a.rezzed, step, holder.last.at.rig));
  return { ...p, gate, ms, ...a };
}

/** Installs U7A.ask on the tree: one ask per decision board and ice (keyed on the board's runner object, which countedRez's
 * hand-flipped view shares with the state modelRezParts gets), and the walk counters put back (see the file comment). */
export function installAsk(t: Tree, sink: { asks: number; gated: number; ms: number }) {
  const memo = new WeakMap<object, Map<string, Answer>>();
  t.U7A.ask = (state: GameState, ice: CardInstance): Answer => {
    let m = memo.get(state.runner);
    if (!m) memo.set(state.runner, (m = new Map()));
    const hit = m.get(ice.instanceId);
    if (hit) return hit;
    sink.asks++;
    const w = walkAnswer(t, state, ice);
    if (w.cls !== 'none') sink.gated++;
    sink.ms += w.ms ?? 0;
    const out: Answer = { cls: w.cls, credits: w.credits, value: w.value, gate: w.gate, by: w.by, line: w.line, ms: w.ms };
    m.set(ice.instanceId, out);
    return out;
  };
}

/** Today's two answers (runBypassed on countedRez's hand-flipped view, and on `after`). */
export function oldAnswers(t: Tree, state: GameState, ice: CardInstance): { view: boolean; after: boolean | null } {
  const run = state.activeRun!;
  const server = state.corp.servers[run.server];
  const up = { ...ice, isRezzed: true };
  const view: GameState = { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [server.id]: { ...server, ice: server.ice.map(c => (c.instanceId === ice.instanceId ? up : c)) } } } };
  const a = afterRez(t, state, ice);
  return { view: t.runBypassed(view, up), after: a ? t.runBypassed(a.after, a.rezzed) : null };
}

export interface WindowRec {
  scope: string;
  ice: { code: string; title: string; pos: number; of: number; id: string };
  server: string;
  old: { view: boolean; after: boolean | null };
  walk: Answer;
  counted: { old: string | null; new: string | null };
  gain: { old: number | string | null; new: number | string | null };
  pick: { old: string; new: string };
  changed: boolean;
  corpCredits: number;
  runnerCredits: number;
}

/**
 * U7A.both: decideRez answered both ways (mode old, then new), the old answer returned. Per ice candidate at an
 * approach-ice window, where either answer could differ (gated, or today's runBypassed says bypassed on either board),
 * a record; elsewhere the new answer is the old one by construction (not asked). `scope` names who decides.
 */
export function installBoth(t: Tree, scope: () => string, sink: (r: WindowRec) => void, stats: Record<string, number>) {
  t.U7A.both = (state: GameState, cards: CardInstance[], synergy: boolean, inner: (...a: any[]) => GameAction | null) => {
    const old = inner(state, cards, synergy);
    // The work the answers below cost is put back (the cap cuts the old answer's decision as without the count)
    const work = { q: t.walkWork.q, w: t.walkWork.w, n: t.evalCalls.n };
    try {
      return both(state, cards, synergy, inner, old);
    } finally {
      t.U7A.mode = 'old';
      t.walkWork.q = work.q;
      t.walkWork.w = work.w;
      t.evalCalls.n = work.n;
    }
  };
  const both = (state: GameState, cards: CardInstance[], synergy: boolean, inner: (...a: any[]) => GameAction | null, old: GameAction | null) => {
    const run = state.activeRun;
    const sc = scope();
    stats[`windows:${sc}`] = (stats[`windows:${sc}`] ?? 0) + 1;
    if (!run || run.phase !== 'approach_ice' || !synergy) return old;
    const ice = cards.find(c => t.core.cardDef(c).type_code === 'ice' && !c.isRezzed);
    if (!ice) return old;
    stats[`iceWindows:${sc}`] = (stats[`iceWindows:${sc}`] ?? 0) + 1;
    const ob = oldAnswers(t, state, ice);
    const w = t.U7A.ask(state, ice) as Answer;
    if (w.cls === 'none' && !ob.view && !ob.after) return old;
    stats[`recorded:${sc}`] = (stats[`recorded:${sc}`] ?? 0) + 1;
    let gNew: number | string | null = null;
    let gOld: number | string | null = null;
    const cOld: string | null = t.countedRez(state, ice);
    if (cOld === null) gOld = r2(t.modelRezGain(state, ice, synergy));
    t.U7A.mode = 'new';
    const neu: GameAction | null = inner(state, cards, synergy);
    const cNew: string | null = t.countedRez(state, ice);
    if (cNew === null) gNew = r2(t.modelRezGain(state, ice, synergy));
    t.U7A.mode = 'old';
    const sv = state.corp.servers[run.server];
    sink({
      scope: sc,
      ice: { code: ice.cardCode, title: t.core.cardDef(ice).title, pos: run.icePosition!, of: sv.ice.length, id: ice.instanceId },
      server: run.server,
      old: ob,
      walk: w,
      counted: { old: cOld, new: cNew },
      gain: { old: gOld, new: gNew },
      pick: { old: key(old), new: key(neu) },
      changed: key(old) !== key(neu),
      corpCredits: state.corp.credits,
      runnerCredits: state.runner.credits,
    });
    return old;
  };
}

/**
 * (iii) What the Runner plays after the rez (the brief's step 0 item 2, the red team's S6 (iii)): on the real state, the
 * rez made, the copy's fresh Normal Runner (and Corp, old mode) play on until the encounter with this ice is over.
 * Returns bypassed / encountered (with the credits and clicks spent there) / jacked / ended / noEncounter.
 */
export function playedAfterRez(t: Tree, real: GameState, ice: CardInstance): { did: string; credits: number; clicks: number; by?: string; held?: boolean; step?: string | null } {
  const was = t.U7A.count;
  t.U7A.count = false;
  try {
    t.clear();
    let s = t.core.executeAction(structuredClone(real), { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId });
    const runner = t.createAgent('runner', 'normal');
    const g = new t.GameRunner(s, { corp: t.createAgent('corp', 'normal'), runner });
    // Who answers the bypass (the Runner coordinator's split): a line held for this run as the encounter begins, and its step here
    let held: { held: boolean; step: string | null } | undefined;
    const title = t.core.cardDef(ice).title;
    const logFrom = (g.state.log ?? []).length;
    const c0 = g.state.runner.credits;
    const k0 = g.state.runner.clicks;
    let met = false;
    for (let n = 0; n < 200; n++) {
      s = g.state;
      const log = (s.log ?? []).slice(logFrom).map((e: any) => e.message ?? String(e));
      if (log.some((m: string) => m === `Runner bypassed ${title}.`)) {
        const by = log.find((m: string) => /bypass|Physarum|Malandragem|Curupira|Alarm|Dobrado/i.test(m) && m !== `Runner bypassed ${title}.`);
        return { did: 'bypassed', credits: c0 - s.runner.credits, clicks: k0 - s.runner.clicks, by, ...held };
      }
      const enc = s.activeRun?.encounter?.iceId === ice.instanceId;
      if (enc && !held) held = heldLine(runner, s, ice.instanceId);
      if (enc) met = true;
      if (met && !enc) return { did: s.activeRun?.isJackedOut ? 'jacked' : 'encountered', credits: c0 - s.runner.credits, clicks: k0 - s.runner.clicks, ...held };
      if (!s.activeRun) return { did: met ? 'encountered' : 'ended', credits: c0 - s.runner.credits, clicks: k0 - s.runner.clicks, ...held };
      if (!met && s.activeRun.isJackedOut) return { did: 'jacked', credits: 0, clicks: 0 };
      if (!g.step()) break;
    }
    return { did: met ? 'encountered' : 'noEncounter', credits: c0 - g.state.runner.credits, clicks: k0 - g.state.runner.clicks };
  } catch (e) {
    return { did: `error ${(e as Error).message.slice(0, 60)}`, credits: 0, clicks: 0 };
  } finally {
    t.U7A.count = was;
  }
}

/** A Runner agent's held line for the run under way (runner/inRun.ts runKey), read only: held, and its step at this ice. */
export function heldLine(agent: any, s: GameState, ice: string): { held: boolean; step: string | null } {
  const last = agent?.walkLine?.last;
  const k = `${s.turnNumber}|${s.runsThisTurn.length}|${s.activeRun?.server}`;
  if (!last || last.key !== k) return { held: false, step: null };
  const st = last.at.line.find((x: any) => (x.kind === 'bypass' || x.kind === 'break') && x.ice === ice);
  return { held: true, step: st ? st.kind : null };
}
