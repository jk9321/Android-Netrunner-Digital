/**
 * Untangle U8 step 0 (brief /mnt/project-files/netrunner-ai/untangle/briefs/u8-step0-stoppers.md, rev 0): the Corp's run
 * stoppers, today's thresholds against one stop/let-in compare. Scripts only: no file under src/ changes.
 *
 * The copy (`tree`) is this checkout's src with text patches that change no value (each must match exactly once):
 *   corp/rez.ts   decideRez wrapped: with `globalThis.__u8` set (and not busy) the hook gets the window's view, the answer
 *                 and its time; `__u8pre` notes a rez picked before runStopper is reached; leoGain and serverImportance
 *                 exported for the census (today's numbers, read again on the same view).
 *   rezModel.ts   gotIn and ended exported (the let-in reader the build would name owner).
 *   prompts.ts    answerPrompt wrapped the same way for the Corp's prompts (Anoetic Void's, priced by runAnswer).
 * The hook (u8-count.ts) reads the window and runs the compare; it sets `busy` so its own simulate/answer calls are not
 * recorded, and catches everything so no throw reaches an AI catch (R-164 lesson).
 *
 * The compare (one stop/let-in reading, the brief's step 2): for each legal stopper, the board after using it (simulate,
 * then the Corp's prompts answered, at most three: leoGain's own after-board) against the let-in board, read three ways at
 * runDestination(run): gotIn (rezModel.ts), leoGain's letIn, and evaluate less runLoss. A stopper that ends the run is
 * valued evaluate(next(after)) as leoGain does; one that leaves the run going (Proprionegation, Perfect Recall) is read by
 * the same let-in reader on its after-board. Named blind spot: none of the three readers reads `protectedTitles`, so
 * Perfect Recall's after-board still counts the protected agenda stolen (the judge shows what it really saves).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';

type Patch = [file: string, from: string, to: string];
const G = '(globalThis as any)';

export const PATCHES: Patch[] = [
  [
    'src/ai/corp/rez.ts',
    'export function decideRez(state: GameState, cards: CardInstance[], synergy: boolean): GameAction | null {',
    `export function decideRez(state: GameState, cards: CardInstance[], synergy: boolean): GameAction | null {
  const h = ${G}.__u8;
  if (!h || h.busy) return decideRezInner(state, cards, synergy);
  ${G}.__u8pre = null;
  const t0 = performance.now();
  h.depth = (h.depth ?? 0) + 1;
  let r: GameAction | null;
  try {
    r = decideRezInner(state, cards, synergy);
  } finally {
    h.depth--;
  }
  h.rez(state, cards, synergy, r, performance.now() - t0, ${G}.__u8pre, h.depth);
  return r;
}
function decideRezInner(state: GameState, cards: CardInstance[], synergy: boolean): GameAction | null {`,
  ],
  [
    'src/ai/corp/rez.ts',
    "  if (best) return { type: 'REZ_CARD', player: 'corp', cardInstanceId: best.card.instanceId };\n  return run.phase === 'approach_server'",
    `  if (best) {\n    ${G}.__u8pre = best.card.instanceId;\n    return { type: 'REZ_CARD', player: 'corp', cardInstanceId: best.card.instanceId };\n  }\n  return run.phase === 'approach_server'`,
  ],
  ['src/ai/corp/rez.ts', 'function leoGain(state: GameState, action: GameAction, synergy: boolean): number {', 'export function leoGain(state: GameState, action: GameAction, synergy: boolean): number {'],
  ['src/ai/corp/rez.ts', 'function serverImportance(state: GameState, server: ServerState | undefined, aware = false): number {', 'export function serverImportance(state: GameState, server: ServerState | undefined, aware = false): number {'],
  ['src/ai/rezModel.ts', 'function gotIn(state: GameState, spare: number): number {', 'export function gotIn(state: GameState, spare: number): number {'],
  ['src/ai/rezModel.ts', 'const ended = (state: GameState): GameState => ({ ...state, activeRun: null });', 'export const ended = (state: GameState): GameState => ({ ...state, activeRun: null });'],
  [
    'src/ai/prompts.ts',
    'export function answerPrompt(state: GameState, side: SideCode, memory?: RunnerMemory, synergy = false, at?: ChainAt): GameAction {\n  return at ?',
    `export function answerPrompt(state: GameState, side: SideCode, memory?: RunnerMemory, synergy = false, at?: ChainAt): GameAction {
  const h = ${G}.__u8;
  if (!h || h.busy || side !== 'corp') return answerPromptInner(state, side, memory, synergy, at);
  const t0 = performance.now();
  h.depth = (h.depth ?? 0) + 1;
  let r: GameAction;
  try {
    r = answerPromptInner(state, side, memory, synergy, at);
  } finally {
    h.depth--;
  }
  h.prompt(state, r, synergy, performance.now() - t0, h.depth);
  return r;
}
function answerPromptInner(state: GameState, side: SideCode, memory?: RunnerMemory, synergy = false, at?: ChainAt): GameAction {
  return at ?`,
  ],
];

/** One copy of src/ under `dir`, patched. */
export function makeTree(dir: string): string {
  const root = resolve(dir);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync('src', join(root, 'src'), { recursive: true });
  for (const [f, from, to] of PATCHES) {
    const path = join(root, f);
    const text = readFileSync(path, 'utf8');
    if (text.split(from).length !== 2) throw new Error(`a patch does not match once in ${f}: ${from.slice(0, 70)}`);
    writeFileSync(path, text.replace(from, to));
  }
  return root;
}

