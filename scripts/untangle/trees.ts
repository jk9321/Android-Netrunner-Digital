/**
 * Untangle U0 (brief netrunner-ai/untangle/briefs/u0-counts.md): the trees both U0 scripts build. Text patches on scratch
 * copies of this checkout's src, never on the repo's src (as scripts/runner-rework/w2-arms.ts). Each patch must match
 * exactly once (a stop otherwise). Measurement only: no switch in src.
 *
 * Three kinds of patch:
 *  - HOOKS: passive calls to `globalThis.__u0h` (unset: no-ops), changing no value. The time tree carries them (u-time.ts).
 *  - TIMED: functions renamed and wrapped by `globalThis.__u0T` (scripts/speed-pass/step0.ts's mechanism), and the
 *    walk's node counters (`globalThis.__u0c`). Time tree only.
 *  - ARMS: the arms u-arms.ts asks (each a list of patches; an arm may name another arm's list to build on).
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export type Patch = [file: string, at: string, to: string];
const G = '(globalThis as any)';

// ------------------------------------------------------------------------------------------------ hooks (time tree)
export const HOOKS: Patch[] = [
  // Census (count 1, 5): the decision's source of the click. Called with ctx.counted: only the deciding Corp counts.
  ['ai/corp/core.ts', '    if (win) return { action: win, note: true };', `    if (win) {\n      ${G}.__u0h?.top?.(ctx.counted, 'winNow', { action: win });\n      return { action: win, note: true };\n    }`],
  ['ai/corp/core.ts', '    return chosen;\n  };', `    ${G}.__u0h?.choose?.(ctx.counted, { decided, turnStart, la: !!ctx.lookahead, lineFirst, money, planned, ranked, chosen, tf: !lineFirst && ctx.synergy && !!plan().tagFirst && ranked[0]?.action.type === 'TRASH_RESOURCE' && !!ranked[0].tagFirst });\n    return chosen;\n  };`],
  ['ai/corp/core.ts', '    if (!keepsScore(view, picked, score)) picked = score.first;', `    ${G}.__u0h?.top?.(ctx.counted, 'scoreNow', { kept: keepsScore(view, picked, score), action: keepsScore(view, picked, score) ? picked : score.first });\n    if (!keepsScore(view, picked, score)) picked = score.first;`],
  ['ai/corp/core.ts', '  const two = lineAsk(view, ctx.memory.heldLine, (lineFirst, later) => choose(later || !!lineFirst, lineFirst));', `  const two = lineAsk(view, ctx.memory.heldLine, (lineFirst, later) => choose(later || !!lineFirst, lineFirst));\n  ${G}.__u0h?.top?.(ctx.counted, 'two', two);`],
  // The planner: plan memory, too few candidates, the scored candidates (after contenders), the contenders' top two
  ['ai/turnPlanner.ts', '    memory.line.shift();', `    memory.line.shift();\n    ${G}.__u0h?.plan?.(side, 'memHit');`],
  ['ai/turnPlanner.ts', '  if (candidates.length <= 1 || clicksOf(state, side) <= 0) return null;', `  if (candidates.length <= 1 || clicksOf(state, side) <= 0) {\n    ${G}.__u0h?.plan?.(side, 'few');\n    return null;\n  }\n  ${G}.__u0h?.plan?.(side, 'ran');`],
  ['ai/turnPlanner.ts', '    if (side === \'corp\' && plan().replyContenders && ai.reply && sampledReply()) best = contenders(scored, side, synergy) ?? best;', `    if (side === 'corp' && plan().replyContenders && ai.reply && sampledReply()) best = contenders(scored, side, synergy) ?? best;\n    ${G}.__u0h?.scored?.(side, state, root, scored, best);`],
  ['ai/turnPlanner.ts', '  note(d => d.onClose?.(', `  ${G}.__u0h?.close?.(top, pick);\n  note(d => d.onClose?.(`],
  // The reply's samples: start, each step (runs on HQ), and the value
  ['ai/runnerReply.ts', '      let runnerTurn = false;', `      let runnerTurn = false;\n      ${G}.__u0h?.sampleStart?.(end, k);`],
  ['ai/runnerReply.ts', '          if (s.activeRun) ran.add(s.activeRun.server);', `          if (s.activeRun) ran.add(s.activeRun.server);\n          if (s.activeRun) ${G}.__u0h?.replyRun?.(s);`],
  ['ai/runnerReply.ts', '      values.push(value);', `      values.push(value);\n      ${G}.__u0h?.sampleEnd?.(value);`],
  // F136's pass picked
  ['ai/corp/candidates.ts', "      if (pass !== null && a === pass) tally('planner', 'passPicked');", `      if (pass !== null && a === pass) {\n        tally('planner', 'passPicked');\n        ${G}.__u0h?.passPicked?.(a);\n      }`],
];

/** Functions timed by name: [file, name, how] ('fn' a function declaration, 'const' an arrow function const). */
export const TIMED: [string, string, 'fn' | 'const'][] = [
  ['ai/corp/core.ts', 'decideIn', 'fn'],
  ['ai/corp/core.ts', 'lineAsk', 'fn'],
  ['ai/corp/placement.ts', 'place', 'fn'],
  ['ai/corp/placement.ts', 'twoTurn', 'fn'],
  ['ai/winNow.ts', 'winNowAction', 'fn'],
  ['ai/winNow.ts', 'scoreNowPlan', 'fn'],
  ['ai/incomeLine.ts', 'moneyPick', 'fn'],
  ['ai/turnPlanner.ts', 'planTurn', 'fn'],
  ['ai/turnPlanner.ts', 'playout', 'fn'],
  ['ai/turnPlanner.ts', 'contenders', 'fn'],
  ['ai/turnPlanner.ts', 'leafValue', 'fn'],
  ['ai/runnerReply.ts', 'runnerReply', 'fn'],
  ['ai/evaluate.ts', 'evaluate', 'fn'],
  ['ai/runner/runLine.ts', 'runLine', 'fn'],
  ['ai/runner/inRun.ts', 'walkRunAction', 'fn'],
  ['ai/corp/hold.ts', 'serverHold', 'fn'],
];
/** The walk's counters: questions (a Traversal built) and node visits (approach, encounter, breach). */
export const WALK_COUNTERS: Patch[] = [
  ['ai/walk/traversal.ts', '    this.st = !!r.step;', `    ${G}.__u0c?.('walkQ');\n    this.st = !!r.step;`],
  ['ai/walk/traversal.ts', '  private approach(ws: S, j: number, pos: number): V {', `  private approach(ws: S, j: number, pos: number): V {\n    ${G}.__u0c?.('walkN');`],
  ['ai/walk/traversal.ts', '  private encounter(ws0: S, ice: SearchIce, next: (w: S) => V, at: Step): V {', `  private encounter(ws0: S, ice: SearchIce, next: (w: S) => V, at: Step): V {\n    ${G}.__u0c?.('walkN');`],
  ['ai/walk/traversal.ts', '  private breach(ws: S, j: number): V {', `  private breach(ws: S, j: number): V {\n    ${G}.__u0c?.('walkN');`],
];

