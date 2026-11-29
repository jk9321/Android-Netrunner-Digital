/**
 * R-C1 Part 0 item 3 (brief netrunner-ai/runner-rework/briefs/rc1-part0-timing.md rev 0; reading rule
 * r-c1/timing/reading-rule.md, written before the first run): R-31 and the prototype of the Runner's reading, one script,
 * scripts only. Nothing under src changes: the script copies src into two trees (the method of speed-pass/step0.ts).
 *
 * THE TRAVERSAL IN rc1-timing-walk.ts IS A MEASURING TOOL: it and this script's arm B are deleted when W1 lands.
 *
 *  - Tree C (control): src copied, with hooks only (a wrapper of the same name that calls the original; off unless play 3
 *    turns them on): runScore, runRestWorth (runs.ts), runAction (runner/run.ts), planTurn (turnPlanner.ts); and exports
 *    of four private readers of runs.ts arm B needs (fitsIce, meets, onceFree, runFactsOf). No line of logic changes.
 *  - Tree B: tree C with hold.ts's class Walk replaced by a subclass of ReadingWalk bound to CORP (one traversal, the
 *    Corp's reading: today's numbers and cuts). On a tree where Walk is already the traversal (R-C1 W0 on), tree B is tree C.
 *  - ARM W (R-C1 W1 commit 4, bar-w1.md rule 5): W1's reading (src/ai/runner/runLine.ts, tree C's copy) beside arm B in
 *    play 3, on the same asks: at each ranking group of run decisions, runLine per server (W) and bestRun with the
 *    server-order bound (Wb); at each in-run decision, runLine from the live position with the line (Wrun; a refused ask
 *    counted by reason and not timed: a mid-resolution one, S6, the sum charges at arm W's mean in-run ask time of that
 *    kind; past the ice, another prompt open or the game over, nothing to decide, as arm B's trivial). Arm B first or arm W
 *    first alternates by top-level decision (in-run: by ask). Absent on a tree without runLine.ts.
 *  - Per deal: play 1 (tree C) and play 2 (tree B), order alternating by deal, the top-level decisions timed by kind
 *    (step0's classes); then play 3 (tree C, hooks on) with arm A (the Corp's walk asked 'thisRun' from the run's start,
 *    R-31) and arm B (the Runner's reading, with and without the server-order bound) at each Runner run decision, and arm
 *    B at each in-run decision, by caller kind (deciding, rollout, reply). The three games must be the same game.
 *
 *   SHARD=0/64 npx vite-node scripts/runner-rework/rc1-timing.ts -- POOL=batch,nrdb
 *   ARGS="POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/runner-rework/rc1-timing.ts
 * Summed by scripts/runner-rework/rc1-timing-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from './facts-trees';
import { ReadingWalk, StepCap, type EndKind, type RState, type Reading } from './rc1-timing-walk';

for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  process.env[k] = v;
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/rc1-timing', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 4000);
let maxSteps = MAX_STEPS;
const MAX_MS = Number(process.env.MAX_MS ?? Infinity);
/** Arm B's step cap per question (the reading rule, section 4). */
const CAP = Number(process.env.CAP ?? 200_000);
/** PLAYS=12 (D1 only), 3 (the arms only), default 123. */
const PLAYS = process.env.PLAYS ?? '123';
/** Warm-up: the shard's first deal played to WARM steps on every play before any timed play (JIT warmth for both trees). */
const WARM = Number(process.env.WARM ?? 300);
/** SAMPLES=n: the first n run-decision asks of each deal's play 3 printed (runScore's value beside arm A's and arm B's answers). */
const SAMPLES = Number(process.env.SAMPLES ?? 0);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const here = resolve('scripts/runner-rework');
// A full collection before every play, so one play's garbage is not collected inside the next one's timed decisions
setFlagsFromString('--expose_gc');
const collect = runInNewContext('gc') as () => void;

// ------------------------------------------------------------------------------------------------ the trees
type Patch = [file: string, at: string, to: string];
/** Hooked by name: [file, name] (a function declaration, exported or not). */
const VARIANTS = process.env.VARIANTS === '1';
const HOOKED: [string, string][] = [
  // VARIANTS=1: the reply's sample boundary (each sample's Runner turn), for the decision index within a reply sample
  ...(VARIANTS ? ([['ai/runnerReply.ts', 'guessHidden']] as [string, string][]) : []),
  // VARIANTS=1: the Corp's candidate under way (its top-level planTurn's playouts, in the candidate order; plan Part P3's top K)
  ...(VARIANTS ? ([['ai/turnPlanner.ts', 'playout']] as [string, string][]) : []),
  ['ai/runs.ts', 'runScore'],
  ['ai/runs.ts', 'runRestWorth'],
  ['ai/runner/run.ts', 'runAction'],
  ['ai/turnPlanner.ts', 'planTurn'],
  // Timed in every play (outermost, by the decision's kind): the Corp's hold count, the walk's main reader
  ['ai/corp/hold.ts', 'serverHold'],
];
const EXPORTS: Patch[] = [['ai/runs.ts', `const CHAIN_REACTION = '36001';`, `export { fitsIce as __fitsIce, meets as __meets, onceFree as __onceFree, runFactsOf as __runFactsOf };\nconst CHAIN_REACTION = '36001';`]];
const WALK_B: Patch[] = [
  ['ai/corp/hold.ts', 'export class Walk {', 'class __OldWalk {'],
  [
    'ai/corp/hold.ts',
    '/** Where an encounter is: its approach\'s memo key and its run. */',
    `import { ReadingWalk as __RW, CORP as __CORP } from './rc1Walk';\n/** rc1-timing tree B: the one traversal with the Corp's reading. */\nexport class Walk extends __RW {\n  constructor(board: WalkBoard, targets: SearchTarget[], memo = new Map<string, number>(), retries = false) {\n    super(__CORP, board, targets, memo, retries);\n  }\n}\nvoid __OldWalk;\n\n/** Where an encounter is: its approach's memo key and its run. */`,
  ],
];

