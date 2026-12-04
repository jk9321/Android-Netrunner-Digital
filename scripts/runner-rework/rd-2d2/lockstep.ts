/**
 * R-D 2d-2's lockstep (brief netrunner-ai/runner-rework/briefs/rd-2d2-leech.md rev 1, sections 5 and 10, bar 1): copied
 * from scripts/runner-rework/rd-2d/lockstep.ts with 2d-2's classes and fires. Measurement only; nothing in src.
 *
 * Trees, each its own module graph (runner-rework/facts-trees.ts loadTree), from git:
 *   play     BASE: plays the self-play deals (Normal v Normal), so every board is the base's own game; never asked;
 *   base     BASE again;
 *   c1 .. tip  each commit of COMMITS (name:sha, in order), the last the branch tip.
 * Every decision (chooseAction, either side) and every priority window is asked of base and tip, with fresh agents
 * carrying the playing agent's fields, in a seeded order per board. Where the two differ, every commit tree between is
 * asked too, and the pick is attributed to each commit whose answer differs from the one before it. A share of the equal
 * boards (CHECK, 1 in 10 by default) is asked of every tree, to count moves that cancel.
 *
 * Board classes (a moved pick's class, the brief's bar 1):
 *   'leech'    Leech (30008) in the Runner's rig holding a virus counter: the only boards where 2d-2 can move;
 *   'sameTurn' a tagged board earlier in this turn of the played game;
 *   'other'    none of these (bar: 0, both sides).
 * Fire counts (tip tree, every ask including searches and replies):
 *   `lowerPlan`   a lowered plan variant kept by breakPlans (generation; walks with and without one are split by it);
 *   `runnerLower` the Runner's translator issued a lowering step's use (walkTranslate breakAction: the chosen line);
 *   `runnerLine`  a Runner line asked in play (runLine) whose steps lower (the chosen line, red team M6);
 *   `corp:<class>` a serverHold or turnReach answer (holds, need, reaches) that differs from a shadow ask with the
 *                 walk's lowering view off (planFor), by the Corp reader on the stack: rez, leo, install, scoreNow,
 *                 rezMoney, other (Corp co-read K2). The shadow's own time is taken off the tip's time.
 * The rez split (red team S2, the Corp's addendum): at each Corp rez window (approach of an unrezzed ice) on a 'leech'
 * board, whether the approached ice's cheapest plan with the lowering view is below bestBreakPlan's (iceCreditNeed's
 * readers read the latter): `rezSplit.boards`, and `rezSplit.moved` where that rez pick moved.
 *
 *   ARGS="BASE=<full sha> COMMITS=tip:<sha> POOL=nrdb,human DEALS=1771 MAX_STEPS=300" npx vite-node scripts/runner-rework/rd-2d2/lockstep.ts
 * Summed by scripts/runner-rework/rd-2d2/lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../facts-trees';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const COMMITS = (process.env.COMMITS ?? '').split(',').filter(Boolean).map(x => {
  const [name, sha] = x.split(':');
  if (!/^[0-9a-f]{40}$/.test(sha ?? '')) throw new Error(`COMMITS: ${x} needs name:<full sha>`);
  return { name, sha };
});
if (COMMITS.length < 1) throw new Error('COMMITS=c1:<sha>,...,tip:<sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/rd2d2-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 20);
const CHECK = Number(process.env.CHECK ?? 10);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const EXTRA_HUMAN = (process.env.EXTRA_HUMAN ?? 'tests/fixtures/bug-report-82-maintenance-access.json').split(',').filter(Boolean);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const elapsed = () => (Date.now() - started) / 60000;
type Side = 'corp' | 'runner';
type How = 'act' | 'window';

/** The fire counters the tip tree's patches bump (one object, read and reset per deal). */
const FIRE_KEYS = ['lowerPlan', 'runnerLower', 'runnerLine', 'corp:rez', 'corp:leo', 'corp:install', 'corp:scoreNow', 'corp:rezMoney', 'corp:other'] as const;
const g2 = ((globalThis as any).__2d2 = { off: false, shadow: false, shadowMs: 0 }) as any;
const fire = Object.fromEntries(FIRE_KEYS.map(k => [k, 0])) as Record<string, number>;
Object.assign(g2, {
  fire,
  /** The Corp reader on the stack of a shadow that differed (K2's classes). */
  corpBy: (stack: string, when: string) => {
    const c = /winNow\.ts/.test(stack)
      ? 'scoreNow'
      : /rezMoney\.ts/.test(stack)
        ? 'rezMoney'
        : /leoUse|leoGain/.test(stack)
          ? 'leo'
          : /\/rez(Model)?\.ts/.test(stack)
            ? 'rez'
            : /placement\.ts|candidates\.ts|lines\.ts/.test(stack)
              ? 'install'
              : 'other';
    fire[`corp:${c}`]++;
    void when;
  },
});
/** A Leech in the rig holding a counter (the shadow and the class read it). */
const LEECH = '30008';
const leechHolds = (s: GameState): boolean => s.runner.rig.programs.some(c => c.cardCode === LEECH && (c.tokens?.virus ?? 0) > 0);
const SHADOW = `
  const g2 = (globalThis as any).__2d2;
  if (!g2.off && g2.shadow && state.runner.rig.programs.some(c => c.cardCode === '${'30008'}' && (c.tokens?.virus ?? 0) > 0)) {
    const t0 = performance.now();
    g2.off = true;
    let b: any;
    try {
      b = ASK0;
    } finally {
      g2.off = false;
    }
    g2.shadowMs += performance.now() - t0;
    if (SAME) g2.corpBy(new Error().stack ?? '', WHEN);
  }
  return a;
}
`;
/** Patches on the tip tree only: a counter bumped on each new path, and the Corp's shadow ask (no line of logic changes with the shadow off). Each must match once. */
const FIRE_PATCHES: [string, string, string][] = [
  ['ai/runs.ts', `    for (const v of all) if (v.k === 0 || !all.some(u => u !== v && dominates(u, v))) plans.push({ plan: v.plan, spends: v.spends });`, `    for (const v of all) if (v.k === 0 || !all.some(u => u !== v && dominates(u, v))) { if (v.k) (globalThis as any).__2d2.fire.lowerPlan++; plans.push({ plan: v.plan, spends: v.spends }); }`],
  ['ai/corp/hold.ts', `  const lowers = lowerView(start.rig, (_, i) => start.virus[i]);`, `  const lowers = (globalThis as any).__2d2.off ? undefined : lowerView(start.rig, (_, i) => start.virus[i]);`],
  ['ai/corp/hold.ts', 'const cache = memo(state, `walkPlans:${startKind(start)}`,', 'const cache = memo(state, `walkPlans:${startKind(start)}${(globalThis as any).__2d2.off ? \':off\' : \'\'}`,'],
  ['ai/runner/walkTranslate.ts', `  if ((s.lowers ?? 0) > 0) {`, `  if ((s.lowers ?? 0) > 0) {\n    (globalThis as any).__2d2.fire.runnerLower++;`],
  ['ai/runner/inRun.ts', `  const at = { line: a.line, rig: a.rig, plans: a.plans };\n  if (holder) holder.last = { key: runKey(state), at };`, `  const at = { line: a.line, rig: a.rig, plans: a.plans };\n  if (a.line.some((x: any) => x.kind === 'break' && x.lowers)) (globalThis as any).__2d2.fire.runnerLine++;\n  if (holder) holder.last = { key: runKey(state), at };`],
  [
    'ai/corp/hold.ts',
    `export function serverHold(state: GameState, server: string, opts: HoldOptions): Hold {`,
    `export function serverHold(state: GameState, server: string, opts: HoldOptions): Hold {\n  const a = serverHold0(state, server, opts);` +
      SHADOW.replace('ASK0', 'serverHold0(state, server, opts)').replace('SAME', 'b.holds !== a.holds || b.need !== a.need').replace('WHEN', 'opts.when') +
      `function serverHold0(state: GameState, server: string, opts: HoldOptions): Hold {`,
  ],
  [
    'ai/corp/hold.ts',
    `export function turnReach(state: GameState, servers: string[], rezSets: string[][], corpCredits = state.corp.credits): { reaches: boolean; need: number; budget: number } {`,
    `export function turnReach(state: GameState, servers: string[], rezSets: string[][], corpCredits = state.corp.credits): { reaches: boolean; need: number; budget: number } {\n  const a = turnReach0(state, servers, rezSets, corpCredits);` +
      SHADOW.replace('ASK0', 'turnReach0(state, servers, rezSets, corpCredits)').replace('SAME', 'b.reaches !== a.reaches || b.need !== a.need').replace('WHEN', "'reach'") +
      `function turnReach0(state: GameState, servers: string[], rezSets: string[][], corpCredits = state.corp.credits): { reaches: boolean; need: number; budget: number } {`,
  ],
];

