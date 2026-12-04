/**
 * corp-cp-fix's lockstep (brief netrunner-ai/checkpoints/2026-12-03-joint-rd/corp-cp-fix.md, rev 1 C8 and rev 2 item 3).
 * Measurement only; nothing in src. A copy of f173-lockstep.ts with its tags changed: 'certainSet' (item 3: the tip's
 * certainWin, through stealSet, answers differently from c1's, kept beside it by the patch), 'leoRez' and 'scoreNowDrop'
 * (items 1 and 2, added when they are built), 'stopper' (a Corp prompt of a stopper card), 'other' (bar: 0).
 *
 * Three trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   play    BASE's src from git: plays the self-play deals (Normal v Normal), so every board is the parent's own game;
 *   parent  BASE's src again;
 *   tip     this checkout's src, with counters patched into its copy (TAGS below; the checkout is not touched).
 * Every decision (chooseAction, either side) and every priority window is asked of both trees, with fresh agents carrying
 * the playing agent's fields, in a seeded order per board. A moved pick is tagged by what the tip read inside it:
 *   'stopper'  the active prompt is the Corp's, from a card with a stopper entry (class 3 when its runLoss > 0: `stops`);
 *   'certainSet' item 3 (above; NO_CERTAIN=1 leaves it out, for items 1-2 against item 3's tree); 'leoRez', 'leoKept',
 *              'scoreNowDrop': items 1 and 2 (TAGS);
 *   'other'    none of these (bar: 0; named by the prompt's card or the action type, `otherBy`).
 * A pick with several reads takes the first tag in that order. Bar: 'other' 0 on both sides; time within +3% (brief).
 * POOL=human: the human-game files (and issue #82's game, EXTRA_HUMAN) replayed move by move.
 *
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/archive/untangle/corp-cp-fix-lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/archive/untangle/corp-cp-fix-lockstep.ts -- BASE=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/archive/untangle/f173-lockstep-sum.mjs (its tags are read as they come).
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
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/corp-cp-fix-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 20);
const HUMAN_DIR = process.env.HUMAN_DIR ?? 'tests/fixtures/human-games';
// Issue #82's own game (kept out of human-games so other threads' human-file counts don't move mid-round)
const EXTRA_HUMAN = (process.env.EXTRA_HUMAN ?? 'tests/fixtures/bug-report-82-maintenance-access.json').split(',').filter(Boolean);
const started = Date.now();
const out = (x: Record<string, unknown>) => console.log(JSON.stringify(x));
const DECK_POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const elapsed = () => (Date.now() - started) / 60000;
type Side = 'corp' | 'runner';
type How = 'act' | 'window';
type TreeName = 'play' | 'parent' | 'tip';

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
/** The Corp's prompt from a card with a stopper entry (CardAI.stopper, U8; read from the tip's cards). */
const stopPrompt = (core: any, cards: any, s: GameState): boolean => {
  const p = core.activePrompt(s);
  return !!p && p.side === 'corp' && 'source' in p && !!cards[p.source.cardCode]?.stopper;
};
/** What a moved 'other' pick is about: the active prompt's card and step, or the action's type. */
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

