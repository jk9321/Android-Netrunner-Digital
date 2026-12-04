/**
 * Untangle U9 step 0 (brief /mnt/project-files/netrunner-ai/untangle/briefs/u9-step0-can-get-in.md, rev 0): the trees the
 * count (u9-count.ts) and the lockstep (u9-lockstep.ts) build. Text patches on scratch copies of a src, never on the
 * repo's src (as trees.ts). Each patch must match exactly once (a stop otherwise), unless marked optional.
 *
 *  - EXPORTS (the count's eval tree): passOdds and ownIce exported, and passOdds' branch per ice reported to
 *    `globalThis.__u9tr` when set (u unrezzed, p paid, t tanked, b blocked). No value changes.
 *  - READS (every lockstep tree it matches): `globalThis.__u9read(name)` at the top of runSuccess and of Baker's entry,
 *    so a decision that reads the reader is known (the bar's "decisions where the reader is read").
 *  - F139s, R162s: the two cliff arms (brief item 4; script patches, measurement only). Each calls
 *    `globalThis.__u9fire(name)` where it changes a value.
 *      F139s  serverStake: the planned stake goes to the most-iced remote holding no agenda, an asset in its root or not
 *             (today: only an empty root, board.ts mainRemote's "no asset"), at the larger of the two stakes. So a remote
 *             whose asset the Runner trashes keeps its planned stake: no cliff between "asset in the root" and "empty".
 *      R162s  iceWorth of a rezzed ice on the Runner's turn, outside a run: where its capped break cost at the clicks the
 *             Runner has differs by more than 5 from that at its full turn's clicks, the full turn's is read.
 * Arms A, B and C are real src changes on branches ai-untangle-u9-arm-a/-b/-c (never merged); u9-lockstep.ts takes their
 * src from git.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** [file under src, text, replacement, optional]; an empty text appends the replacement. */
export type Patch = [file: string, at: string, to: string, optional?: boolean];
const G = '(globalThis as any)';

export const EXPORTS: Patch[] = [
  ['ai/effectValues.ts', '', '\nexport { passOdds as __u9passOdds, ownIce as __u9ownIce, canTank as __u9canTank };\n'],
  ['ai/effectValues.ts', '      pass *= state.corp.credits >= 3 ? UNREZZED_PASS.rich : UNREZZED_PASS.broke;', `      pass *= state.corp.credits >= 3 ? UNREZZED_PASS.rich : UNREZZED_PASS.broke;\n      ${G}.__u9tr?.push('u');`],
  ['ai/effectValues.ts', '      pass *= 0.95;', `      pass *= 0.95;\n      ${G}.__u9tr?.push('p');`],
  ['ai/effectValues.ts', '      pass *= TANKED_PASS;', `      pass *= TANKED_PASS;\n      ${G}.__u9tr?.push('t');`],
  ['ai/effectValues.ts', '    } else pass *= BLOCKED_PASS;', `    } else {\n      pass *= BLOCKED_PASS;\n      ${G}.__u9tr?.push('b');\n    }`],
];

export const READS: Patch[] = [
  ['ai/effectValues.ts', 'export function runSuccess(state: GameState, serverId: string): number {', `export function runSuccess(state: GameState, serverId: string): number {\n  ${G}.__u9read?.('rs');`, true],
  ['ai/cards/vantagePoint.ts', "      const saved = Math.max(0, Math.min(4, Math.max(ice('hq'), ice('rd'))) - ice('archives'));", `      ${G}.__u9read?.('baker');\n      const saved = Math.max(0, Math.min(4, Math.max(ice('hq'), ice('rd'))) - ice('archives'));`, true],
];