function edit(dir: string, f: string, fn: (text: string) => string) {
  const path = join(dir, 'src', f);
  writeFileSync(path, fn(readFileSync(path, 'utf8')));
}
function patch(dir: string, list: Patch[]) {
  for (const [f, at, to] of list)
    edit(dir, f, text => {
      if (text.split(at).length !== 2) throw new Error(`a patch does not match once in ${f}: ${at.slice(0, 80)}`);
      return text.replace(at, () => to);
    });
}
function hook(dir: string) {
  for (const [f, name] of HOOKED)
    edit(dir, f, text => {
      const re = new RegExp(`^(export )?function ${name}(<[^>(]*>)?\\(`, 'gm');
      const hits = text.match(re) ?? [];
      if (hits.length !== 1) throw new Error(`hook ${name}: ${hits.length} definitions in ${f}`);
      const exported = hits[0].startsWith('export ');
      const renamed = text.replace(re, m => m.replace(` ${name}`, ` __${name}`));
      return `${renamed}\n${exported ? 'export ' : ''}function ${name}(...a: any[]): any {\n  const w = (globalThis as any).__rc1Hook;\n  return w ? w('${name}', __${name}, a) : (__${name} as any)(...a);\n}\n`;
    });
}
function makeTrees(): { C: string; B: string } {
  rmSync(root, { recursive: true, force: true });
  const dirs = { C: join(root, 'C'), B: join(root, 'B') };
  for (const [name, dir] of Object.entries(dirs)) {
    mkdirSync(dir, { recursive: true });
    cpSync('src', join(dir, 'src'), { recursive: true });
    patch(dir, EXPORTS);
    hook(dir);
    if (name !== 'B') continue;
    // From R-C1 W0 on, hold.ts's Walk is already one traversal over the Corp's reading: tree B is then tree C (D1's
    // cross-check has nothing to swap), and the script runs on later trees
    if (!readFileSync(join(dir, 'src/ai/corp/hold.ts'), 'utf8').includes('export class Walk {')) continue;
    // The traversal, its type imports pointed at the tree's own files
    const walk = readFileSync(join(here, 'rc1-timing-walk.ts'), 'utf8').replace(`'../../src/ai/corp/hold'`, `'./hold'`).replace(`'../../src/ai/runs'`, `'../runs'`);
    writeFileSync(join(dir, 'src/ai/corp/rc1Walk.ts'), walk);
    patch(dir, WALK_B);
  }
  return dirs;
}

// ------------------------------------------------------------------------------------------------ deals and plays
type Deal = { seed: number; corpDeck: string; runnerDeck: string };
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
type Loaded = Tree & { prompts: any; dir: string; runLine: any };
function dealState(t: Loaded, d: Deal): GameState {
  const c = DECK_POOL.find(x => x.side === 'corp' && x.name === d.corpDeck);
  const r = DECK_POOL.find(x => x.side === 'runner' && x.name === d.runnerDeck);
  if (!c || !r) throw new Error(`deal ${d.seed}: deck not found (${d.corpDeck} v ${d.runnerDeck})`);
  return t.core.createInitialGameState(t.decks.deckGameSetup(d.seed, c, r));
}
const round = (x: number) => Math.round(x * 100) / 100;
const hashOf = (s: GameState) => createHash('sha1').update(JSON.stringify({ ...s, log: undefined })).digest('hex').slice(0, 16);

/** The arms' state for play 3. */
const A = {
  on: false,
  host: '' as '' | 'corp' | 'runner',
  plan: 0,
  /** ms the arms took so far (subtracted from every window they ran inside). */
  armMs: 0,
  /** Depth inside a replaced call (runScore, runRestWorth, runAction): only the outermost is timed. */
  replacedDepth: 0,
  t: null as Loaded | null,
  rows: {} as Record<string, Record<string, number>>,
  groups: [] as { kind: string; state: GameState; options: any; servers: string[]; samples: Record<string, any>; plan: number; rs: Record<string, number>; sample?: number; dec?: number; cand?: number }[],
  /** VARIANTS=1: the board keys of this top-level decision's run decisions (the coordinator's ask 4, a shared cache's reach). */
  seen: new Set<string>(),
  /** VARIANTS=1: the reply sample under way (guessHidden's k), the decision index within it, the last decision's board. */
  sampleK: -1,
  dec: -1,
  /** VARIANTS=1: the Corp's candidate under way (-1: none, e.g. the contenders' extra samples), the candidates so far. */
  cand: -1,
  candN: 0,
  candActs: [] as unknown[],
  playDepth: 0,
  /** VARIANTS=1: board keys seen in the first K candidates of this decision (P3's top K with the repeat memo, ask (a)+(b)). */
  seenK: { 2: new Set<string>(), 3: new Set<string>() } as Record<number, Set<string>>,
  lastState: null as object | null,
  /** Top-level decisions with groups so far (the order of the two arm B passes alternates by it). */
  decisions: 0,
  /** In-run asks so far (arm B or arm W first alternates by it). */
  inRun: 0,
  groupIndex: new WeakMap<object, Map<string, number>>(),
  errors: [] as string[],
  samples: [] as unknown[],
};
const candKey = (c: number): string => (c < 0 ? 'x' : String(Math.min(c, 9)));
const kindOf = (): string => (A.host === 'corp' ? 'reply' : A.plan > 0 ? 'rollout' : 'deciding');
function bump(kind: string, field: string, x: number) {
  const r = (A.rows[kind] ??= {});
  r[field] = (r[field] ?? 0) + x;
}

