/**
 * Learned round 1 part 2 (Corp), step 0: a count, no src change (brief
 * /mnt/project-files/netrunner-ai/learned-round-1/part2-corp-stop-compare-brief.md, rev 1 rulings). Built from U8's
 * count (archive tag archive/ai-untangle-u8-count, scripts/untangle/u8-lib.ts and u8-count.ts).
 *
 * The copy (`tree`) is this checkout's src with text patches that change no value (each must match exactly once):
 *   corp/rez.ts       decideRez wrapped: with `globalThis.__p2` set (and not busy) the hook gets the window's view (the
 *                     Corp's decision view, in its frame), the answer and its time; `__p2pre` notes a rez picked before
 *                     runStopper is reached; leoUse and serverImportance exported (today's numbers, read again).
 *   rezModel.ts       gotIn exported (a let-in reader, item 3).
 *   runner/walkView.ts the stopper gather's card-loss callback reads `globalThis.__p2walk.loss` when set (S4 (i): a
 *                     trashed ice at iceWorth in the Runner's view, plus stopCardKept for a trashSelf card).
 *   walk/stoppers.ts  a counter use's loss reads `globalThis.__p2walk.counter` when set (S1: n x counterWorth).
 * With the globals unset every patched function is today's. The source games are played by this checkout's src.
 *
 * The compare (rev 1 items 1-4, S1-S3, M3, M4): for each legal stopper use, gain = value(after) - stopCost - letIn(now).
 *   letIn, four forms (M4's commits): L0 leoUse's letIn lifted as is (commit 1); L1 + protectedTitles (commit 2: a
 *   protected title is not stolen; runLoss reads a clone with the protected copies swapped for a non-agenda placeholder,
 *   so its pool keeps its size); L2 + F184's next() on the central branch (commit 3: letInValue). Plus U8's gotIn and
 *   runLoss readers (item 3, today's beta, no protectedTitles).
 *   value(after): the run ended, evaluate(next(after)); the run going on (Proprionegation's redirect, Perfect Recall's
 *   titles), the same letIn form on the after-board (M3: the Archives run read as a breach, a stated limit; its hold is
 *   recorded).
 *   stopCost: 0 for counter (S1, evaluate's counterWorth already charges it), trashBioroid, removeTag; stopCardKept for
 *   trashSelf. Gains are recorded at cost 0 so the sum can apply any stopCardKept.
 *   Rerun gate: recorded per use (Runner clicks left on the after-board and serverHold restOfTurn false), with whether
 *   another stopper use is left for this run's server this turn (S3 option 2), so the sum applies rev 0's gate or S3's.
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
    'export function decideRez(state: GameState, cards: CardInstance[]): GameAction | null {',
    `export function decideRez(state: GameState, cards: CardInstance[]): GameAction | null {
  const h = ${G}.__p2;
  if (!h || h.busy) return decideRezInner(state, cards);
  ${G}.__p2pre = null;
  const t0 = performance.now();
  h.depth = (h.depth ?? 0) + 1;
  let r: GameAction | null;
  try {
    r = decideRezInner(state, cards);
  } finally {
    h.depth--;
  }
  h.rez(state, cards, r, performance.now() - t0, ${G}.__p2pre, h.depth);
  return r;
}
function decideRezInner(state: GameState, cards: CardInstance[]): GameAction | null {`,
  ],
  [
    'src/ai/corp/rez.ts',
    "  if (best) return { type: 'REZ_CARD', player: 'corp', cardInstanceId: best.card.instanceId };\n  return run.phase === 'approach_server'",
    `  if (best) {\n    ${G}.__p2pre = best.card.instanceId;\n    return { type: 'REZ_CARD', player: 'corp', cardInstanceId: best.card.instanceId };\n  }\n  return run.phase === 'approach_server'`,
  ],
  ['src/ai/corp/rez.ts', 'function leoUse(state: GameState, action: GameAction): { gain: number; after?: GameState } {', 'export function leoUse(state: GameState, action: GameAction): { gain: number; after?: GameState } {'],
  ['src/ai/corp/rez.ts', 'function serverImportance(state: GameState, server: ServerState | undefined): number {', 'export function serverImportance(state: GameState, server: ServerState | undefined): number {'],
  ['src/ai/rezModel.ts', 'function gotIn(state: GameState, spare: number, at: string | null | undefined): number {', 'export function gotIn(state: GameState, spare: number, at: string | null | undefined): number {'],
  [
    'src/ai/runner/walkView.ts',
    "c => corpCardValue(c, state, 'runner', true), () => cardRate(state, 'corp', 'now'));",
    `c => (${G}.__p2walk ? ${G}.__p2walk.loss(c, state) : corpCardValue(c, state, 'runner', true)), () => cardRate(state, 'corp', 'now'));`,
  ],
  [
    'src/ai/walk/stoppers.ts',
    "counter: { kind: cost.counter, n: cost.n }, uses: [{ ice: false, rezzed: true, loss: 0 }] });",
    `counter: { kind: cost.counter, n: cost.n }, uses: [{ ice: false, rezzed: true, loss: ${G}.__p2walk ? ${G}.__p2walk.counter(card, cost, state) : 0 }] });`,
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
  leoUse: Fn;
  serverImportance: Fn;
  perfectRecallTarget: Fn;
  gotIn: Fn;
  runLoss: Fn;
  stakeServer: Fn;
  stealPrice: Fn;
  certainWin: Fn;
  stealWins: Fn;
  serverHold: Fn;
  serverStoppers: Fn;
  counterWorth: Fn;
  iceWorth: Fn;
  evaluate: Fn;
  /** corpCardValue(card, state, 'runner', true): the walk's loss for a card today. */
  evaluateCard: Fn;
  simulate: Fn;
  answerPrompt: Fn;
  rezCandidates: Fn;
  runLine: Fn;
  inRunOptions: Fn;
  runnerDecisionView: Fn;
  asSide: Fn;
  inDecision: Fn;
  CARDS: Record<string, any>;
  core: any;
  clear: () => void;
}

