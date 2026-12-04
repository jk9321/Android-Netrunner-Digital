/**
 * R-D 2b's lockstep (brief netrunner-ai/runner-rework/briefs/rd-2b-winning-steal.md rev 0 + section 8, bar). Measurement
 * only; nothing in src. Adapted from scripts/runner-rework/r204/lockstep.ts (the same trees, copy check and human replay).
 *
 * Three trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   play    BASE's src from git: plays the self-play deals (Normal v Normal), so every board is the parent's own game;
 *   parent  BASE's src again;
 *   tip     this checkout's src, with TIP_PATCHES: counters only (globalThis.__RD2B), no value changes.
 * Every decision (chooseAction, either side) and every priority window is asked of both trees. A moved pick is classed by
 * what the TIP priced during that decision (not the root score: the Corp's reply samples reach 7 from 3 or 4):
 *   'win'    stealWinWorth was priced (items 1-4: a steal, an unseen mixture or an Archives set that wins);
 *   'spend'  no stealWinWorth, but a walk's breach had a win chance above 0 (item 6: its spends weighted by 1 - win;
 *            red team M5);
 *   'turn'   item 7 (R-216) moved an ice's standing break price (iceWorth with this turn's runs and turn flags dropped
 *            read a different iceCost), and no win was priced;
 *   'both'   'turn' with 'win' or 'spend'; 'other' none (bar: 0).
 * Moved picks are also counted by class and game phase (M5: early T1-6, mid T7-14, late T15+).
 * The fact bar (Corp co-read W2): at a Runner decision where the tip priced a SURE win (a breach end with win chance 1:
 * EndParts.sure: the planner's playout ends the game there), the pick takes it (rMain: a run on that server, or a card or ability that may start it; rRun: not a jack-out).
 * Counted for the tip and the parent by the Corp's score band (0-2, 3-4, 5-6); a tip miss is read by hand (a stop if the
 * pick turns the win down); the parent's count is today's for comparison.
 * POOL=human: the human-game files replayed move by move.
 *
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/runner-rework/rd/rd-2b-lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/runner-rework/rd/rd-2b-lockstep.ts -- BASE=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/runner-rework/rd/rd-2b-lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../../src/core';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { loadTree, type Tree } from '../facts-trees';
import { dealsOf, readArgs } from '../../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/rd-2b-lockstep', String(shard));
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
type Counters = { win: number; spend: number; sure: number; sureServer: string | null; turn: number };
const G = (): Counters => (globalThis as any).__RD2B as Counters;
const resetCounters = () => ((globalThis as any).__RD2B = { win: 0, spend: 0, sure: 0, sureServer: null, turn: 0 } satisfies Counters);
resetCounters();
/** Counters in the tip only (each must match once; a mismatch stops the run). */
const TIP_PATCHES: [file: string, at: string, to: string][] = [
  ['ai/valueModel.ts', "  return logValue('gameEnd', 'stealWinWorth',", "  if ((globalThis as any).__RD2B) (globalThis as any).__RD2B.win++;\n  return logValue('gameEnd', 'stealWinWorth',"],
  [
    'ai/runner/walkWorth.ts',
    '  return { breach, money, clicks, damage, tags, counters, lostCards, labels, outside: outsideCost, corpMoney, win, sure };',
    "  if ((globalThis as any).__RD2B && win > 0) (globalThis as any).__RD2B.spend++;\n  if ((globalThis as any).__RD2B && sure) {\n    (globalThis as any).__RD2B.sure++;\n    (globalThis as any).__RD2B.sureServer = options.breachAs ?? q.server;\n  }\n  return { breach, money, clicks, damage, tags, counters, lostCards, labels, outside: outsideCost, corpMoney, win, sure };",
  ],
  [
    'ai/iceValues.ts',
    '  state = laterTurns(state);',
    "  {\n    const was = state;\n    state = laterTurns(state);\n    const R = (globalThis as any).__RD2B;\n    if (R && was !== state && iceCost(was, { ...ice, isRezzed: true }) !== iceCost(state, { ...ice, isRezzed: true })) R.turn++;\n  }",
  ],
];
const band = (s: GameState): string => (s.corp.score <= 2 ? 'c0-2' : s.corp.score <= 4 ? 'c3-4' : 'c5-6');
/** Does `pick` take the sure win on `server`: a run there (main phase; a card or ability that may start one), or not a jack-out (in the run). */
const takes = (s: GameState, pick: string, server: string | null): boolean => {
  let a: any;
  try {
    a = JSON.parse(pick);
  } catch {
    return false;
  }
  if (s.activeRun) return a?.type !== 'JACK_OUT';
  return a?.type === 'INITIATE_RUN' ? a.targetServerId === server : a?.type === 'PLAY_OPERATION_OR_EVENT' || a?.type === 'USE_ABILITY';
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
  for (const [f, at, to] of TIP_PATCHES) {
    const path = join(dirs.tip, 'src', f);
    const text = readFileSync(path, 'utf8');
    if (text.split(at).length !== 2) throw new Error(`a tip patch does not match once in ${f}: ${at.slice(0, 70)}`);
    writeFileSync(path, text.replace(at, to));
  }
  return dirs;
}