/** serverHold's outermost time in the play under way, by the top-level decision's kind. */
const P = { kind: '', depth: 0, hold: {} as Record<string, number> };
function hookFn(name: string, f: (...a: any[]) => any, a: any[]): any {
  if (name === 'serverHold') {
    if (P.depth || !P.kind) return f(...a);
    P.depth++;
    const t0 = performance.now();
    try {
      return f(...a);
    } finally {
      P.depth--;
      P.hold[P.kind] = (P.hold[P.kind] ?? 0) + performance.now() - t0;
    }
  }
  if (name === 'guessHidden') {
    A.sampleK = a[1];
    A.dec = -1;
    A.lastState = null;
    return f(...a);
  }
  if (name === 'playout') {
    const outer = A.on && A.host === 'corp' && A.plan === 1 && A.playDepth === 0;
    if (outer) {
      A.cand = A.candN++;
      A.candActs.push(a[2]);
    }
    A.playDepth++;
    try {
      return f(...a);
    } finally {
      A.playDepth--;
      if (outer) A.cand = -1;
    }
  }
  if (!A.on || !A.host) return f(...a);
  if (name === 'planTurn') {
    const top = VARIANTS && A.plan === 0 && A.host === 'corp';
    if (top) {
      A.candN = 0;
      A.candActs = [];
      A.cand = -1;
    }
    A.plan++;
    let res: unknown;
    try {
      res = f(...a);
      return res;
    } finally {
      A.plan--;
      if (top && A.candN > 0) {
        // The Corp's pick by its place in its own candidate order (P3 (b): how often it falls outside the top K)
        const i = A.candActs.indexOf(res);
        bump('reply', 'pick:decisions', 1);
        bump('reply', `pick:at${i < 0 ? 'none' : Math.min(i, 9)}`, 1);
        bump('reply', `pick:of${Math.min(A.candN, 12)}`, 1);
      }
    }
  }
  const kind = kindOf();
  const outer = A.replacedDepth === 0;
  A.replacedDepth++;
  const arm0 = A.armMs;
  const t0 = performance.now();
  let result: any;
  try {
    result = f(...a);
  } finally {
    A.replacedDepth--;
    if (outer) bump(kind, `replaced:${name}`, performance.now() - t0 - (A.armMs - arm0));
    if (outer && VARIANTS && kind === 'reply') bump(kind, `replaced:cand${candKey(A.cand)}`, performance.now() - t0 - (A.armMs - arm0));
  }
  bump(kind, `asks:${name}`, 1);
  const s0 = performance.now();
  // The arms read copies and run with the hooks off (no ask inside an arm is counted as an ask)
  A.on = false;
  P.depth++;
  try {
    if (name === 'runScore') runDecisionArms(kind, a[0], a[1], a[2] ?? {}, result);
    else inRunArm(kind, a[0], name);
  } catch (e) {
    if (A.errors.length < 20) A.errors.push(`${name}: ${(e as Error).stack?.slice(0, 300)}`);
    bump(kind, 'armErrors', 1);
  } finally {
    A.on = true;
    P.depth--;
  }
  A.armMs += performance.now() - s0;
  return result;
}

// ------------------------------------------------------------------------------------------------ arm A (R-31)
/** The run begun on a copy: the engine's INITIATE_RUN where it is legal on that board, else a run state set by hand. */
function begun(t: Loaded, state: GameState, server: string): GameState {
  if (!state.activeRun && state.activePlayer === 'runner' && state.runner.clicks > 0) {
    try {
      return t.core.executeAction(state, { type: 'INITIATE_RUN', player: 'runner', targetServerId: server });
    } catch {
      // not legal here (a prompt open, another phase): by hand below
    }
  }
  const run = { server, phase: 'approach_ice', icePosition: Math.max(0, (state.corp.servers[server]?.ice.length ?? 0) - 1), isSuccessful: false, isJackedOut: false, cannotJackOut: false, accessQueue: [], encounter: null, icePassed: 0, cannotStealOrTrash: false, trashAtRunEnd: [], runEffects: [], extraAccesses: 0, accessedCount: 0, stoleAgenda: false, iceRezCostIncrease: 0, bonusCredits: 0, persistentIds: [], persistentServers: {}, subroutineResolved: false, accessed: [] };
  return { ...state, activeRun: run as any };
}