export const F139S: Patch[] = [
  [
    'ai/iceValues.ts',
    '  if (server.root.length === 0 && server.isRemote && mainRemote(state)?.id === server.id) stake += plannedStake(state);\n  return stake;',
    `  const u9today = stake + (server.root.length === 0 && server.isRemote && mainRemote(state)?.id === server.id ? plannedStake(state) : 0);
  // U9 arm F139s: the most-iced remote holding no agenda (an empty root first on a tie) is where the next agenda goes
  let u9main: ServerState | null = null;
  for (const s of Object.values(state.corp.servers))
    if (s.isRemote && s.ice.length > 0 && !s.root.some(c => cardDef(c).type_code === 'agenda') && (!u9main || s.ice.length > u9main.ice.length || (s.ice.length === u9main.ice.length && s.root.length === 0 && u9main.root.length > 0))) u9main = s;
  const u9arm = u9main?.id === server.id ? Math.max(stake, plannedStake(state)) : stake;
  if (u9arm !== u9today) ${G}.__u9fire?.('F139');
  return u9arm;`,
  ],
];

export const R162S: Patch[] = [
  [
    'ai/iceValues.ts',
    '  if (ice.isRezzed) return RATES.ice + Math.min(iceStop(state), iceCost(state, ice)) * protects(original, ice, viewer);',
    `  if (ice.isRezzed) {
    const u9stop = iceStop(state);
    let u9cost = Math.min(u9stop, iceCost(state, ice));
    // U9 arm R162s: on the Runner's turn, outside a run, the break cost at the full turn's clicks where it differs by over 5
    if (state.activePlayer === 'runner' && !state.activeRun && state.runner.clicks < state.runner.maxClicks) {
      const full = Math.min(u9stop, iceCost({ ...state, runner: { ...state.runner, clicks: state.runner.maxClicks } }, ice));
      if (Math.abs(full - u9cost) > 5) {
        u9cost = full;
        ${G}.__u9fire?.('R162');
      }
    }
    return RATES.ice + u9cost * protects(original, ice, viewer);
  }`,
  ],
];

export const SCRIPT_ARMS: Record<string, Patch[]> = { F139s: F139S, R162s: R162S };

export function applyPatches(dir: string, patches: Patch[], what: string): string[] {
  const skipped: string[] = [];
  for (const [f, at, to, optional] of patches) {
    const path = join(dir, 'src', f);
    const text = readFileSync(path, 'utf8');
    if (at === '') {
      writeFileSync(path, text + to);
      continue;
    }
    if (text.split(at).length !== 2) {
      if (optional) {
        skipped.push(`${f}: ${at.slice(0, 60)}`);
        continue;
      }
      throw new Error(`${what}: a patch does not match once in ${f}: ${at.slice(0, 100)}`);
    }
    writeFileSync(path, text.replace(at, () => to));
  }
  return skipped;
}

/** A copy of `from` (a directory holding src) under root/name, patched. */
export function makeTree(root: string, name: string, patches: Patch[], from = '.'): { dir: string; skipped: string[] } {
  const dir = join(root, name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  cpSync(join(from, 'src'), join(dir, 'src'), { recursive: true });
  return { dir, skipped: applyPatches(dir, patches, `tree ${name}`) };
}

/** The playing agent's own fields onto `to` (an agent of another tree): plain data copied, Maps and Sets copied, class instances by their fields. */
export function copyFields(from: any, to: any) {
  for (const k of Object.keys(from)) {
    const v = from[k];
    // (A function is a wrapper the script put on the playing agent, never the agent's own data)
    if (typeof v === 'function') continue;
    if (v === null || typeof v !== 'object') to[k] = v;
    else if (v instanceof WeakMap || v instanceof WeakSet) continue;
    else if (v instanceof Map) to[k] = new Map(structuredClone([...v]));
    else if (v instanceof Set) to[k] = new Set(structuredClone([...v]));
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) to[k] = structuredClone(v);
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone({ ...v }));
  }
  return to;
}

/** Stopper cards (u8-lib.ts STOPPERS) and Anoetic Void: the "stoppers" class of a disagreement. */
export const STOPPER_CODES = new Set(['35035', '35048', '36045', '36035', '36058', '34065', '30050']);
export const BAKER = '36015';
export const r3 = (x: number) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : x > 0 ? 1e9 : -1e9);