async function main() {
  const dirs = trees();
  const T: Record<string, Tree & { po: any }> = {};
  for (const n of ['play', 'parent', 'tip'] as const) {
    const t = await loadTree(n, dirs[n]);
    // The same module (loadTree imported it by this path): rezCandidates for the window's candidates
    T[n] = { ...t, po: await import(/* @vite-ignore */ join(dirs[n], 'src/ai/playout.ts')) };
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
      const phaseBy: Record<string, number> = {};
      let nDiff = 0;
      const classBoards: Record<string, number> = {};
      const sure: Record<string, { n: number; tip: number; parent: number }> = {};
      const sureMisses: Record<string, unknown>[] = [];
      let copyDiff = 0;
      let step = 0;
      let late = false;
      const core = T.parent.core;

      /** One tree's answer on a copy of the board, with a fresh agent carrying `fields`. */
      const ask = (n: 'parent' | 'tip', s: GameState, side: Side, how: How, fields: Fields): { pick: string; ms: number; asked?: boolean; c?: Counters } => {
        const t = T[n];
        t.clear();
        resetCounters();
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
        return { pick: pickKey(a), ms, asked, ...(n === 'tip' ? { c: { ...G() } } : {}) };
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, real?: string) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        const order: ('parent' | 'tip')[] = (source.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
        const res: Record<string, { pick: string; ms: number; asked?: boolean; c?: Counters }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields);
        const c = res.tip.c!;
        const winish = c.win > 0 ? 'win' : c.spend > 0 ? 'spend' : '';
        const cls = winish && c.turn > 0 ? 'both' : winish || (c.turn > 0 ? 'turn' : '');
        if (cls) classBoards[cls] = (classBoards[cls] ?? 0) + 1;
        if (side === 'runner' && how === 'act' && c.sure > 0) {
          const key = `${k}:${band(s)}`;
          const S = (sure[key] ??= { n: 0, tip: 0, parent: 0 });
          S.n++;
          const tipTakes = takes(s, res.tip.pick, c.sureServer);
          if (tipTakes) S.tip++;
          if (takes(s, res.parent.pick, c.sureServer)) S.parent++;
          if (!tipTakes && sureMisses.length < KEEP) sureMisses.push({ step, T: s.turnNumber, k, band: band(s), score: `${s.runner.score}-${s.corp.score}`, server: c.sureServer, tip: res.tip.pick.slice(0, 200), parent: res.parent.pick.slice(0, 200) });
        }
        const D = (dec[k] ??= { n: 0, parentMs: 0, tipMs: 0, parentMax: 0, tipMax: 0 });
        D.n++;
        D.parentMs += res.parent.ms;
        D.tipMs += res.tip.ms;
        D.parentMax = Math.max(D.parentMax, res.parent.ms);
        D.tipMax = Math.max(D.tipMax, res.tip.ms);
        if (real !== undefined && res.parent.pick !== pickKey(JSON.parse(real))) copyDiff++;
        if (res.parent.pick === res.tip.pick) return;
        nDiff++;
        const tag = `${k}:${cls || 'other'}`;
        diffBy[tag] = (diffBy[tag] ?? 0) + 1;
        const about = `${tag}:${aboutOf(core, s, res.parent.pick)}`;
        otherBy[about] = (otherBy[about] ?? 0) + 1;
        const phase = `${cls || 'other'}:${s.turnNumber <= 6 ? 'early' : s.turnNumber <= 14 ? 'mid' : 'late'}`;
        phaseBy[phase] = (phaseBy[phase] ?? 0) + 1;
        if (diffs.length < KEEP) {
          const run = s.activeRun;
          diffs.push({ step, T: s.turnNumber, score: `${s.runner.score}-${s.corp.score}`, wins: c.win, k, cls, run: run ? `${run.server}/${run.phase}` : null, window: s.priority?.step, parent: res.parent.pick.slice(0, 200), tip: res.tip.pick.slice(0, 200) });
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
        phaseBy,
        classBoards,
        sure,
        sureMisses,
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