function runDecisionArms(kind: string, state: GameState, server: string, options: any, price: number) {
  const t = A.t!;
  if (!state?.corp?.servers?.[server]) return;
  // Arm A: the copy made (timed apart), then the Corp's walk asked 'thisRun' from the outermost ice
  const c0 = performance.now();
  const copy = begun(t, state, server);
  const c1 = performance.now();
  const from = (copy.corp.servers[server]?.ice.length ?? 0) - 1;
  const h = t.pricing.asSide('corp', () => t.hold.serverHold(copy, server, { when: 'thisRun', from }));
  const c2 = performance.now();
  bump(kind, 'A:copyMs', c1 - c0);
  bump(kind, 'A:ms', c2 - c1);
  bump(kind, 'A:asks', 1);
  if (h.holds) bump(kind, 'A:holds', 1);
  // Arm B, with and without the bound, is asked after the top-level decision (armsAfter), per ranking group
  const sampled = A.samples.length < SAMPLES;
  if (sampled) A.samples.push({ kind, server, T: state.turnNumber, ice: state.corp.servers[server].ice.map(c => `${t.core.cardDef(c).title}${c.isRezzed ? '' : '?'}`), credits: state.runner.credits, runScore: round(price), A: h.holds ? 'holds' : 'in', B: null as number | null });
  const sample = sampled ? (A.samples[A.samples.length - 1] as any) : undefined;
  // The bound's group: the asks of one ranking (the same board object and options within this top-level decision)
  if (state !== A.lastState) {
    A.lastState = state;
    A.dec++;
  }
  const key = JSON.stringify({ ...options, memory: undefined });
  let m = A.groupIndex.get(state);
  if (!m) A.groupIndex.set(state, (m = new Map()));
  const g = m.get(key);
  if (g === undefined) {
    m.set(key, A.groups.length);
    A.groups.push({ kind, state, options, servers: [server], samples: {}, plan: A.plan, rs: {}, sample: A.sampleK, dec: A.dec, cand: A.cand });
  } else if (!A.groups[g].servers.includes(server)) A.groups[g].servers.push(server);
  const group = A.groups[g ?? A.groups.length - 1];
  group.rs[server] = price;
  if (sample && !group.samples[server]) group.samples[server] = sample;
}

// ------------------------------------------------------------------------------------------------ arm B (the prototype)
interface Asked {
  value: number;
  steps: number;
  capped: boolean;
}

/** Where a live run stands, as runStands reads it (hold.ts): the ice to approach next, or null when no ice is left. */
function standing(state: GameState): { view: GameState; from: number } | null {
  const run = state.activeRun;
  if (!run || run.isJackedOut || run.breached || run.isSuccessful || run.phase === 'access' || run.phase === 'approach_server' || run.phase === 'complete') return null;
  const sv = state.corp.servers[run.server];
  if (!sv) return null;
  let view = state;
  let from: number;
  if (run.phase === 'movement' || run.positionEmpty) from = run.icePosition === null ? -1 : Math.min(run.icePosition, sv.ice.length) - 1;
  else if (run.phase === 'encounter_ice' && run.encounter) {
    from = run.icePosition ?? -1;
    const at = run.encounter.resolvingIndex;
    if (at !== null) view = { ...state, activeRun: { ...run, encounter: { ...run.encounter, broken: run.encounter.broken.map((b, i) => b || i < at) } } };
  } else from = run.icePosition ?? sv.ice.length - 1;
  return from < 0 ? null : { view, from };
}

function inRunArm(kind: string, state: GameState, name: string) {
  const at = state?.activeRun ? standing(state) : null;
  const armB = () => {
    if (!at) {
      bump(kind, `Brun:trivial`, 1);
      return;
    }
    const t0 = performance.now();
    const r = runnerQuestion(A.t!, at.view, state.activeRun!.server, { planning: false, from: at.from, options: {} });
    bump(kind, `Brun:ms`, performance.now() - t0);
    bump(kind, `Brun:asks`, 1);
    bump(kind, `Brun:asks:${name}`, 1);
    if (r.capped) bump(kind, 'Brun:capped', 1);
    bump(kind, 'Brun:steps', r.steps);
  };
  // Arm W: W1's reading asked from where the live run stands (its own standing; a refusal is counted, not timed), with
  // the line (W2's decision inside a run plays its first step through the translator)
  const armW = () => {
    const W = A.t!.runLine;
    if (!W || !state?.activeRun) return;
    const t0 = performance.now();
    const r = W.runLine(state, state.activeRun.server, {});
    const ms = performance.now() - t0;
    if (r.refused) {
      // S6's mid-resolution position is charged by the sum; the others (past the ice, another prompt open, the game
      // over) are positions with nothing to decide, as arm B's trivial ones
      bump(kind, r.refused === 'midResolution' ? 'Wrun:refused' : 'Wrun:trivial', 1);
      bump(kind, `Wrun:refused:${r.refused}`, 1);
      return;
    }
    bump(kind, 'Wrun:ms', ms);
    bump(kind, 'Wrun:asks', 1);
    if (VARIANTS) {
      bump(kind, `Wrun:ms:plan${Math.min(A.plan, 3)}`, ms);
      bump(kind, `Wrun:asks:plan${Math.min(A.plan, 3)}`, 1);
      bump(kind, `Wrun:ms:dec${Math.min(Math.max(A.dec, 0), 3)}`, ms);
      bump(kind, `Wrun:ms:sample${A.sampleK === 0 ? 0 : 1}`, ms);
      if (kind === 'reply') bump(kind, `Wrun:ms:cand${candKey(A.cand)}`, ms);
    }
  };
  if (A.inRun++ % 2) {
    armW();
    armB();
  } else {
    armB();
    armW();
  }
}

/**
 * The Runner's question to the prototype: one run on `server`, from its start (planning) or from where the live run
 * stands, on the Runner's view (unrezzed ice passed, its plans not gathered), worth by the stand-in. `sv`: the breach's
 * serverValue when the caller has it (the bound's pass).
 */
