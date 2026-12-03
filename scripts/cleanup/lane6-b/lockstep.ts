/**
 * Cleanup lane 6 brief B's lockstep and its step 0 counts (netrunner-ai/cleanup/lane6/brief-b-run-and-prompt.md rev 0 with
 * the rev 1 rulings, "Bars" bar 1, item 2 step 0, item 3 step 0). Measurement only; nothing in src. A copy of
 * scripts/archive/untangle/corp-cp-fix-lockstep.ts with its tags changed.
 *
 * Three trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   play    BASE's src from git: plays the self-play deals (Normal v Normal), so every board is the base's own game;
 *   parent  PARENT's src (default BASE), patched by PARENT_PATCH;
 *   tip     TIP's src (a full SHA; default this checkout's src), patched by TIP_PATCH, with the tag counters.
 * Every decision (chooseAction, either side) and every priority window is asked of both trees, with fresh agents carrying
 * the playing agent's fields, in a seeded order per board. A moved pick is tagged by what the tip read inside it, in order:
 *   'breachServer'   item 1 (F169): a stake read (stakeServer) on a run whose breached server is not the attacked one
 *                    (Maintenance Access, Eru, Beatriz; or no breach: Burner, Privileged Access);
 *   'faceupArchives' item 1 (C-S1, F185's pools half): runLoss's Archives line read a faceup agenda;
 *   'belowFloor'     item 2 (F178): serverHold was given corpCredits below 0;
 *   'discardNamed'   item 3 (F179): an answer named discarded cards (a `discard` choice);
 *   'other'          none of these (bar: 0; named by the prompt's card or the action type, `otherBy`).
 * Patches (each must match once, or is skipped where marked optional and absent):
 *   PARENT_PATCH=floorCount  item 2 step 0: every serverHold call with corpCredits < 0 is counted by its caller, and asked
 *                            again at 0 (`flip`: holds false at the negative and true at 0; `back`: the other way);
 *   TIP_PATCH=clamp          item 2 step 0: the clamp at serverHold's entry (the brief's change) in the tip;
 *   TIP_PATCH=named          item 3 step 0: answerNames names a discard's cards (the brief's change) in the tip;
 *   SCORES=1                 both trees log every option's score of a top-level discard (scoredAnswer), per board.
 * ONLY=discard asks only the boards with a discard prompt open (item 3 step 0).
 * POOL=human: the human-game files replayed move by move.
 *
 *   ARGS="BASE=<full sha> POOL=nrdb DEALS=1001 MAX_STEPS=300" npx vite-node scripts/cleanup/lane6-b/lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/cleanup/lane6-b/lockstep.ts -- BASE=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/cleanup/lane6-b/lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../../runner-rework/facts-trees';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
const sha = (x: string) => /^[0-9a-f]{40}$/.test(x);
if (!sha(BASE)) throw new Error('BASE=<full sha> is required');
const PARENT = process.env.PARENT || BASE;
const TIP = process.env.TIP ?? '';
const PARENT_PATCH = (process.env.PARENT_PATCH ?? '').split(',').filter(Boolean);
const TIP_PATCH = (process.env.TIP_PATCH ?? '').split(',').filter(Boolean);
const SCORES = !!process.env.SCORES;
const ONLY = process.env.ONLY ?? '';
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/lane6b-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 20);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const elapsed = () => (Date.now() - started) / 60000;
type Side = 'corp' | 'runner';
type How = 'act' | 'window';
type TreeName = 'play' | 'parent' | 'tip';
type Hits = { stake: number; faceup: number; floor: number; discard: number };

/** A pick as text, a prompt's card list sorted (the same cards in another order are the same answer). */
const pickKey = (a: unknown): string => {
  if (!a || typeof a !== 'object') return JSON.stringify(a ?? null);
  const x = a as any;
  if (x.type === 'RESOLVE_PROMPT' && Array.isArray(x.choice?.cardInstanceIds)) return JSON.stringify({ ...x, choice: { ...x.choice, cardInstanceIds: [...x.choice.cardInstanceIds].sort() } });
  return JSON.stringify(x);
};