function trees(): Record<TreeName, string> {
  rmSync(root, { recursive: true, force: true });
  for (let tries = 0; ; tries++) {
    try {
      execSync(`git cat-file -e ${BASE}^{commit}`, { stdio: 'ignore' });
      break;
    } catch {
      try {
        execSync(`git fetch --depth 1 origin ${BASE}`, { stdio: 'ignore' });
      } catch (e) {
        if (tries >= 8) throw e;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000 + 700 * (shard % 4));
      }
    }
  }
  const dirs = { play: join(root, 'play'), parent: join(root, 'parent'), tip: join(root, 'tip') };
  for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.play}`);
  execSync(`git archive ${BASE} src | tar -x -C ${dirs.parent}`);
  cpSync(process.env.TIP_SRC ?? 'src', join(dirs.tip, 'src'), { recursive: true });
  for (const [file, from, to] of TAGS) {
    const f = join(dirs.tip, 'src', file);
    const text = readFileSync(f, 'utf8');
    // Commits 2 and 3 are parked (hand-off 70ac6dbf): their tags patch only a tree that holds them
    if (OPTIONAL.has(from) && !text.includes(from)) continue;
    if (text.split(from).length !== 2) throw new Error(`tag patch: ${file} does not hold exactly one ${from}`);
    writeFileSync(f, (text.includes(HIT) ? '' : HIT) + text.replace(from, to));
  }
  return dirs;
}

/** The tip's counters: one global object, read before and after each of the tip's answers. */
const HIT = 'const F173H = ((globalThis as any).__f173 ??= { set: 0, arch: 0, av: 0, kept: 0 });\n';
const hits = (): { set: number; arch: number; av: number; kept: number } => ({ ...((globalThis as any).__f173 ?? { set: 0, arch: 0, av: 0, kept: 0 }) });
const OPTIONAL = new Set<string>([
  "if (use.gain > 0 && use.after) return evaluate(use.after, 'corp');",
  "if (after.runner.clicks > 0 && !serverHold(after, server.id, { when: 'restOfTurn' }).holds) return { gain: 0 };",
  "!serverHold(s, v.id, { when: 'runnerTurn' }).holds);",
]);
const TAGS: [string, string, string][] = [
  // Item 3: the tip's certainWin (stealSet) answers differently from c1's (the patch keeps c1's beside it): 'certainSet'
  ...(process.env.NO_CERTAIN ? [] : [['ai/corp/pools.ts', "export function certainWin(state: GameState, id: string, accesses: number): boolean {", "export function certainWin(state: GameState, id: string, accesses: number): boolean {\n  const now = certainWinNew(state, id, accesses);\n  if (now !== certainWinOld(state, id, accesses)) F173H.set++;\n  return now;\n}\nfunction certainWinOld(state: GameState, id: string, accesses: number): boolean {\n  if (!state.corp.servers[id]) return false;\n  const fixed = fixedAgendas(state, id);\n  const pool = accessPool(state, id);\n  let lowest = 0;\n  if (pool) {\n    const k = Math.min(id === 'rd' ? Math.min(accesses, state.corp.rd.length) : accesses, pool.size);\n    if (k <= 0) return false;\n    const all = [...pool.each, ...Array<number>(Math.max(0, pool.size - pool.each.length)).fill(0)].sort((a, b) => a - b);\n    lowest = all.slice(0, k).reduce((a, b) => a + b, 0);\n  }\n  if (!stealWins(state, fixed.reduce((n, c) => n + pts(c), 0) + lowest)) return false;\n  return [...fixed, ...(pool?.agendas ?? [])].every(a => canPaySteal(state, id, a));\n}\nfunction certainWinNew(state: GameState, id: string, accesses: number): boolean {"]] as [string, string, string][]),

  // Items 1 and 2 (optional: absent from item 3's tree). 'leoRez': the rez model's end board took LEO's after-board
  // (rezModel branch, corp/rez.ts leoEnd); 'leoKept': leoGain's rev 1 C1 gate kept LEO (the server open for the rest of the
  // turn); 'scoreNowDrop': a score line dropped for a newly installed winning agenda in a server that does not hold
  ['ai/corp/rez.ts', "if (use.gain > 0 && use.after) return evaluate(use.after, 'corp');", "if (use.gain > 0 && use.after) return (F173H.arch++, evaluate(use.after, 'corp'));"],
  ['ai/corp/rez.ts', "if (after.runner.clicks > 0 && !serverHold(after, server.id, { when: 'restOfTurn' }).holds) return { gain: 0 };", "if (after.runner.clicks > 0 && !serverHold(after, server.id, { when: 'restOfTurn' }).holds) return (F173H.kept++, { gain: 0 });"],
  ['ai/winNow.ts', "!serverHold(s, v.id, { when: 'runnerTurn' }).holds);", "!serverHold(s, v.id, { when: 'runnerTurn' }).holds && ++F173H.av > 0);"],
];

async function main() {
  const dirs = trees();
  const T: Record<string, Tree & { po: any; pools: any; prompts: any }> = {};
  for (const n of ['play', 'parent', 'tip'] as const) {
    const t = await loadTree(n, dirs[n]);
    // The same module (loadTree imported it by this path): rezCandidates for the window's candidates
    T[n] = { ...t, po: await import(/* @vite-ignore */ join(dirs[n], 'src/ai/playout.ts')), pools: await import(/* @vite-ignore */ join(dirs[n], 'src/ai/corp/pools.ts')), prompts: await import(/* @vite-ignore */ join(dirs[n], 'src/ai/prompts.ts')) };
  }

  const sources: { pool: string; seed: number; corpDeck?: string; runnerDeck?: string; file?: string }[] = [];
  for (const { pool, d } of dealsOf(POOLS.filter(p => p !== 'human'), DEALS)) sources.push({ pool, seed: d.seed, corpDeck: d.corpDeck, runnerDeck: d.runnerDeck });
  if (POOLS.includes('human'))
    for (const f of readdirSync(HUMAN_DIR).filter(f => f.endsWith('.json')).sort()) {
      const seed = Number(f.replace(/\D+/g, '')) || 0;
      if (!DEALS.length || DEALS.includes(f) || DEALS.includes(String(seed))) sources.push({ pool: 'human', seed, file: join(HUMAN_DIR, f) });
    }
  if (POOLS.includes('human')) for (const f of EXTRA_HUMAN) if (!DEALS.length || DEALS.includes(f)) sources.push({ pool: 'human', seed: 82, file: f });
  const mine = sources.filter((_, k) => k % shards === shard);
  out({ kind: 'start', shard, shards, base: BASE, sources: mine.length, rss: Math.round(process.memoryUsage().rss / 1e6), loadS: Math.round((Date.now() - started) / 1000) });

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
      let nDiff = 0;
      let stopBoards = 0;
      const stopMs: { p: number; t: number; loss: number; parent: string; tip: string }[] = [];
      let copyDiff = 0;
      let step = 0;
      let late = false;
      const core = T.parent.core;
      const cards = T.tip.cards;
      const loss = (s: GameState): number => Number(T.tip.pools?.runLoss?.(s) ?? NaN);

      /** One tree's answer on a copy of the board, with a fresh agent carrying `fields`. */
      const ask = (n: 'parent' | 'tip', s: GameState, side: Side, how: How, fields: Fields): { pick: string; ms: number; asked?: boolean; hit?: { set: number; arch: number; av: number; kept: number } } => {
        const t = T[n];
        // The tip's winning-set reads inside this answer (its look-ahead included): the patched counters
        const h0 = hits();
        t.clear();
        const agent = copyFields(fields, t.createAgent(side, 'normal'));
        const s2 = structuredClone(s);
        const t0 = performance.now();
        let a: GameAction | null;
        let asked: boolean | undefined;
        if (how === 'window') {
          const w = s2.priority!;
          asked = t.core.wantsStop(s2, side, w);
          a = null;
          if (asked && side === 'corp' && (w.step === 'approach_ice' || w.step === 'approach_server')) a = agent.chooseRez?.(s2, t.po.rezCandidates(s2, w.step)) ?? null;
          else if (asked && side === 'runner' && w.step === 'corp_action') a = agent.chooseOffTurn?.(s2) ?? null;
          a ??= { type: 'PASS', player: side } as GameAction;
        } else a = agent.chooseAction(s2);
        const ms = performance.now() - t0;
        const h1 = hits();
        return { pick: pickKey(a), ms, asked, hit: n === 'tip' ? { set: h1.set - h0.set, arch: h1.arch - h0.arch, av: h1.av - h0.av, kept: h1.kept - h0.kept } : undefined };
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, real?: string) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        const stop = how === 'act' && stopPrompt(core, cards, s);
        if (stop) stopBoards++;
        const order: ('parent' | 'tip')[] = (source.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
        const res: Record<string, { pick: string; ms: number; asked?: boolean; hit?: { set: number; arch: number; av: number; kept: number } }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields);
        const D = (dec[k] ??= { n: 0, parentMs: 0, tipMs: 0, parentMax: 0, tipMax: 0 });
        D.n++;
        D.parentMs += res.parent.ms;
        D.tipMs += res.tip.ms;
        D.parentMax = Math.max(D.parentMax, res.parent.ms);
        D.tipMax = Math.max(D.tipMax, res.tip.ms);
        if (real !== undefined && res.parent.pick !== pickKey(JSON.parse(real))) copyDiff++;
        if (stop) {
          const opt = (x: string) => JSON.parse(x)?.choice?.optionId ?? (JSON.parse(x)?.choice?.cardInstanceIds ? 'cards' : '?');
          stopMs.push({ p: Math.round(res.parent.ms * 10) / 10, t: Math.round(res.tip.ms * 10) / 10, loss: loss(s), parent: opt(res.parent.pick), tip: opt(res.tip.pick) });
        }
        if (res.parent.pick === res.tip.pick) return;
        nDiff++;
        const h = res.tip.hit!;
        const tag = `${k}:${stop ? 'stopper' : h.set ? 'certainSet' : h.arch ? 'leoRez' : h.kept ? 'leoKept' : h.av ? 'scoreNowDrop' : 'other'}`;
        diffBy[tag] = (diffBy[tag] ?? 0) + 1;
        if (!stop) {
          const about = `${tag}:${aboutOf(core, s, res.parent.pick)}`;
          otherBy[about] = (otherBy[about] ?? 0) + 1;
        }
        if (diffs.length < KEEP) {
          const run = s.activeRun;
          diffs.push({ step, T: s.turnNumber, k, stop, run: run ? `${run.server}/${run.phase}` : null, window: s.priority?.step, parent: res.parent.pick.slice(0, 200), tip: res.tip.pick.slice(0, 200) });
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
          // A window: both trees answer it whole (stop or not, then the pick), before the play tree moves on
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
        stopBoards,
        stopMs,
        copyDiff,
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