// ------------------------------------------------------------------------------------------------ arms (u-arms.ts)
const REPLY_ROW = "  reply: ['laterRanking', 'laterRun'],";
/** The reply reading the walk at every run decision (W2's variant C; R2.2: the reply that will ship). */
const C: Patch[] = [['ai/runner/callers.ts', REPLY_ROW, '  reply: [],']];
/** Salted reply seeds: every reply sample dealt from another index (the reply's deals only; the Corp's own view is unchanged). */
const SALT: Patch[] = [['ai/runnerReply.ts', '        guessHidden(end, k),', '        guessHidden(end, k + 7919),']];
const samples = (n: number): Patch => ['ai/runnerReply.ts', '  samples: 2,', `  samples: ${n},`];
const NO_GAP: Patch = ['ai/runnerReply.ts', '  contendGap: 4,', '  contendGap: Infinity,'];
/** plan.replyContenders is OFF on the tip (synergy.ts, since 2026-11-08): today's reply is REPLY.samples a line, no extra samples. */
const CONTENDERS_ON: Patch = ['ai/synergy.ts', '    replyContenders: false,', '    replyContenders: true,'];
/** Round-based allocation: contenders (switched on) replaced by the script's allocator (globalThis.__u0alloc_<arm>), round 1 one sample each. */
const rounds = (arm: string): Patch[] => [
  samples(1),
  CONTENDERS_ON,
  [
    'ai/turnPlanner.ts',
    'function contenders<T extends { action: GameAction; value: number; line: Line; ends: Ends }>(scored: T[], side: SideCode, synergy: boolean): T | null {',
    `function contenders<T extends { action: GameAction; value: number; line: Line; ends: Ends }>(scored: T[], side: SideCode, synergy: boolean): T | null {\n  const __alloc = ${G}.__u0alloc_${arm};\n  if (__alloc) return __alloc(scored, synergy, (s: GameState, leaf: (s: GameState) => number, from: number, count: number) => runnerReply(s, synergy, leaf, { from, count }), (r: T) => lineLeaf(side, r.ends.seen));`,
  ],
];
/** F138: the cards a planner line drew (root R&D now in HQ) dealt with R&D in each reply sample (guessHidden). */
const F138: Patch[] = [
  ['ai/turnPlanner.ts', "    const root = side === 'corp' ? corpDecisionView(state) : runnerDecisionView(state, ai.known);", `    const root = side === 'corp' ? corpDecisionView(state) : runnerDecisionView(state, ai.known);\n    if (side === 'corp') ${G}.__u0f138root = { seed: decisionSeed, ids: new Set(root.corp.rd.map(c => c.instanceId)) };`],
  [
    'ai/runnerReply.ts',
    '  const rd = shuffleRdKeeping(rng, [...state.corp.rd], fixed, common);\n',
    `  let rd = shuffleRdKeeping(rng, [...state.corp.rd], fixed, common);
  const __r = ${G}.__u0f138root;
  const __root: Set<string> | undefined = k < HIDDEN_DRAWN_K && __r && __r.seed === currentDecisionSeed() ? __r.ids : undefined;
  const __drawn = __root ? state.corp.hq.filter(c => __root.has(c.instanceId)) : [];
  let __hq = state.corp.hq;
  if (__drawn.length) {
    // the drawn cards and R&D's loose places are one pool; the drawn slots of HQ take the pool's first cards
    const loose = rd.filter((_, i) => !fixed.has(i));
    const pool = shuffleInPlace(rng, order([...__drawn, ...loose]));
    const into = new Map(__drawn.map((c, i) => [c.instanceId, pool[i]]));
    __hq = state.corp.hq.map(c => into.get(c.instanceId) ?? c);
    const rest = pool.slice(__drawn.length);
    rd = rd.map((c, i) => (fixed.has(i) ? c : rest.shift()!));
    ${G}.__u0f138n = (${G}.__u0f138n ?? 0) + 1;
  }
`,
  ],
  ['ai/runnerReply.ts', '  return { ...state, rng: createRng(rng.state), runner: { ...state.runner, grip, stack }, corp: { ...state.corp, rd, rdKnownToRunner } };', '  return { ...state, rng: createRng(rng.state), runner: { ...state.runner, grip, stack }, corp: { ...state.corp, hq: __hq, rd, rdKnownToRunner } };'],
  ['ai/runnerReply.ts', 'export const REPLY = {', 'const HIDDEN_DRAWN_K = 4096; // turnPlanner.ts HIDDEN_DRAW_SAMPLE: the Corp\'s own view is not a reply sample\nexport const REPLY = {'],
];