function runnerQuestion(t: Loaded, state: GameState, server: string, q: { planning: boolean; from?: number; options: any; sv?: number }): Asked {
  const H = t.hold;
  const R = t.runs;
  const sv = state.corp.servers[server];
  const start = H.walkStart(state, false);
  const up = sv.ice.filter((c: any) => c.isRezzed);
  const rezzed = H.walkIce(state, start, up);
  const byId = new Map(rezzed.map((w: any) => [w.id, w]));
  const ice = sv.ice.map((c: any) => byId.get(c.instanceId) ?? { card: c, id: c.instanceId, rezzed: false, rezCost: 0, inS: false, bypassed: false, subs: [], types: [], botulus: [], bypassers: [], bioroid: false, breakClicks: [], anyBreaker: false, granters: [], liability: false, rezPays: [] });
  const target = { server, ice };
  const board = H.walkBoard(state, start, [{ server, ice: rezzed }]);
  const run = state.activeRun;
  const clicks = q.planning ? Math.max(0, state.runner.clicks - 1) : state.runner.clicks;
  const locked = !q.planning && !!run?.poolLocked;
  const first: RState = H.firstState(state, start, clicks, state.corp.credits);
  const fund = q.planning ? state.corp.badPublicity + (q.options.bonusCredits ?? 0) : (run?.bonusCredits ?? 0) + (run?.badPublicityCredits ?? 0);
  const pool = locked ? 0 : state.runner.credits;
  // Row 13: the rig's bypass uses (runBypasses' sources: rig order, programs then resources, a card's first mode that applies)
  const uses: number[] = [];
  const fits = new Map<string, number[]>();
  if (t.pricing.plan().bypass) {
    for (const card of [...state.runner.rig.programs, ...state.runner.rig.resources]) {
      const mode = R.__runFactsOf(card.cardCode)?.bypass?.find((m: any) => R.__meets(state, m.when) && (!m.cost.counter || t.effects.counters(card, m.cost.counter.kind) >= m.cost.counter.n) && R.__onceFree(state, card, m.cost.once));
      if (!mode) continue;
      const k = uses.length;
      uses.push(mode.cost.counter && !mode.cost.once ? Math.floor(t.effects.counters(card, mode.cost.counter.kind) / mode.cost.counter.n) : 1);
      for (const c of up) if (R.__fitsIce(state, c, mode.fits)) fits.set(c.instanceId, [...(fits.get(c.instanceId) ?? []), k]);
    }
  }
  const rig = start.rig;
  const typeOf = (c: any) => t.core.cardDef(c).type_code as string;
  const breaker = (c: any) => /icebreaker/i.test(t.core.cardDef(c).keywords ?? '');
  const trashable = (what: string): number[] =>
    rig.flatMap((c: any, i: number) => {
      const ty = typeOf(c);
      const ok = what === 'card' || (what === 'program' && ty === 'program') || (what === 'resource' && ty === 'resource') || (what === 'hardware' && ty === 'hardware') || (what === 'resourceOrHardware' && (ty === 'resource' || ty === 'hardware')) || (what === 'nonBreakerProgram' && ty === 'program' && !breaker(c));
      return ok ? [i] : [];
    });
  // The stand-in worth on the end board (the reading rule, section 4), memoized per end board
  const inWorth = q.sv ?? R.serverValue(state, server, 0, q.options.memory, q.options.wary);
  const g0 = first.grip;
  const ends = new Map<string, number>();
  const click = R.runClick(state);
  const spend = (d: number) => (d > 0 ? R.spendCost(state, d) : d < 0 ? -R.spendCost(state, -d) : 0);
  const end = (ws: RState, kind: EndKind): number => {
    const k = `${kind}|${ws.pool}|${ws.clicks}|${ws.grip}|${ws.noSteal ? 1 : 0}`;
    let v = ends.get(k);
    if (v === undefined) {
      v = (kind === 'in' && !ws.noSteal ? inWorth : 0) - spend(pool - (ws.pool ?? pool)) - click * (clicks - ws.clicks) - (g0 > ws.grip ? t.effectValues.damageWorth(state, g0 - ws.grip) : 0);
      ends.set(k, v);
    }
    return v;
  };
  const LOSS = -1e6;
  const reading: Reading = {
    fail: -Infinity,
    runner: (a, b) => (a > b ? a : b),
    corp: (a, b) => (a < b ? a : b),
    corpStart: Infinity,
    poolPay: (ws, n, then) => (n <= 0 ? then(ws) : ws.locked || n > (ws.pool ?? 0) ? -Infinity : then({ ...ws, pool: (ws.pool ?? 0) - n })),
    lose: (ws, n, then) => (ws.locked ? then(ws) : then({ ...ws, pool: Math.max(0, (ws.pool ?? 0) - n) })),
    gain: (ws, n, then) => (n ? then({ ...ws, pool: (ws.pool ?? 0) + n }) : then(ws)),
    breach: ws => end(ws, 'in'),
    ended: ws => end(ws, 'out'),
    flatline: LOSS,
    creditsAtMost: (ws, n, next, endRun) => ((ws.pool ?? 0) <= n ? endRun() : next(ws)),
    corpRicher: (ws, next, endRun) => (ws.corp > (ws.pool ?? 0) ? endRun() : next(ws)),
    cutInert: false,
    cutAlwaysEnds: false,
    clicksAlways: true,
    bothWays: true,
    jackOuts: true,
    end,
    key: ws => `|${ws.pool}|${ws.labels ?? ''}|${ws.noSteal ? 1 : 0}|${ws.uses}`,
    bypassFits: id => fits.get(id) ?? null,
    trashable: what => trashable(what),
  };
  const ws: RState = { ...first, fund, pool, locked, uses, labels: '', noSteal: false };
  const walk = new ReadingWalk(reading, board, [H.searchTarget(target)], new Map(), false, CAP);
  try {
    const value = walk.fromIce(ws, q.planning ? ice.length - 1 : q.from!);
    return { value, steps: walk.steps, capped: false };
  } catch (e) {
    if (e instanceof StepCap) return { value: NaN, steps: walk.steps, capped: true };
    throw e;
  }
}