type Fn = (...a: any[]) => any;
export interface Tree {
  createAgent: Fn;
  leoGain: Fn;
  serverImportance: Fn;
  perfectRecallTarget: Fn;
  gotIn: Fn;
  ended: Fn;
  runLoss: Fn;
  evaluate: Fn;
  simulate: Fn;
  answerPrompt: Fn;
  runDestination: Fn;
  rezCandidates: Fn;
  core: any;
  clear: () => void;
}

export async function loadTree(dir: string): Promise<Tree> {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  // One at a time: vite-node never settles concurrent imports of one circular graph
  const mods: any[] = [];
  for (const p of ['ai/index.ts', 'ai/playout.ts', 'ai/corp/rez.ts', 'ai/rezModel.ts', 'ai/prompts.ts', 'ai/corp/pools.ts', 'ai/evaluate.ts', 'core/index.ts', 'core/engine/priority.ts', 'ai/handValues.ts', 'ai/effectValues.ts', 'ai/valueModel.ts', 'ai/iceValues.ts'])
    mods.push(await m(p));
  const [ai, po, rez, model, prompts, pools, evalM, core, prio, hv, ev, vm, iv] = mods;
  return {
    createAgent: ai.createAgent,
    leoGain: rez.leoGain,
    serverImportance: rez.serverImportance,
    perfectRecallTarget: rez.perfectRecallTarget,
    gotIn: model.gotIn,
    ended: model.ended,
    runLoss: pools.runLoss,
    evaluate: evalM.evaluate,
    simulate: prompts.simulate,
    answerPrompt: prompts.answerPrompt,
    runDestination: prio.runDestination,
    rezCandidates: po.rezCandidates,
    core,
    clear: () => {
      hv.clearHandCaches?.();
      ev.clearDamageThreats?.();
      vm.clearBuildTargets?.();
      iv.clearDeckShares?.();
      vm.valueLoops?.clear?.();
    },
  };
}

/** The stoppers by code (B-1001 is in no path today: F111). Anoetic Void (30050) is a prompt, read separately. */
export const STOPPERS: Record<string, string> = { '35035': 'LEO', '35048': 'Proprionegation', '36045': 'RedRoom', '36035': 'PerfectRecall', '36058': 'EventHorizon', '34065': 'B1001' };
export const AV_MSG = 'Anoetic Void: pay 2 credits';

export const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x === Infinity ? 'inf' : x === -Infinity ? '-inf' : String(x));
export const codeOf = (t: Tree, s: GameState, a: GameAction) => (a?.type === 'USE_ABILITY' ? t.core.findCardAnywhere(s, (a as any).cardInstanceId)?.cardCode : undefined);

/** The legal stopper abilities on a board. */
export function legalStoppers(t: Tree, s: GameState): GameAction[] {
  return (t.core.getLegalActions(s, 'corp') as GameAction[]).filter(a => a.type === 'USE_ABILITY' && STOPPERS[codeOf(t, s, a)]);
}

const next = (st: GameState): GameState => (st.runner.clicks > 0 ? st : { ...st, activePlayer: 'corp' });

/** The run redirected to the server it will breach (leoGain's `breached`). */
function breachedOf(t: Tree, s: GameState): GameState {
  const run = s.activeRun!;
  const id = t.runDestination(run);
  return id === run.server ? s : { ...s, activeRun: { ...run, server: id, redirectToHq: false } };
}

export type Reader = 'gotIn' | 'leo' | 'rl';
export const READERS: Reader[] = ['gotIn', 'leo', 'rl'];