/** umirror-count.ts snapshot/copyFields: plain data cloned, class instances by their fields, functions skipped. */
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

/** GameRunner.step's window: the side not taking its turn holds priority, no prompt open. */
const isWindow = (s: GameState): boolean => s.pendingPrompts.length === 0 && !!s.priority && s.priority.holder !== s.activePlayer;
/** What a moved pick is about: the active prompt's card and step, or its kind, or the action's type. */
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

/** cMain, cWin, cOther (Corp); rMain, rRun, rWin (Runner). */
function kindOf(core: any, s: GameState, side: Side, how: How): string {
  if (how === 'window') return side === 'corp' ? 'cWin' : 'rWin';
  if (side === 'corp') return !s.activeRun && s.activePlayer === 'corp' && !core.activePrompt(s) && !s.turnStep ? 'cMain' : 'cOther';
  return s.activeRun ? 'rRun' : 'rMain';
}

// ------------------------------------------------------------------------------------------------ patches
type Patch = { file: string; from: string; to: string; optional?: boolean };
const HOLD_ENTRY = 'export function serverHold(state: GameState, server: string, opts: HoldOptions): Hold {\n';
/** The tip's counters (globalThis.__l6t) and the parent's step 0 counts (globalThis.__l6p). */
const header = (g: string) => `const L6 = ((globalThis as any).${g} ??= { stake: 0, faceup: 0, floor: 0, discard: 0, neg: 0, flip: 0, back: 0, inner: false, sites: {}, flipSites: {}, scores: [] });\n`;
const TIP_TAGS: Patch[] = [
  // Item 1: a stake read where the breached server is not the attacked one (optional: absent from a base tree)
  {
    file: 'ai/corp/pools.ts',
    from: "export const stakeServer = (run: NonNullable<GameState['activeRun']>): string | null => (run.breachInstead === 'none' ? null : breachedServer(run));",
    to: "export const stakeServer = (run: NonNullable<GameState['activeRun']>): string | null => ((x: string | null) => (x !== run.server && L6.stake++, x))(run.breachInstead === 'none' ? null : breachedServer(run));",
    optional: true,
  },
  {
    file: 'ai/corp/pools.ts',
    from: '    loss += [...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(isAgenda).reduce((n, c) => n + steal(c), 0);',
    to: '    if (state.corp.archives.faceUp.some(isAgenda)) L6.faceup++;\n    loss += [...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(isAgenda).reduce((n, c) => n + steal(c), 0);',
    optional: true,
  },
  // Item 2: serverHold given corpCredits below 0 (counted before any clamp)
  { file: 'ai/corp/hold.ts', from: HOLD_ENTRY, to: `${HOLD_ENTRY}  if (opts.corpCredits !== undefined && opts.corpCredits < 0) L6.floor++;\n` },
  // Item 3: an answer naming a discard's cards (counted in any tree; it moves a pick only where the tip names them)
  { file: 'ai/prompts.ts', from: '    const c = action.choice;\n', to: "    const c = action.choice;\n    if (c.kind === 'discard' && c.cardInstanceIds.length) L6.discard++;\n" },
];
const PATCHES: Record<string, Patch[]> = {
  floorCount: [
    {
      file: 'ai/corp/hold.ts',
      from: HOLD_ENTRY,
      to: `${HOLD_ENTRY}  if (opts.corpCredits !== undefined && opts.corpCredits < 0 && !L6.inner) {
    L6.inner = true;
    try {
      const h = serverHold(state, server, opts);
      const z = serverHold(state, server, { ...opts, corpCredits: 0 });
      const line = (new Error().stack ?? '').split('\\n').find((l: string, i: number) => i > 1 && !l.includes('serverHold')) ?? '?';
      const site = (line.match(/src\\/(ai\\/[^:)]+:\\d+)/)?.[1] ?? line.trim()).slice(0, 80);
      L6.neg++;
      L6.sites[site] = (L6.sites[site] ?? 0) + 1;
      if (!h.holds && z.holds) {
        L6.flip++;
        L6.flipSites[site] = (L6.flipSites[site] ?? 0) + 1;
      }
      if (h.holds && !z.holds) L6.back++;
      return h;
    } finally {
      L6.inner = false;
    }
  }
`,
    },
  ],
  clamp: [{ file: 'ai/corp/hold.ts', from: HOLD_ENTRY, to: `${HOLD_ENTRY}  if (opts.corpCredits !== undefined && opts.corpCredits < 0) opts = { ...opts, corpCredits: 0 };\n` }],
  named: [
    {
      file: 'ai/prompts.ts',
      from: "    if (c.kind === 'effect_cards') c.cardInstanceIds.forEach(id => ids.add(id));\n",
      to: "    if (c.kind === 'effect_cards') c.cardInstanceIds.forEach(id => ids.add(id));\n    if (c.kind === 'discard') c.cardInstanceIds.forEach(id => ids.add(id));\n",
    },
  ],
  scores: [
    {
      file: 'ai/prompts.ts',
      from: '    if (score > bestScore || (score === bestScore && deckTie(state, action, best))) {\n',
      to: "    if (prompt.kind === 'discard' && at.depth === 0) L6.scores.push({ ids: action.type === 'RESOLVE_PROMPT' && action.choice.kind === 'discard' ? action.choice.cardInstanceIds : [], score });\n    if (score > bestScore || (score === bestScore && deckTie(state, action, best))) {\n",
    },
  ],
};

