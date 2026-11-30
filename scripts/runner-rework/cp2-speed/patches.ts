/** F143/F144 trace trees: passive hooks on a scratch copy of src (no line of logic changes). */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';

const G = '(globalThis as any)';
export type Patch = [string, string, string];
export const TRACE: Patch[] = [
  ['ai/walk/traversal.ts', '  private approach(ws: S, j: number, pos: number): V {', `  private approach(ws: S, j: number, pos: number): V {\n    ${G}.__f143?.n?.();`],
  [
    'ai/walk/traversal.ts',
    '  private encounter(ws0: S, ice: SearchIce, next: (w: S) => V, at: Step): V {',
    `  private encounter(ws0: S, ice: SearchIce, next: (w: S) => V, at: Step): V {\n    ${G}.__f143?.n?.();`,
  ],
  ['ai/walk/traversal.ts', '  private breach(ws: S, j: number): V {', `  private breach(ws: S, j: number): V {\n    ${G}.__f143?.n?.();`],
  [
    'ai/walk/traversal.ts',
    '    const key = `${at}|${this.wsKey(ws, j)}`;\n    const hit = this.memo.get(key);\n    if (hit !== undefined) return hit;',
    '    const key = `${at}|${this.wsKey(ws, j)}`;\n    const hit = this.memo.get(key);\n    if (hit !== undefined) {\n      ' +
      G +
      '.__f143?.hit?.();\n      return hit;\n    }\n    ' +
      G +
      '.__f143?.miss?.(key, pos, ws);',
  ],
  ['ai/runner/runLine.ts', '  const start = startOf(q, outside);\n', `  const start = startOf(q, outside);\n  ${G}.__f143?.q?.(q, start, state, server, options, opts);\n`],
  [
    'ai/runner/runLine.ts',
    'function askRun(state: GameState, server: string, options: RunOptions, opts: LineOptions): Asked {',
    `function askRun(state: GameState, server: string, options: RunOptions, opts: LineOptions): Asked {\n  const __h = ${G}.__f143;\n  if (__h?.wrap) return __h.wrap(() => __askRun(state, server, options, opts), state, server, options, opts);\n  return __askRun(state, server, options, opts);\n}\nfunction __askRun(state: GameState, server: string, options: RunOptions, opts: LineOptions): Asked {`,
  ],
];
export function makeTree(root: string, patches: Patch[]): string {
  const dir = join(root, 'tree');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // SRC_REF=<commit>: the tree's src from that commit (the base arm of a pair), else the working tree's
  if (process.env.SRC_REF) execSync(`git archive ${process.env.SRC_REF} src | tar -x -C ${JSON.stringify(dir)}`);
  else cpSync('src', join(dir, 'src'), { recursive: true });
  for (const [f, at, to] of patches) {
    const p = join(dir, 'src', f);
    const text = readFileSync(p, 'utf8');
    if (text.split(at).length !== 2) throw new Error(`patch does not match once in ${f}: ${at.slice(0, 80)}`);
    writeFileSync(
      p,
      text.replace(at, () => to),
    );
  }
  return dir;
}

/** Prototypes, read by replay.ts (PROTO=1): the shortfall's key without the marks its worth never reads. */
export const PROTO: Patch[] = [
  [
    'ai/runner/runLine.ts',
    '    keyTail: ws => `|${ws.pool}|${ws.damage},${ws.core},${ws.discard}|${ws.bounced}|${ws.noSteal ? 1 : 0}|${ws.labels}`,',
    '    keyTail: ws => ((globalThis as any).__f143marks ? `|${ws.pool}|${ws.bounced}` : `|${ws.pool}|${ws.damage},${ws.core},${ws.discard}|${ws.bounced}|${ws.noSteal ? 1 : 0}|${ws.labels}`),',
  ],
];