/** The let-in board, Corp view, read three ways at runDestination. */
export function letIn(t: Tree, s: GameState, r: Reader): number {
  if (!s.activeRun) return t.evaluate(next(s), 'corp');
  const breached = breachedOf(t, s);
  if (r === 'gotIn') return t.gotIn(breached, breached.runner.credits);
  if (r === 'rl') return t.evaluate(s, 'corp') - t.runLoss(breached);
  // leoGain's letIn, verbatim
  const server = s.corp.servers[t.runDestination(s.activeRun)];
  if (!server) return t.evaluate(s, 'corp') - t.runLoss(breached);
  const agendas = server.root.filter((c: any) => t.core.cardDef(c).type_code === 'agenda');
  if (agendas.length > 0) {
    const stolen = structuredClone(s);
    const root = stolen.corp.servers[server.id].root;
    for (const a of agendas) {
      const i = root.findIndex((c: any) => c.instanceId === a.instanceId);
      stolen.runner.scoreArea.push(...root.splice(i, 1));
      stolen.runner.score += t.core.cardDef(a).agenda_points ?? 0;
    }
    stolen.activeRun = null;
    return t.evaluate(next(stolen), 'corp');
  }
  return t.evaluate(s, 'corp') - t.runLoss(breached);
}

/** leoGain's after-board: the action simulated, then the Corp's prompts answered (at most three). */
export function afterBoard(t: Tree, s: GameState, a: GameAction, synergy: boolean): GameState | null {
  let after = t.simulate(s, a);
  for (let i = 0; after && i < 3 && t.core.activePrompt(after)?.side === 'corp'; i++) after = t.simulate(after, t.answerPrompt(after, 'corp', undefined, synergy));
  return after ?? null;
}

/** The after-board's worth under reader r: evaluate(next) when the run ended, else the same let-in reader. */
export function afterValue(t: Tree, after: GameState, r: Reader): number {
  return after.activeRun ? letIn(t, after, r) : t.evaluate(next(after), 'corp');
}

export interface Judge {
  arm: string;
  stolen: number;
  corpScored: number;
  accessed: number;
  installedLost: number;
  hqDelta: number;
  archivesDelta: number;
  runnerCredits: number;
  runnerClicks: number;
  corpCreditsDelta: number;
  runEnded: boolean;
  winner: string | null;
  steps: number;
  stopperGone?: boolean;
  stopperCounters?: number;
  evalInfo: number;
}

const installedCount = (s: GameState) => Object.values(s.corp.servers).reduce((n: number, v: any) => n + v.root.length + v.ice.length, 0);
const archivesCount = (s: GameState) => s.corp.archives.faceUp.length + s.corp.archives.faceDown.length;

/**
 * One engine continuation (the checkout's own src, fresh Normal agents, RULE-SCRIPT-RULES) from `s` after `first`, to the
 * end of the Runner's turn (the Corp active with no run, a winner, or the step cap). Facts only; evalInfo is the Corp's
 * evaluate of the end board, reported for information, not used by the judge.
 */
export function judgeArm(
  core: { executeAction: Fn; findCardAnywhere: Fn },
  GameRunner: any,
  createAgent: Fn,
  evaluate: Fn,
  s: GameState,
  first: GameAction,
  arm: string,
  stopperId?: string,
): Judge | { arm: string; err: string } {
  let st: GameState;
  try {
    st = core.executeAction(structuredClone(s), first);
  } catch (e) {
    return { arm, err: String((e as Error).message).slice(0, 120) };
  }
  const g = new GameRunner(st, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let n = 0;
  for (; n < 600; n++) {
    const x = g.state as GameState;
    if (x.winner || (x.activePlayer === 'corp' && !x.activeRun)) break;
    try {
      if (!g.step()) break;
    } catch (e) {
      return { arm, err: String((e as Error).message).slice(0, 120) };
    }
  }
  const e = g.state as GameState;
  let accessed = 0;
  for (let i = s.log.length; i < e.log.length; i++) if ((e.log[i] as any)?.event === 'access') accessed++;
  const stopper = stopperId ? core.findCardAnywhere(e, stopperId) : undefined;
  const installed = stopper ? Object.values(e.corp.servers).some((v: any) => [...v.root, ...v.ice].some((c: any) => c.instanceId === stopperId)) || e.corp.identity?.instanceId === stopperId || e.corp.scoreArea.some((c: any) => c.instanceId === stopperId) : false;
  return {
    arm,
    stolen: e.runner.score - s.runner.score,
    corpScored: e.corp.score - s.corp.score,
    accessed,
    installedLost: installedCount(s) - installedCount(e),
    hqDelta: e.corp.hq.length - s.corp.hq.length,
    archivesDelta: archivesCount(e) - archivesCount(s),
    runnerCredits: e.runner.credits,
    runnerClicks: e.runner.clicks,
    corpCreditsDelta: e.corp.credits - s.corp.credits,
    runEnded: !e.activeRun,
    winner: e.winner ?? null,
    steps: n,
    ...(stopperId && { stopperGone: !installed, stopperCounters: stopper ? Object.values(stopper.tokens ?? {}).reduce((a: number, b: any) => a + Number(b || 0), 0) : 0 }),
    evalInfo: Math.round(evaluate(e, 'corp') * 100) / 100,
  };
}

export const key = (a: GameAction | null | undefined) => (a ? JSON.stringify(Object.fromEntries(Object.entries(a).sort())) : 'null');