/**
 * Arm B after the top-level decision, per ranking group (the run decisions on one board object with one set of options):
 * unbounded (one question per server asked) and with the server-order bound (plan 4.3), in an order that alternates by
 * decision, as the pass that goes second is served memos the first filled.
 */
function armsAfter() {
  if (!A.groups.length) return;
  const t = A.t!;
  const boundFirst = A.decisions++ % 2 === 1;
  const unbounded = (g: (typeof A.groups)[number]) => {
    const t0 = performance.now();
    for (const server of g.servers) {
      const r = runnerQuestion(t, g.state, server, { planning: true, options: g.options });
      bump(g.kind, 'B:asks', 1);
      if (r.capped) bump(g.kind, 'B:capped', 1);
      bump(g.kind, 'B:steps', r.steps);
      if (g.samples[server]) g.samples[server].B = r.capped ? 'capped' : round(r.value);
    }
    bump(g.kind, 'B:ms', performance.now() - t0);
  };
  const bounded = (g: (typeof A.groups)[number]) => {
    const t0 = performance.now();
    const ranked = g.servers.map(id => ({ id, sv: t.runs.serverValue(g.state, id, 0, g.options.memory, g.options.wary) })).sort((a, b) => b.sv - a.sv);
    // The most a run could gain on the way (run-begin credits, Side Hustle's and Knickknack's bound), as credits' worth
    const begins = t.hold.walkBoard(g.state, t.hold.walkStart(g.state, false), []).runBegins as any[];
    const gain = begins.reduce((n, b) => n + (b.credits ? b.credits.hosted + b.credits.place : 0) + (b.trashForCost ? Math.max(0, ...b.trashForCost.costs) : 0), 0);
    const gainWorth = gain > 0 ? t.runs.spendCost(g.state, gain) : 0;
    let best = -Infinity;
    let walked = 0;
    for (const s of ranked) {
      if (s.sv + gainWorth < best) continue;
      const r = runnerQuestion(t, g.state, s.id, { planning: true, options: g.options, sv: s.sv });
      walked++;
      if (r.capped) bump(g.kind, 'Bb:capped', 1);
      if (!r.capped && r.value > best) best = r.value;
    }
    bump(g.kind, 'Bb:ms', performance.now() - t0);
    bump(g.kind, 'Bb:groups', 1);
    bump(g.kind, 'Bb:servers', g.servers.length);
    bump(g.kind, 'Bb:walked', walked);
  };
  // Arm W: W1's reading, every server (W) and with its server-order bound (Wb: runLine.ts bestRun), on the same groups
  const W = t.runLine;
  const wUnbounded = (g: (typeof A.groups)[number]) => {
    const t0 = performance.now();
    for (const server of g.servers) {
      const r = W.runLine(g.state, server, g.options, { line: false });
      bump(g.kind, 'W:asks', 1);
      if (r.refused) bump(g.kind, `W:refused:${r.refused}`, 1);
    }
    bump(g.kind, 'W:ms', performance.now() - t0);
  };
  const wBounded = (g: (typeof A.groups)[number]) => {
    const t0 = performance.now();
    const r = W.bestRun(g.state, g.servers, g.options, true);
    const ms = performance.now() - t0;
    bump(g.kind, 'Wb:ms', ms);
    if (VARIANTS) variants(g, ms, r.asked);
    bump(g.kind, 'Wb:groups', 1);
    bump(g.kind, 'Wb:servers', g.servers.length);
    bump(g.kind, 'Wb:walked', r.asked);
  };
  // VARIANTS=1 (the coordinator's asks 1, 3, 4 for W2's design; read by no bar): arm W's bound time by the Corp's
  // look-ahead depth (planTurn nesting), the repeats of a board key within one top-level decision, and the servers the
  // bound would walk if it began from runScore's pick (a warm start)
  const variants = (g: (typeof A.groups)[number], ms: number, asked: number) => {
    const d = `plan${Math.min(g.plan, 3)}`;
    bump(g.kind, `Wb:ms:${d}`, ms);
    bump(g.kind, `Wb:groups:${d}`, 1);
    bump(g.kind, `Wb:ms:dec${Math.min(Math.max(g.dec ?? 0, 0), 3)}`, ms);
    bump(g.kind, `Wb:groups:dec${Math.min(Math.max(g.dec ?? 0, 0), 3)}`, 1);
    bump(g.kind, `Wb:ms:sample${g.sample === 0 ? 0 : 1}`, ms);
    const r = g.state.runner;
    const key = JSON.stringify({
      servers: [...g.servers].sort().map(id => ({ id, ice: g.state.corp.servers[id]?.ice.map(c => `${c.cardCode}${c.isRezzed ? '' : '?'}`), root: g.state.corp.servers[id]?.root?.length ?? 0 })),
      runner: { credits: r.credits, clicks: r.clicks, grip: r.grip.length, tags: r.tags, rig: [...r.rig.programs, ...r.rig.hardware, ...r.rig.resources].map(c => c.cardCode).sort() },
      corp: g.state.corp.credits,
      options: { ...g.options, memory: undefined },
    });
    if (A.seen.has(key)) {
      bump(g.kind, 'Wb:repeat:groups', 1);
      bump(g.kind, 'Wb:repeat:ms', ms);
    } else A.seen.add(key);
    if (g.kind === 'reply') {
      const c = g.cand ?? -1;
      bump(g.kind, `Wb:ms:cand${candKey(c)}`, ms);
      // P3 (a)+(b): only the top K candidates (and the contenders' extra samples, -1) walk; a repeat among them is memoized
      for (const K of [2, 3])
        if (c < K) {
          if (A.seenK[K].has(key)) bump(g.kind, `Wb:repeatK${K}:ms`, ms);
          else A.seenK[K].add(key);
        }
    }
    // warm start: runScore's pick walked first, then the bound's order; the servers walked counted (time not taken)
    const pick = [...g.servers].sort((a, b) => (g.rs[b] ?? -Infinity) - (g.rs[a] ?? -Infinity))[0];
    const ranked = g.servers.map(id => ({ id, top: t.runs.serverValue(g.state, g.options.breachAs ?? id, g.options.extraAccesses ?? 0, g.options.memory, g.options.wary) })).sort((a, b) => b.top - a.top);
    const begins = t.hold.walkBoard(g.state, t.hold.walkStart(g.state, false), []).runBegins as any[];
    const gain = begins.reduce((n, b) => n + (b.credits ? b.credits.hosted + b.credits.place : 0) + (b.trashForCost ? Math.max(0, ...b.trashForCost.costs) : 0), 0);
    const most = (gain > 0 ? t.runs.spendCost(g.state, gain) : 0) + (g.options.successBonus ?? 0) + (g.options.successCredits ?? 0);
    let best = W.runLine(g.state, pick, g.options, { line: false }).worth;
    let walked = 1;
    for (const s2 of ranked) {
      if (s2.id === pick || s2.top + most < best) continue;
      const w = W.runLine(g.state, s2.id, g.options, { line: false }).worth;
      walked++;
      if (w > best) best = w;
    }
    bump(g.kind, 'Wb:warm:walked', walked);
    bump(g.kind, 'Wb:warm:cold', asked);
  };
  // B first or W first alternates by decision (the bound's order by every second decision, so the four orders all occur)
  const wFirst = Math.floor(A.decisions / 2) % 2 === 1;
  for (const g of A.groups) {
    const armB = () => {
      if (boundFirst) {
        bounded(g);
        unbounded(g);
      } else {
        unbounded(g);
        bounded(g);
      }
    };
    const armW = () => {
      if (!W) return;
      if (boundFirst) {
        wBounded(g);
        wUnbounded(g);
      } else {
        wUnbounded(g);
        wBounded(g);
      }
    };
    if (wFirst) {
      armW();
      armB();
    } else {
      armB();
      armW();
    }
  }
  A.groups = [];
}