/** F144 trace: answerPrompt at the top of a chain (no `at`) is wrapped; evaluate calls are counted. */
export const MUSE: Patch[] = [
  [
    'ai/prompts.ts',
    '  return at ? legalAnswer(state, side, memory, synergy, at) : withChainWork(state, w => legalAnswer(state, side, memory, synergy, w));',
    '  const __h = (globalThis as any).__f144;\n  if (__h?.wrap && !at) return __h.wrap(() => withChainWork(state, w => legalAnswer(state, side, memory, synergy, w)), state, side);\n  return at ? legalAnswer(state, side, memory, synergy, at) : withChainWork(state, w => legalAnswer(state, side, memory, synergy, w));',
  ],
  [
    'ai/evaluate.ts',
    'export function evaluate(',
    'export function evaluate(...__a: Parameters<typeof __evaluate>): ReturnType<typeof __evaluate> {\n  (globalThis as any).__f144?.ev?.();\n  return __evaluate(...__a);\n}\nfunction __evaluate(',
  ],
];

/**
 * The F143 prototype (trace.ts PROTO=1), switched by globals so one tree serves both arms: `__f143kind` (the shortfall's
 * kind-only worth: the marks out of the key), `__f143lab` (the default worth: the labels as their price total), `__f143memo`
 * (the kind-only question memoized on its walk input, a global map).
 */
export const PROTO_ALL: Patch[] = [
  ['ai/runner/walkWorth.ts', 'function labelPrice(state: GameState, label: string): number {', 'export function labelPrice(state: GameState, label: string): number {'],
  [
    'ai/runner/runLine.ts',
    '    keyTail: ws => `|${ws.pool}|${ws.damage},${ws.core},${ws.discard}|${ws.bounced}|${ws.noSteal ? 1 : 0}|${ws.labels}`,',
    '    keyTail: ws => { const P = globalThis as any; if (P.__f143on && P.__f143kindNow) return `|${ws.pool}|${ws.bounced}`; const lab = P.__f143on && P.__f143labNow ? P.__f143labNow(ws.labels) : ws.labels; return `|${ws.pool}|${ws.damage},${ws.core},${ws.discard}|${ws.bounced}|${ws.noSteal ? 1 : 0}|${lab}`; },',
  ],
  [
    'ai/runner/runLine.ts',
    '  const start = startOf(q, outside);\n',
    `  const start = startOf(q, outside);
  const __P = globalThis as any;
  let __mk: string | undefined;
  if (__P.__f143on && opts.worth && opts.line === false) {
    __mk = JSON.stringify([q.target, q.board, start, q.entry, q.locked, ['card', 'program', 'resource', 'hardware', 'resourceOrHardware', 'nonBreakerProgram'].map(w => q.trashable(w as any))]);
    const hit = (__P.__f143memo ??= new Map()).get(__mk);
    if (hit !== undefined) return { worth: hit, reaches: false, first: null, line: [], end: null, rig, plans: q.board.plans };
  }
  __P.__f143kindNow = !!opts.worth;
  const __lp = new Map<string, number>();
  __P.__f143labNow = opts.worth ? undefined : (ls: string[]) => { let s = 0; for (const l of ls) { let v = __lp.get(l); if (v === undefined) __lp.set(l, (v = labelPrice(state, l))); s += v; } return s; };
  if (__mk !== undefined) {
    const v = ask(q, NUMBERS, opts.worth!, -1e6, start, new Map());
    __P.__f143memo.set(__mk, v);
    return { worth: v, reaches: false, first: null, line: [], end: null, rig, plans: q.board.plans };
  }
`,
  ],
  [
    'ai/runner/runLine.ts',
    "import { endParts, endWorth, flatlineLoss, outsidePrice, type BreachMemo, type EndParts } from './walkWorth';",
    "import { endParts, endWorth, flatlineLoss, outsidePrice, labelPrice, type BreachMemo, type EndParts } from './walkWorth';",
  ],
];

/** F144 probe: each scored answer of the generic chain, with its score and depth. */
export const MUSE_SCORES: Patch[] = [
  [
    'ai/prompts.ts',
    '    if (score > bestScore || (score === bestScore && deckTie(state, action, best))) {',
    '    (globalThis as any).__f144?.scored?.(state, prompt, action, score, at.depth);\n    if (score > bestScore || (score === bestScore && deckTie(state, action, best))) {',
  ],
];