export async function loadTree(dir: string): Promise<Tree> {
  const m = (p: string) => import(/* @vite-ignore */ join(dir, 'src', p));
  // One at a time: vite-node never settles concurrent imports of one circular graph
  const mods: any[] = [];
  const paths = ['ai/index.ts', 'ai/playout.ts', 'ai/corp/rez.ts', 'ai/rezModel.ts', 'ai/prompts.ts', 'ai/corp/pools.ts', 'ai/evaluate.ts', 'core/index.ts', 'ai/valueModel.ts', 'ai/corp/hold.ts', 'ai/walk/stoppers.ts', 'ai/counterValues.ts', 'ai/iceValues.ts', 'ai/runner/runLine.ts', 'ai/runner/inRun.ts', 'ai/turnPlanner.ts', 'ai/pricing.ts', 'ai/handValues.ts', 'ai/cards/index.ts', 'ai/effectValues.ts', 'ai/synergy.ts', 'ai/oracle.ts'];
  for (const p of paths) mods.push(await m(p));
  const [ai, po, rez, model, prompts, pools, evalM, core, vm, hold, stoppers, cv, iv, rl, inRun, tp, pricing, hv, cards, ev, syn, oracle] = mods;
  return {
    createAgent: ai.createAgent,
    leoUse: rez.leoUse,
    serverImportance: rez.serverImportance,
    perfectRecallTarget: rez.perfectRecallTarget,
    gotIn: model.gotIn,
    runLoss: pools.runLoss,
    stakeServer: pools.stakeServer,
    stealPrice: pools.stealPrice,
    certainWin: pools.certainWin,
    stealWins: vm.stealWins,
    serverHold: hold.serverHold,
    serverStoppers: stoppers.serverStoppers,
    counterWorth: cv.counterWorth,
    iceWorth: iv.iceWorth,
    evaluate: evalM.evaluate,
    evaluateCard: (c: any, st: any) => evalM.corpCardValue(c, st, 'runner', true),
    simulate: prompts.simulate,
    answerPrompt: prompts.answerPrompt,
    rezCandidates: po.rezCandidates,
    runLine: rl.runLine,
    inRunOptions: inRun.inRunOptions,
    runnerDecisionView: tp.runnerDecisionView,
    asSide: pricing.asSide,
    inDecision: hv.inDecision,
    CARDS: cards.CARDS,
    core,
    clear: () => {
      hv.clearHandCaches();
      ev.clearDamageThreats();
      iv.clearDeckShares();
      vm.clearBuildTargets();
      syn.clearOwnCache?.();
      oracle.clearPlayedOut?.();
      vm.valueLoops?.clear?.();
      pricing.installTop?.({ known: { corp: null, runner: null }, anchor: null });
    },
  };
}