export const ARMS: Record<string, Patch[]> = {
  Bp: [],
  ctl: [],
  Bs: SALT,
  C,
  Cs: [...C, ...SALT],
  // The soft sources taken out of the deciding Corp's click (count 5): what the look-ahead alone would pick
  noMoney: [['ai/corp/core.ts', '    const money = !decided && ctx.counted && !turnStart ? moneyPick(view, planned ?? ranked[0]?.action) : null;', '    const money = null as GameAction | null;']],
  noTag: [['ai/corp/core.ts', "    if (!lineFirst && ctx.synergy && plan().tagFirst && ranked[0]?.action.type === 'TRASH_RESOURCE' && ranked[0].tagFirst) chosen = ranked[0].action;\n", '']],
  noVeto: [
    [
      'ai/corp/core.ts',
      '  const two = lineAsk(view, ctx.memory.heldLine, (lineFirst, later) => choose(later || !!lineFirst, lineFirst));',
      "  const two = lineAsk(view, ctx.memory.heldLine, (lineFirst, later) => choose(later || !!lineFirst, lineFirst));\n  if (ctx.counted && !two.later && !two.lineFirst && two.chosen && two.action !== two.chosen && two.held?.line.kind !== 'asset') two.action = two.chosen;",
    ],
  ],
  noPass: [['ai/corpAI.ts', 'intake: (open, k) => plannerIntake(open, k, pass.swap)', 'intake: (open, k) => plannerIntake(open, k)']],
  F138,
  // L-43's curve on arm C (count 4)
  C4: [...C, samples(4)],
  C4s: [...C, samples(4), ...SALT],
  C8: [...C, samples(8)],
  C8s: [...C, samples(8), ...SALT],
  // contenders on with no gap: the best two always get REPLY.extra (2) more samples (today's 2L plus 4)
  NG: [...C, CONTENDERS_ON, NO_GAP],
  NGs: [...C, CONTENDERS_ON, NO_GAP, ...SALT],
  R1: [...C, ...rounds('R1')],
  R1s: [...C, ...rounds('R1s'), ...SALT],
  R2: [...C, ...rounds('R2')],
  R2s: [...C, ...rounds('R2s'), ...SALT],
};