function patch(dir: string, patches: Patch[], g: string) {
  for (const p of patches) {
    const f = join(dir, 'src', p.file);
    const text = readFileSync(f, 'utf8');
    if (p.optional && !text.includes(p.from)) continue;
    if (text.split(p.from).length !== 2) throw new Error(`patch: ${p.file} does not hold exactly one ${p.from.slice(0, 80)}`);
    const h = header(g);
    writeFileSync(f, (text.includes(h) ? '' : h) + text.replace(p.from, () => p.to));
  }
}

function fetchSha(x: string) {
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${x}^{commit}`, { stdio: 'ignore' });
      return;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${x}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
}

function trees(): Record<TreeName, string> {
  rmSync(root, { recursive: true, force: true });
  for (const x of [BASE, PARENT, ...(sha(TIP) ? [TIP] : [])]) fetchSha(x);
  const dirs = { play: join(root, 'play'), parent: join(root, 'parent'), tip: join(root, 'tip') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.play}`);
  execSync(`git archive ${PARENT} src | tar -x -C ${dirs.parent}`);
  if (sha(TIP)) execSync(`git archive ${TIP} src | tar -x -C ${dirs.tip}`);
  else cpSync(process.env.TIP_SRC ?? 'src', join(dirs.tip, 'src'), { recursive: true });
  // The tip's own change patches first (they add the lines the tags read), then the tags
  patch(dirs.tip, TIP_PATCH.flatMap(p => PATCHES[p] ?? []), '__l6t');
  patch(dirs.tip, [...TIP_TAGS, ...(SCORES ? PATCHES.scores : [])], '__l6t');
  patch(dirs.parent, [...PARENT_PATCH.flatMap(p => PATCHES[p] ?? []), ...(SCORES ? PATCHES.scores : [])], '__l6p');
  return dirs;
}

const G = (g: string): any => ((globalThis as any)[g] ??= { stake: 0, faceup: 0, floor: 0, discard: 0, neg: 0, flip: 0, back: 0, inner: false, sites: {}, flipSites: {}, scores: [] });
const hits = (): Hits => {
  const t = G('__l6t');
  return { stake: t.stake, faceup: t.faceup, floor: t.floor, discard: t.discard };
};