const pickKey = (a: unknown): string => {
  if (!a || typeof a !== 'object') return JSON.stringify(a ?? null);
  const x = a as any;
  if (x.type === 'RESOLVE_PROMPT' && Array.isArray(x.choice?.cardInstanceIds)) return JSON.stringify({ ...x, choice: { ...x.choice, cardInstanceIds: [...x.choice.cardInstanceIds].sort() } });
  return JSON.stringify(x);
};

type Fields = { k: string; inst: boolean; v: unknown }[];
function snapshot(from: any): Fields {
  const f: Fields = [];
  for (const k of Object.keys(from)) {
    const v = from[k];
    if (typeof v === 'function') continue;
    if (v === null || typeof v !== 'object') f.push({ k, inst: false, v });
    else if (Array.isArray(v) || Object.getPrototypeOf(v) === Object.prototype) f.push({ k, inst: false, v: structuredClone(v) });
    else f.push({ k, inst: true, v: structuredClone({ ...v }) });
  }
  return f;
}
function copyFields(f: Fields, to: any) {
  for (const { k, inst, v } of f) {
    if (!inst) to[k] = v !== null && typeof v === 'object' ? structuredClone(v) : v;
    else if (to[k] && typeof to[k] === 'object') Object.assign(to[k], structuredClone(v));
  }
  return to;
}