// ------------------------------------------------------------------------------------------------ one play
type PlayOut = { steps: number; T: number; winner: string | null; hash: string; error: string | null; ms: Record<string, { n: number; ms: number }>; hold: Record<string, number> };
function play(t: Loaded, d: Deal, arms: boolean): PlayOut {
  t.clear();
  collect();
  collect();
  P.hold = {};
  const ms: Record<string, { n: number; ms: number }> = {};
  let nested = 0;
  const wrap = (agent: any, side: 'corp' | 'runner') => {
    for (const m of ['chooseAction', 'chooseRez', 'chooseOffTurn']) {
      const f = agent[m];
      if (typeof f !== 'function') continue;
      agent[m] = (s: GameState, ...rest: unknown[]) => {
        if (nested) return f.call(agent, s, ...rest);
        const kind = `${side}:${m === 'chooseRez' ? 'rez' : m === 'chooseOffTurn' ? 'off' : t.core.activePrompt(s) ? 'prompt' : 'main'}`;
        nested++;
        P.kind = kind;
        if (arms) {
          A.on = true;
          A.host = side;
          A.groupIndex = new WeakMap();
          A.seen = new Set();
          A.seenK = { 2: new Set(), 3: new Set() };
        }
        const arm0 = A.armMs;
        const t0 = performance.now();
        try {
          return f.call(agent, s, ...rest);
        } finally {
          const took = performance.now() - t0 - (A.armMs - arm0);
          nested--;
          P.kind = '';
          const k = (ms[kind] ??= { n: 0, ms: 0 });
          k.n++;
          k.ms += took;
          if (arms) {
            bump(side === 'corp' ? 'host:corp' : 'host:runner', 'ms', took);
            A.on = false;
            try {
              armsAfter();
            } catch (e) {
              if (A.errors.length < 20) A.errors.push(`arm B: ${(e as Error).stack?.slice(0, 300)}`);
              bump('all', 'armErrors', 1);
              A.groups = [];
            }
            A.host = '';
          }
        }
      };
    }
    return agent;
  };
  const agents = { corp: wrap(t.createAgent('corp', 'normal'), 'corp'), runner: wrap(t.createAgent('runner', 'normal'), 'runner') };
  const g = new t.GameRunner(dealState(t, d), agents);
  let steps = 0;
  let error: string | null = null;
  try {
    while (steps < maxSteps && g.step()) steps++;
  } catch (e) {
    error = (e as Error).message.slice(0, 200);
  }
  return { steps, T: g.state.turnNumber, winner: g.state.winner ?? null, hash: hashOf(g.state), error, ms: Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, { n: v.n, ms: round(v.ms) }])), hold: Object.fromEntries(Object.entries(P.hold).map(([k, v]) => [k, round(v)])) };
}