// ------------------------------------------------------------------------------------------------ building a tree
function edit(dir: string, f: string, fn: (text: string) => string) {
  const path = join(dir, 'src', f);
  writeFileSync(path, fn(readFileSync(path, 'utf8')));
}
export function applyPatches(dir: string, patches: Patch[], what: string) {
  for (const [f, at, to] of patches)
    edit(dir, f, text => {
      if (text.split(at).length !== 2) throw new Error(`${what}: a patch does not match once in ${f}: ${at.slice(0, 100)}`);
      return text.replace(at, () => to);
    });
}
/** step0.ts's timer: `name` renamed `__name` and a wrapper of that name calls globalThis.__u0T(name, __name, args). */
export function applyTimers(dir: string) {
  for (const [f, name, how] of TIMED)
    edit(dir, f, text => {
      const re = how === 'fn' ? new RegExp(`^(export )?function ${name}(<[^>(]*>)?\\(`, 'gm') : new RegExp(`^(export )?const ${name} = `, 'gm');
      const hits = text.match(re) ?? [];
      if (hits.length !== 1) throw new Error(`timer ${name}: ${hits.length} definitions in ${f}`);
      const exported = hits[0].startsWith('export ');
      const renamed = text.replace(re, m => m.replace(` ${name}`, ` __${name}`).replace(/^export /, how === 'const' ? '' : 'export '));
      return `${renamed}\n${exported ? 'export ' : ''}function ${name}(...a: any[]): any {\n  const w = ${G}.__u0T;\n  return w ? w('${name}', __${name}, a) : (__${name} as any)(...a);\n}\n`;
    });
}
export function makeTree(root: string, name: string, patches: Patch[], timed = false): string {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync('src', join(dir, 'src'), { recursive: true });
  applyPatches(dir, patches, `tree ${name}`);
  if (timed) applyTimers(dir);
  return dir;
}

// ------------------------------------------------------------------------------------------------ deals and helpers
export type Deal = { seed: number; corpDeck: string; runnerDeck: string };
/** The current bases' deal lists (g1 46375938025 batch, NRDB g1 46377390531): seed and decks only. */
export const RECORDS: Record<string, string> = { batch: '46375938025', nrdb: '46377390531' };
export function dealsOf(pools: string[], only: string[]): { pool: string; d: Deal }[] {
  const out: { pool: string; d: Deal }[] = [];
  for (const pool of pools) {
    const recs: Deal[] = JSON.parse(readFileSync(`scripts/untangle/deals-${RECORDS[pool]}.json`, 'utf8'));
    for (const d of recs) if (!only.length || only.includes(String(d.seed))) out.push({ pool, d });
  }
  return out;
}
export function readArgs() {
  for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
    const [k, v] = kv.split('=');
    process.env[k] = v;
  }
}
/** The Corp's agenda situation (turnPlanner.ts agendaKind, spec-search S1): 'installed', 'hq' or 'neither'. */
export function agendaKind(core: any, s: any): 'installed' | 'hq' | 'neither' {
  const isAgenda = (c: any) => core.cardDef(c).type_code === 'agenda';
  if (Object.values(s.corp.servers).some((v: any) => v.root.some(isAgenda))) return 'installed';
  return s.corp.hq.some(isAgenda) ? 'hq' : 'neither';
}
export const corpMain = (core: any, s: any): boolean => !s.winner && core.actingSide(s) === 'corp' && s.activePlayer === 'corp' && !s.activeRun && !core.activePrompt(s) && !s.turnStep;
export const key = (a: unknown) => JSON.stringify(a ?? null);