async function main() {
  const dirs = trees();
  const T: Record<string, Tree & { po: any }> = {};
  for (const n of ['play', 'parent', 'tip'] as const) {
    const t = await loadTree(n, dirs[n]);
    T[n] = { ...t, po: await import(/* @vite-ignore */ join(dirs[n], 'src/ai/playout.ts')) };
  }

  const sources: { pool: string; seed: number; corpDeck?: string; runnerDeck?: string; file?: string }[] = [];
  for (const { pool, d } of dealsOf(POOLS.filter(p => p !== 'human'), DEALS)) sources.push({ pool, seed: d.seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck });
  if (POOLS.includes('human'))
    for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) {
      const seed = Number(f.replace(/\D+/g, '')) || 0;
      if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed))) sources.push({ pool: 'human', seed, file: join(HUMAN_DIR, f) });
    }
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, parent: PARENT, tip: TIP || 'checkout', parentPatch: PARENT_PATCH, tipPatch: TIP_PATCH, sources: mine.length, loadS: Math.round((Date.now() - started) / 1000) });

  for (const source of mine) {
    if (elapsed() > MAX_MIN) {
      out({ kind: 'cut', pool: source.pool, seed: source.seed, file: source.file });
      continue;
    }
    try {
      const dec: Record<string, { n: number; parentMs: number; tipMs: number; parentMax: number; tipMax: number }> = {};
      const diffs: Record<string, unknown>[] = [];
      const diffBy: Record<string, number> = {};
      const otherBy: Record<string, number> = {};
      const discards: Record<string, unknown>[] = [];
      let nDiff = 0;
      let copyDiff = 0;
      let step = 0;
      let late = false;
      const core = T.parent.core;
      const p0 = { ...G('__l6p'), sites: { ...G('__l6p').sites }, flipSites: { ...G('__l6p').flipSites } };
      let floorDecisions = 0;
      let flipDecisions = 0;

      /** One tree's answer on a copy of the board, with a fresh agent carrying `fields`. */
      const ask = (n: 'parent' | 'tip', s: GameState, side: Side, how: How, fields: Fields): { pick: string; ms: number; hit?: Hits; scores?: unknown[] } => {
        const t = T[n];
        const h0 = hits();
        const g = G(n === 'tip' ? '__l6t' : '__l6p');
        g.scores = [];
        t.clear();
        const agent = copyFields(fields, t.createAgent(side, 'normal'));
        const s2 = structuredClone(s);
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
        const ms = performance.now() - t0;
        const h1 = hits();
        const hit = n === 'tip' ? { stake: h1.stake - h0.stake, faceup: h1.faceup - h0.faceup, floor: h1.floor - h0.floor, discard: h1.discard - h0.discard } : undefined;
        return { pick: pickKey(a), ms, hit, scores: SCORES ? g.scores : undefined };
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, real?: string) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const prompt = core.activePrompt(s);
        const discard = how === 'act' && prompt?.kind === 'discard' && prompt.side === side;
        if (ONLY === 'discard' && !discard) return;
        const k = kindOf(core, s, side, how);
        const order: ('parent' | 'tip')[] = (source.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
        const pBefore = { neg: G('__l6p').neg, flip: G('__l6p').flip };
        const res: Record<string, { pick: string; ms: number; hit?: Hits; scores?: unknown[] }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields);
        if (G('__l6p').neg > pBefore.neg) floorDecisions++;
        if (G('__l6p').flip > pBefore.flip) flipDecisions++;
        const D = (dec[k] ??= { n: 0, parentMs: 0, tipMs: 0, parentMax: 0, tipMax: 0 });
        D.n++;
        D.parentMs += res.parent.ms;
        D.tipMs += res.tip.ms;
        D.parentMax = Math.max(D.parentMax, res.parent.ms);
        D.tipMax = Math.max(D.tipMax, res.tip.ms);
        if (real !== undefined && res.parent.pick !== pickKey(JSON.parse(real))) copyDiff++;
        if (discard && discards.length < KEEP) {
          const name = (id: string) => core.getCardDefinition(core.findCardAnywhere(s, id)?.cardCode ?? '')?.title ?? id;
          const show = (xs: unknown[] | undefined) => (xs ?? []).map((x: any) => ({ cards: x.ids.map(name).join('+'), score: Math.round(x.score * 1000) / 1000 }));
          discards.push({ step, T: s.turnNumber, side, count: prompt.count, hand: (side === 'corp' ? s.corp.hq : s.runner.grip).map((c: any) => name(c.instanceId)), parent: show(res.parent.scores), tip: show(res.tip.scores), parentPick: res.parent.pick.slice(0, 160), tipPick: res.tip.pick.slice(0, 160), moved: res.parent.pick !== res.tip.pick });
        }
        if (res.parent.pick === res.tip.pick) return;
        nDiff++;
        const h = res.tip.hit!;
        const tag = `${k}:${h.stake ? 'breachServer' : h.faceup ? 'faceupArchives' : h.floor ? 'belowFloor' : h.discard ? 'discardNamed' : 'other'}`;
        diffBy[tag] = (diffBy[tag] ?? 0) + 1;
        const about = `${tag}:${aboutOf(core, s, res.parent.pick)}`;
        otherBy[about] = (otherBy[about] ?? 0) + 1;
        if (diffs.length < KEEP) {
          const run = s.activeRun;
          diffs.push({ step, T: s.turnNumber, k, run: run ? `${run.server}/${run.phase}${run.breachInstead ? `>${run.breachInstead}` : ''}` : null, window: s.priority?.step, parent: res.parent.pick.slice(0, 200), tip: res.tip.pick.slice(0, 200) });
        }
      };

      let turns = 0;
      let winner: string | null = null;
      if (source.pool !== 'human') {
        const play = T.play;
        play.clear();
        const c = DECK_POOL.find(x => x.side === 'corp' && x.name === source.corpDeck);
        const r = DECK_POOL.find(x => x.side === 'runner' && x.name === source.runnerDeck);
        if (!c || !r) throw new Error(`deal ${source.seed}: deck not found`);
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
        let s: GameState = core.createInitialGameState(T.parent.decks.deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
        if (report.startStops) s = { ...s, stops: report.startStops };
        if (report.startsAt === 'state') s = report.state;
        T.parent.clear();
        const live: Record<Side, any> = { corp: T.parent.createAgent('corp', 'normal'), runner: T.parent.createAgent('runner', 'normal') };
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
      const p1 = G('__l6p');
      const delta = (a: Record<string, number>, b: Record<string, number>) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, v - (b[k] ?? 0)]).filter(([, v]) => (v as number) > 0));
      out({
        kind: 'deal',
        pool: source.pool,
        seed: source.seed,
        ...(source.file ? { file: source.file } : {}),
        steps: step,
        T: turns,
        winner,
        late,
        dec: Object.fromEntries(Object.entries(dec).map(([k, v]) => [k, { n: v.n, parentMs: r1(v.parentMs), tipMs: r1(v.tipMs), parentMax: r1(v.parentMax), tipMax: r1(v.tipMax) }])),
        nDiff,
        diffBy,
        diffs,
        otherBy,
        copyDiff,
        ...(PARENT_PATCH.includes('floorCount') ? { floor: { neg: p1.neg - p0.neg, flip: p1.flip - p0.flip, back: p1.back - p0.back, sites: delta(p1.sites, p0.sites), flipSites: delta(p1.flipSites, p0.flipSites), floorDecisions, flipDecisions } } : {}),
        ...(discards.length ? { discards } : {}),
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