/** The stoppers by code (Anoetic Void, a prompt, is out of scope: F171a stays in prompts.ts). */
export const STOPPERS: Record<string, string> = { '35035': 'LEO', '35048': 'Proprionegation', '36045': 'RedRoom', '36035': 'PerfectRecall', '36058': 'EventHorizon', '34065': 'B1001' };
/** A non-agenda placeholder for a protected copy (Hedge Fund, an operation): runLoss's pool keeps its size (M4). */
export const PLACEHOLDER = '30075';

export const r2 = (x: number): number | string => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x === Infinity ? 'inf' : x === -Infinity ? '-inf' : String(x));
export const codeOf = (t: Tree, s: GameState, a: GameAction | null | undefined): string | undefined => (a?.type === 'USE_ABILITY' ? t.core.findCardAnywhere(s, (a as any).cardInstanceId)?.cardCode : undefined);

/** The legal stopper abilities on a board. */
export function legalStoppers(t: Tree, s: GameState): GameAction[] {
  return (t.core.getLegalActions(s, 'corp') as GameAction[]).filter(a => a.type === 'USE_ABILITY' && STOPPERS[codeOf(t, s, a) ?? '']);
}

const next = (st: GameState): GameState => (st.runner.clicks > 0 ? st : { ...st, activePlayer: 'corp' });
const ended = (st: GameState): GameState => ({ ...st, activeRun: null });
const isAgenda = (t: Tree, c: any) => t.core.cardDef(c).type_code === 'agenda';

/** M4's protectedTitles read: the board with every protected copy (anywhere) swapped for the placeholder; `state` unchanged. */
function shielded(t: Tree, s: GameState): GameState {
  const titles = new Set(s.activeRun?.protectedTitles ?? []);
  if (!titles.size) return s;
  const c = structuredClone(s);
  const swap = (list: any[]) => list.forEach(x => isAgenda(t, x) && titles.has(t.core.cardDef(x).title) && (x.cardCode = PLACEHOLDER));
  swap(c.corp.hq);
  swap(c.corp.rd);
  swap(c.corp.archives.faceUp);
  swap(c.corp.archives.faceDown);
  for (const v of Object.values(c.corp.servers) as any[]) swap(v.root);
  return c;
}

export type Form = 'L0' | 'L1' | 'L2' | 'gotIn' | 'rl';
export const FORMS: Form[] = ['L0', 'L1', 'L2', 'gotIn', 'rl'];

/**
 * The let-in value on `s` (a run under way, the Corp's view and frame), by form. L0 is leoUse's letIn as is: root
 * agendas stolen (a winning set the Runner may not steal priced by stealPrice, F173), else evaluate - runLoss.
 */