const isWindow = (s: GameState): boolean => s.pendingPrompts.length === 0 && !!s.priority && s.priority.holder !== s.activePlayer;

/** The board's 2d-2 classes (the brief's bar 1 kinds). */
function classesOf(_core: any, s: GameState): string[] {
  return leechHolds(s) ? ['leech'] : [];
}
const aboutOf = (core: any, s: GameState, pick: string): string => {
  const p = core.activePrompt(s);
  if (p && 'source' in p) return `${p.source.cardCode}:${p.source.step ?? ''}`;
  if (p) return p.kind;
  try {
    return JSON.parse(pick)?.type ?? '?';
  } catch {
    return '?';
  }
};
function kindOf(core: any, s: GameState, side: Side, how: How): string {
  if (how === 'window') return side === 'corp' ? 'cWin' : 'rWin';
  if (side === 'corp') return !s.activeRun && s.activePlayer === 'corp' && !core.activePrompt(s) && !s.turnStep ? 'cMain' : 'cOther';
  return s.activeRun ? 'rRun' : 'rMain';
}

function fetchSha(sha: string) {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${sha}^{commit}`, { stdio: 'ignore' });
      return;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${sha}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
}

async function main() {
  rmSync(root, { recursive: true, force: true });
  const names = ['play', 'base', ...COMMITS.map(c => c.name)];
  const shas: Record<string, string> = { play: BASE, base: BASE, ...Object.fromEntries(COMMITS.map(c => [c.name, c.sha])) };
  const tipName = COMMITS[COMMITS.length - 1].name;
  const T: Record<string, Tree & { po: any; inRun: any; runs: any }> = {};
  for (const n of names) {
    fetchSha(shas[n]);
    const d = join(root, n);
    mkdirSync(d, { recursive: true });
    execSync(`git archive ${shas[n]} src | tar -x -C ${d}`);
    if (n === tipName)
      for (const [file, at, to] of FIRE_PATCHES) {
        const p = join(d, 'src', file);
        const text = readFileSync(p, 'utf8');
        if (text.split(at).length !== 2) throw new Error(`fire patch does not match once: ${file}: ${at.slice(0, 60)}`);
        writeFileSync(p, text.replace(at, to));
      }
    const t = await loadTree(n, d);
    T[n] = { ...t, po: await import(/* @vite-ignore */ join(d, 'src/ai/playout.ts')), inRun: await import(/* @vite-ignore */ join(d, 'src/ai/runner/inRun.ts')), runs: await import(/* @vite-ignore */ join(d, 'src/ai/runs.ts')) };
  }
  const chain = ['base', ...COMMITS.map(c => c.name)];

  const sources: { pool: string; seed: number; corpDeck?: string; runnerDeck?: string; file?: string }[] = [];
  for (const { pool, d } of dealsOf(POOLS.filter(p => p !== 'human'), DEALS)) sources.push({ pool, seed: d.seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck });
  if (POOLS.includes('human'))
    for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) {
      const seed = Number(f.replace(/\D+/g, '')) || 0;
      if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed))) sources.push({ pool: 'human', seed, file: join(HUMAN_DIR, f) });
    }
  if (POOLS.includes('human')) for (const f of EXTRA_HUMAN) if (!DEALS.length || DEALS.includes(f)) sources.push({ pool: 'human', seed: 82, file: f });
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, commits: COMMITS, sources: mine.length, rss: Math.round(process.memoryUsage().rss / 1e6), loadS: Math.round((Date.now() - started) / 1000) });

  for (const source of mine) {
    if (elapsed() > MAX_MIN) {
      out({ kind: 'cut', pool: source.pool, seed: source.seed, file: source.file });
      continue;
    }
    try {
      const dec: Record<string, { n: number; baseMs: number; tipMs: number; baseMax: number; tipMax: number }> = {};
      const diffs: Record<string, unknown>[] = [];
      /** Moved picks by commit, then by `${kind}:${tag}`. */
      const byCommit: Record<string, Record<string, number>> = {};
      const otherBy: Record<string, number> = {};
      /** Moved picks by kind, first commit and the tip's paths fired in that ask (the trace). */
      const tracedBy: Record<string, number> = {};
      const classBoards: Record<string, number> = {};
      let tagTurn = -1;
      let nDiff = 0;
      let cancels = 0;
      let checked = 0;
      let copyDiff = 0;
      let step = 0;
      let late = false;
      for (const k of FIRE_KEYS) fire[k] = 0;
      const rezSplit = { windows: 0, boards: 0, moved: 0, errors: 0 };
      const core = T.base.core;

      const ask = (n: string, s: GameState, side: Side, how: How, fields: Fields): { pick: string; ms: number; fired?: string } => {
        const t = T[n];
        const f0 = n === tipName ? { ...fire } : undefined;
        t.clear();
        const agent = copyFields(fields, t.createAgent(side, 'normal'));
        const s2 = structuredClone(s);
        g2.shadow = n === tipName && !process.env.NOSHADOW;
        g2.shadowMs = 0;
        const t0 = performance.now();
        let a: GameAction | null;
        if (how === 'window') {
          const w = s2.priority!;
          const asked = t.core.wantsStop(s2, side, w);
          a = null;
          if (asked && side === 'corp' && (w.step === 'approach_ice' || w.step === 'approach_server')) a = agent.chooseRez?.(s2, t.po.rezCandidates(s2, w.step)) ?? null;
          else if (asked && side === 'runner' && w.step === 'corp_action') a = agent.chooseOffTurn?.(s2) ?? null;
          a ??= { type: 'PASS', player: side } as GameAction;
        } else a = agent.chooseAction(s2);
        const ms = performance.now() - t0 - g2.shadowMs;
        g2.shadow = false;
        // The tip's new paths this one ask reached (its trace: a move at commit k with k's path fired here is traced).
        const fired = f0 ? FIRE_KEYS.filter(k => fire[k] > f0[k]).join('+') || 'none' : undefined;
        return { pick: pickKey(a), ms, ...(fired ? { fired } : {}) };
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, real?: string) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        const cls = classesOf(core, s);
        const turnKey = s.turnNumber * 2 + (s.activePlayer === 'corp' ? 0 : 1);
        for (const c of cls) classBoards[c] = (classBoards[c] ?? 0) + 1;
        if (cls.length) tagTurn = turnKey;
        const order = (source.seed * 31 + step * 131) % 2 ? ['base', tipName] : [tipName, 'base'];
        const res: Record<string, { pick: string; ms: number; fired?: string }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields);
        const D = (dec[k] ??= { n: 0, baseMs: 0, tipMs: 0, baseMax: 0, tipMax: 0 });
        D.n++;
        D.baseMs += res.base.ms;
        D.tipMs += res[tipName].ms;
        D.baseMax = Math.max(D.baseMax, res.base.ms);
        D.tipMax = Math.max(D.tipMax, res[tipName].ms);
        if (real !== undefined && res.base.pick !== pickKey(JSON.parse(real))) copyDiff++;
        const same = res.base.pick === res[tipName].pick;
        if (how === 'window' && side === 'corp' && s.priority?.step === 'approach_ice' && cls.includes('leech')) {
          // Red team S2: does the approached ice's cheapest plan with the lowering view fall below bestBreakPlan's?
          try {
            const run = s.activeRun!;
            const ice = s.corp.servers[run.server]?.ice[run.icePosition!];
            if (ice && !ice.isRezzed) {
              rezSplit.windows++;
              const R = T[tipName].runs;
              const n = Math.max(1, (core.cardDef(ice).text?.match(/\[subroutine\]/g) ?? []).length);
              const up = { ...ice, isRezzed: true };
              const best = R.bestBreakPlan(s, up, n);
              const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
              const low = R.breakPlans(s, up, n, { lowers: R.lowerView(rig, (c: any) => c.tokens?.virus ?? 0) });
              const cheapest = Math.min(Infinity, ...low.map((p: any) => p.plan.credits));
              if (cheapest < (best ? best.credits : Infinity)) {
                rezSplit.boards++;
                if (!same) rezSplit.moved++;
              }
            }
          } catch {
            rezSplit.errors++;
          }
        }
        const full = !same || (CHECK > 0 && (source.seed * 7 + step) % CHECK === 0);
        if (!full) return;
        if (same) checked++;
        for (const n of chain.slice(1, -1)) res[n] = ask(n, s, side, how, fields);
        const tag = `${k}:${cls.join('+') || (tagTurn === turnKey ? 'sameTurn' : 'other')}`;
        let moved = false;
        for (let i = 1; i < chain.length; i++) {
          if (res[chain[i]].pick === res[chain[i - 1]].pick) continue;
          moved = true;
          const c = (byCommit[chain[i]] ??= {});
          c[tag] = (c[tag] ?? 0) + 1;
        }
        if (same) {
          if (moved) cancels++;
          return;
        }
        nDiff++;
        {
          const first = chain.find((n, i) => i > 0 && res[n].pick !== res[chain[i - 1]].pick);
          const key = `${k}:${first}:${res[tipName].fired}`;
          tracedBy[key] = (tracedBy[key] ?? 0) + 1;
        }
        if (!cls.length) {
          const about = `${tag}:${aboutOf(core, s, res.base.pick)}`;
          otherBy[about] = (otherBy[about] ?? 0) + 1;
          if (process.env.PROBE) {
            const r = s.runner as any;
            const rig = r.rig;
            out({ kind: 'probe', step, T: s.turnNumber, picks: Object.fromEntries(chain.map(n => [n, res[n].pick.slice(0, 120)])), grip: r.grip.map((c: any) => c.cardCode), stackTop: r.stack.slice(0, 6).map((c: any) => c.cardCode), rig: [...rig.programs, ...rig.hardware, ...rig.resources].map((c: any) => c.cardCode + (c.hostedOnId ? '@' + c.hostedOnId : '')), credits: r.credits, clicks: r.clicks });
          }
        }
        if (diffs.length < KEEP) {
          const run = s.activeRun;
          const first = chain.find((n, i) => i > 0 && res[n].pick !== res[chain[i - 1]].pick);
          diffs.push({ step, T: s.turnNumber, k, cls, first, run: run ? `${run.server}/${run.phase}` : null, window: s.priority?.step, about: aboutOf(core, s, res.base.pick), fired: res[tipName].fired, base: res.base.pick.slice(0, 200), tip: res[tipName].pick.slice(0, 200) });
        }
      };

      let turns = 0;
      let winner: string | null = null;
      let leechDeck = false;
      if (source.pool !== 'human') {
        const play = T.play;
        play.clear();
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === source.corpDeck);
        const r = DECK_POOL.find(x => x.side === 'runner' && x.name === source.runnerDeck);
        if (!c || !r) throw new Error(`deal ${source.seed}: deck not found`);
        leechDeck = !!(r as any).cards?.Leech;
        const agents: Record<Side, any> = { corp: play.createAgent('corp', 'normal'), runner: play.createAgent('runner', 'normal') };
        const g = new play.GameRunner(play.core.createInitialGameState(play.decks.deckGameSetup(source.seed, c, r)), agents);
        let asked: { s: GameState; side: Side; fields: Fields; real: string }[] = [];
        for (const side of ['corp', 'runner'] as const) {
          const ag = agents[side];
          const f = ag.chooseAction.bind(ag);
          ag.chooseAction = (s: GameState) => {
            const at = { s: structuredClone(s), side, fields: snapshot(ag) };
            const a = f(s);
            asked.push({ ...at, real: JSON.stringify(a ?? null) });
            return a;
          };
        }
        for (step = 0; step < MAX_STEPS && !g.state.winner; step++) {
          const s: GameState = g.state;
          if (isWindow(s)) {
            const side = s.priority!.holder as Side;
            decision(structuredClone(s), side, 'window', snapshot(agents[side]));
          }
          const more = g.step();
          const now = asked;
          asked = [];
          for (const x of now) decision(x.s, x.side, 'act', x.fields, x.real);
          if (!more || late) break;
        }
        turns = g.state.turnNumber;
        winner = g.state.winner ?? null;
      } else {
        const report = JSON.parse(readFileSync(source.file!, 'utf8'));
        leechDeck = JSON.stringify(report.config?.runnerDeck ?? '').includes('30008') || JSON.stringify(report.config?.runnerDeck ?? '').includes('Leech');
        let s: GameState = core.createInitialGameState(T.base.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === 'state') s = report.state;
        T.play.clear();
        const live: Record<Side, any> = { corp: T.play.createAgent('corp', 'normal'), runner: T.play.createAgent('runner', 'normal') };
        for (const move of (report.moves ?? []) as GameAction[]) {
          if (late || step >= MAX_STEPS) break;
          const side = core.actingSide(s) as Side | null;
          if (side && !s.winner) decision(s, side, isWindow(s) ? 'window' : 'act', snapshot(live[side]));
          s = core.executeAction(s, move);
          step++;
        }
        turns = s.turnNumber;
        winner = s.winner ?? null;
      }
      const r1 = (x: number) => Math.round(x);
      out({
        kind: 'deal',
        pool: source.pool,
        seed: source.seed,
        ...(source.file ? { file: source.file } : {}),
        steps: step,
        T: turns,
        winner,
        late,
        dec: Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, { n: v.n, baseMs: r1(v.baseMs), tipMs: r1(v.tipMs), baseMax: r1(v.baseMax), tipMax: r1(v.tipMax) }])),
        nDiff,
        byCommit,
        otherBy,
        classBoards,
        checked,
        cancels,
        copyDiff,
        fire: { ...fire },
        rezSplit,
        leechDeck,
        tracedBy,
        diffs,
      });
    } catch (e) {
      out({ kind: 'error', pool: source.pool, seed: source.seed, file: source.file, error: String((e as Error)?.stack ?? e).slice(0, 600) });
    }
  }
  out({ kind: 'end', shard, minutes: Math.round(elapsed() * 10) / 10 });
}

main().then(
  () => process.exit(0),
  e => {
    out({ kind: 'fatal', error: String((e as Error)?.stack ?? e).slice(0, 800) });
    process.exit(1);
  }
);