/** F144 probe: the chain budget's redo (ChainBudgetOut: the prompt scored again at one step), and the pass of each score. */
export const MUSE_BUDGET: Patch[] = [
  [
    'ai/prompts.ts',
    '    if (chainStats.on) bump(chainStats.capped, sourceOf(state));',
    '    if (chainStats.on) bump(chainStats.capped, sourceOf(state));\n    (globalThis as any).__f144?.redo?.(state, work.used);',
  ],
  [
    'ai/prompts.ts',
    '    (globalThis as any).__f144?.scored?.(state, prompt, action, score, at.depth);',
    '    (globalThis as any).__f144?.scored?.(state, prompt, action, score, at.depth, at.work.oneStep);',
  ],
];

/**
 * Rev 2's D prototype (ruling on rev 1, 16:45Z; red team D-1, D-2, D-6), scratch trees only: the bound is a member of the
 * Runner's reading (`bound`, `reverse`, read from globals as the reading is made: `__dB`, `__dRev`); the traversal
 * counts its own nodes per ask (approach, encounter, breach) and, past the bound, stops trying more of the Runner's
 * break sets and plans (at least one is walked; Corp and chance nodes are walked in full); `reverse` walks the break
 * sets from everything broken down. The Corp's reading has no `bound`.
 */
export const D_PROTO: Patch[] = [
  [
    'ai/walk/traversal.ts',
    'export class Traversal<V, S extends WalkState = WalkState> {',
    'export class Traversal<V, S extends WalkState = WalkState> {\n  __dn = 0;\n  __cut(best: V): boolean {\n    const B = (this.r as any).bound;\n    return B !== undefined && this.__dn > B && best !== this.r.fail;\n  }',
  ],
  ['ai/walk/traversal.ts', '  private approach(ws: S, j: number, pos: number): V {', '  private approach(ws: S, j: number, pos: number): V {\n    this.__dn++;'],
  ['ai/walk/traversal.ts', '  private encounter(ws0: S, ice: SearchIce, next: (w: S) => V, at: Step): V {', '  private encounter(ws0: S, ice: SearchIce, next: (w: S) => V, at: Step): V {\n    this.__dn++;'],
  ['ai/walk/traversal.ts', '  private breach(ws: S, j: number): V {', '  private breach(ws: S, j: number): V {\n    this.__dn++;'],
  [
    'ai/walk/traversal.ts',
    '    for (let set = 0; set < (ice.resolving ? 1 : 1 << open.length); set++) {\n',
    '    for (let s0 = 0; s0 < (ice.resolving ? 1 : 1 << open.length); s0++) {\n      const set = (this.r as any).reverse && !ice.resolving ? (1 << open.length) - 1 - s0 : s0;\n      if (this.__cut(best)) break;\n',
  ],
  ['ai/walk/traversal.ts', '            if (this.usable(w2, p)) best = this.r.runner', '            if (this.__cut(best)) break;\n            if (this.usable(w2, p)) best = this.r.runner'],
  ['ai/runner/runLine.ts', '    mark: markOf,\n', '    mark: markOf,\n    ...({ bound: (globalThis as any).__dB, reverse: (globalThis as any).__dRev } as any),\n'],
];

/**
 * F144 (i) prototype (ruling on rev 2, 2026-11-30 17:10Z), switched by `__f144i` ({ N, K, real(prompt, side), decide(full,
 * cut, state, prompt, side) }): a prompt at the top of its chain (depth 0, not already at one step) with N or more distinct
 * answers, answered inside a ranking (not the real game's prompt: `real`), scores every answer at one step, then scores in
 * full the top K of those and every answer whose board waits on its own follow-up step (a prompt of the same side from the
 * same card: Muse's trojan host step). The best of the fully scored answers is the pick (ties as today). `decide` runs
 * today's scoring, the cut one, or both (count mode).
 */