export function letIn(t: Tree, s: GameState, form: Form): number {
  const run = s.activeRun;
  if (!run) return t.evaluate(next(s), 'corp');
  const at = t.stakeServer(run);
  const server = at ? s.corp.servers[at] : undefined;
  if (form === 'gotIn') return t.gotIn(s, s.runner.credits, at);
  if (form === 'rl' || !server) return t.evaluate(s, 'corp') - t.runLoss(s);
  const prot = form !== 'L0';
  const titles = new Set(prot ? (run.protectedTitles ?? []) : []);
  const agendas = server.root.filter((c: any) => isAgenda(t, c) && !titles.has(t.core.cardDef(c).title));
  const rootPoints = agendas.reduce((n: number, a: any) => n + (t.core.cardDef(a).agenda_points ?? 0), 0);
  if (agendas.length > 0 && t.stealWins(s, rootPoints) && !t.certainWin(s, server.id, 1)) {
    const gone = structuredClone(s);
    const root = gone.corp.servers[server.id].root;
    for (const a of agendas) root.splice(root.findIndex((c: any) => c.instanceId === a.instanceId), 1);
    gone.activeRun = null;
    return t.evaluate(next(gone), 'corp') - t.stealPrice(s, rootPoints);
  }
  if (agendas.length > 0) {
    const stolen = structuredClone(s);
    const root = stolen.corp.servers[server.id].root;
    for (const a of agendas) {
      stolen.runner.scoreArea.push(...root.splice(root.findIndex((c: any) => c.instanceId === a.instanceId), 1));
      stolen.runner.score += t.core.cardDef(a).agenda_points ?? 0;
    }
    stolen.activeRun = null;
    if (t.stealWins(s, rootPoints)) stolen.winner = 'runner';
    return t.evaluate(next(stolen), 'corp');
  }
  const loss = t.runLoss(prot ? shielded(t, s) : s);
  return (form === 'L2' ? t.evaluate(next(ended(s)), 'corp') : t.evaluate(s, 'corp')) - loss;
}

/** leoUse's after-board: the action simulated, then the Corp's prompts answered (at most three). */
export function afterBoard(t: Tree, s: GameState, a: GameAction): GameState | null {
  let after = t.simulate(s, a);
  for (let i = 0; after && i < 3 && t.core.activePrompt(after)?.side === 'corp'; i++) after = t.simulate(after, t.answerPrompt(after, 'corp'));
  return after ?? null;
}

/** The after-board's worth under `form`: evaluate(next) when the run ended, else the same let-in form on it. */
export function afterValue(t: Tree, after: GameState, form: Form): number {
  return after.activeRun ? letIn(t, after, form) : t.evaluate(next(after), 'corp');
}

/**
 * S3: another stopper use left for this run's server this turn on the after-board (run over): an end the Corp's
 * gather reads (serverStoppers: counters, once-per-turn flags, LEO's targets, rezzed cards), or a rezzed card with a
 * redirect or titles counter still hosted.
 */
export function otherUseLeft(t: Tree, after: GameState, server: string): boolean {
  const b = ended(after);
  if (t.serverStoppers(b, server, false, (c: any) => t.CARDS[c.cardCode]?.stopper, () => 0, () => 0).length > 0) return true;
  return (Object.values(b.corp.servers) as any[]).some(v =>
    v.root.some((c: any) => {
      const f = t.CARDS[c.cardCode]?.stopper;
      return c.isRezzed && f && f.cost.kind === 'counter' && f.effect.kind !== 'endRun' && (c.tokens?.[f.cost.counter] ?? 0) >= f.cost.n;
    }),
  );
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
}

const installedCount = (s: GameState) => Object.values(s.corp.servers).reduce((n: number, v: any) => n + v.root.length + v.ice.length, 0);
const archivesCount = (s: GameState) => s.corp.archives.faceUp.length + s.corp.archives.faceDown.length;

/**
 * One engine continuation (the checkout's own src, fresh Normal agents, RULE-SCRIPT-RULES) from `s` after `first`, to the
 * end of the Runner's turn (the Corp active with no run, a winner, or the step cap). Facts only (U8's judge).
 */
export function judgeArm(core: { executeAction: Fn; findCardAnywhere: Fn }, GameRunner: any, createAgent: Fn, s: GameState, first: GameAction, arm: string, stopperId?: string): Judge | { arm: string; err: string } {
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
  };
}