async function main() {
  const dirs = makeTrees();
  (globalThis as any).__rc1Hook = hookFn;
  const load = async (name: string, dir: string): Promise<Loaded> => {
    const t = (await loadTree(name, dir)) as Loaded;
    t.prompts = await import(/* @vite-ignore */ join(dir, 'src', 'ai/prompts.ts'));
    // Arm W reads W1's reading where the tree has it
    t.runLine = existsSync(join(dir, 'src', 'ai/runner/runLine.ts')) ? await import(/* @vite-ignore */ join(dir, 'src', 'ai/runner/runLine.ts')) : null;
    t.dir = dir;
    return t;
  };
  const C = await load('C', dirs.C);
  const B = await load('B', dirs.B);
  const base = (t: Loaded) => Object.getPrototypeOf(t.hold.Walk)?.name;
  // On W0's tree on, both trees' Walk is hold.ts's own Traversal (tree B is tree C)
  if (base(C) === 'Traversal' ? base(B) !== 'Traversal' : base(B) !== 'ReadingWalk' || base(C) === 'ReadingWalk') throw new Error('tree B: Walk is not the reading walk');
  A.t = C;
  const recs = (file: string) => JSON.parse(readFileSync(file, 'utf8')) as Deal[];
  const pools: Record<string, string> = {
    batch: process.env.RECORDS_BATCH ?? 'scripts/f117/recs/deals-45940481387.json',
    nrdb: process.env.RECORDS_NRDB ?? 'scripts/runner-rework/facts-deals-45458221138.json',
  };
  const sources: { pool: string; d: Deal }[] = [];
  for (const pool of POOLS) {
    if (!pools[pool]) throw new Error(`unknown pool ${pool}`);
    for (const d of recs(pools[pool])) if (!DEALS.length || DEALS.includes(String(d.seed))) sources.push({ pool, d });
  }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, deals: mine.length, plays: PLAYS, cap: CAP, warm: WARM });
  if (WARM > 0 && mine.length) {
    const w0 = Date.now();
    const d = { ...mine[0].d };
    const was = MAX_STEPS;
    maxSteps = WARM;
    play(C, d, false);
    play(B, d, false);
    play(C, d, true);
    maxSteps = was;
    out({ kind: 'warm', seed: d.seed, ms: Date.now() - w0 });
  }
  let j = -1;
  for (const [k, src] of sources.entries()) {
    if (k % shards !== shard) continue;
    if (Date.now() - started > MAX_MS) break;
    j++;
    try {
      // ABBA (the reading rule, section 2): C, B, B, C or B, C, C, B by the deal's place in this shard, so a play's
      // place in the sequence (the first play after another tree, a drift through the deal) falls on both trees alike
      const order = j % 2 ? 'BCCB' : 'CBBC';
      const line: Record<string, unknown> = { kind: 'deal', pool: src.pool, seed: src.d.seed, order };
      if (PLAYS.includes('1') || PLAYS.includes('2')) {
        const ps = [...order].map(x => ({ x, p: play(x === 'C' ? C : B, src.d, false) }));
        const cs = ps.filter(q => q.x === 'C').map(q => q.p);
        const bs = ps.filter(q => q.x === 'B').map(q => q.p);
        const sum = (list: PlayOut[], f: 'ms' | 'hold') => {
          const o: Record<string, any> = {};
          for (const p of list)
            for (const [kk, v] of Object.entries(p[f])) {
              if (f === 'ms') {
                const r = (o[kk] ??= { n: 0, ms: 0 });
                r.n += (v as any).n;
                r.ms = round(r.ms + (v as any).ms);
              } else o[kk] = round((o[kk] ?? 0) + (v as number));
            }
          return o;
        };
        line.C = { ...cs[0], ms: sum(cs, 'ms'), hold: sum(cs, 'hold'), each: cs.map(p => p.ms) };
        line.B = { ...bs[0], ms: sum(bs, 'ms'), hold: sum(bs, 'hold'), each: bs.map(p => p.ms) };
        line.sameCB = ps.every(q => q.p.steps === cs[0].steps && q.p.winner === cs[0].winner && q.p.hash === cs[0].hash);
      }
      if (PLAYS.includes('3')) {
        A.rows = {};
        A.errors = [];
        A.samples = [];
        A.armMs = 0;
        A.decisions = 0;
        A.inRun = 0;
        // Play 3 on tree C for the shard's even deals, tree B for its odd ones (the next deal's first play is of the other tree);
        // the arms read tree C's modules either way
        const p3 = play(j % 2 ? B : C, src.d, true);
        line.arms = { tree: j % 2 ? 'B' : 'C', play: p3, rows: Object.fromEntries(Object.entries(A.rows).map(([kk, v]) => [kk, Object.fromEntries(Object.entries(v).map(([f, x]) => [f, round(x)]))])), armMs: round(A.armMs), errors: A.errors, ...(SAMPLES ? { samples: A.samples } : {}) };
        if (line.C) line.same3 = p3.hash === (line.C as PlayOut).hash && p3.steps === (line.C as PlayOut).steps && p3.winner === (line.C as PlayOut).winner;
      }
      out(line);
    } catch (e) {
      out({ kind: 'error', pool: src.pool, seed: src.d.seed, error: (e as Error).stack?.slice(0, 400) });
    }
  }
  out({ kind: 'done', shard, ms: Date.now() - started });
  if (process.env.OUT_DIR && existsSync(process.env.OUT_DIR)) writeFileSync(join(process.env.OUT_DIR, 'done'), 'ok');
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});