export const I_PROTO: Patch[] = [
  [
    'ai/prompts.ts',
    'function scoredAnswer(state: GameState, side: SideCode, prompt: Prompt, memory: RunnerMemory | undefined, synergy: boolean, at: ChainAt): GameAction | undefined {\n',
    `function scoredAnswer(state: GameState, side: SideCode, prompt: Prompt, memory: RunnerMemory | undefined, synergy: boolean, at: ChainAt): GameAction | undefined {
  const I = (globalThis as any).__f144i;
  if (!I || at.depth !== 0 || at.work.oneStep) return __scoredFull(state, side, prompt, memory, synergy, at);
  const opts = promptAnswers(state, side, synergy);
  if (new Set(opts.map(a => JSON.stringify(a))).size < I.N || I.real(prompt, side)) return __scoredFull(state, side, prompt, memory, synergy, at);
  return I.decide(() => __scoredFull(state, side, prompt, memory, synergy, at), () => __scoredCut(state, side, prompt, memory, synergy, at, I.K), state, prompt, side, at);
}
function __scoredCut(state: GameState, side: SideCode, prompt: Prompt, memory: RunnerMemory | undefined, synergy: boolean, at: ChainAt, K: number): GameAction | undefined {
  const options = promptAnswers(state, side, synergy);
  let best: GameAction | undefined = options[0];
  let bestScore = -Infinity;
  const skip = bypassSkips(state, side, prompt, memory, synergy);
  const simulated = side === 'corp' ? runAfters.get(state) : undefined;
  const one: ChainAt = { work: { left: Infinity, used: 0, oneStep: true }, depth: 0 };
  const rows: { action: GameAction; after: GameState; fin: (s: number) => number; waits: boolean; one: number }[] = [];
  for (const action of options) {
    const after = simulated?.get(JSON.stringify(action)) ?? simulate(state, action);
    if (!after) continue;
    const fin = (s: number) => {
      if (side === 'corp') s += freeRezSaving(state, after);
      if (skip && after.activeRun?.encounter?.iceId === skip.iceId) s -= skip.cost;
      return s;
    };
    const w = activePrompt(after);
    const waits = !!w && w.side === side && 'source' in w && 'source' in prompt && w.source.instanceId === prompt.source.instanceId;
    rows.push({ action, after, fin, waits, one: waits ? NaN : scoreAnswer(state, prompt, action, after, side, memory, synergy, one, fin) });
  }
  const top = new Set(rows.filter(r => !r.waits).sort((a, b) => b.one - a.one).slice(0, K));
  (globalThis as any).__f144i.rows?.(rows.length, rows.filter(r => r.waits).length);
  for (const r of rows) {
    if (!r.waits && !top.has(r)) continue;
    const score = scoreAnswer(state, prompt, r.action, r.after, side, memory, synergy, at, r.fin);
    if (score > bestScore || (score === bestScore && deckTie(state, r.action, best!))) {
      bestScore = score;
      best = r.action;
    }
  }
  return best;
}
function __scoredFull(state: GameState, side: SideCode, prompt: Prompt, memory: RunnerMemory | undefined, synergy: boolean, at: ChainAt): GameAction | undefined {
`,
  ],
];

/** E's count (2026-11-30 17:15Z): every askRun, passively wrapped by `__e151.wrap(f, state, server, options, opts)`. */
export const E_COUNT: Patch[] = [
  [
    'ai/runner/runLine.ts',
    'function askRun(state: GameState, server: string, options: RunOptions, opts: LineOptions): Asked {\n',
    `function askRun(state: GameState, server: string, options: RunOptions, opts: LineOptions): Asked {
  const __h = (globalThis as any).__e151;
  return __h ? __h.wrap(() => __askRun(state, server, options, opts), state, server, options, opts) : __askRun(state, server, options, opts);
}
function __askRun(state: GameState, server: string, options: RunOptions, opts: LineOptions): Asked {
`,
  ],
  ['ai/runner/runLine.ts', '  const start = startOf(q, outside);\n', '  const start = startOf(q, outside);\n  (globalThis as any).__e151?.walk?.(q, start, outside, TRASH_WHATS.map(w => q.trashable(w)));\n'],
];
