/**
 * The Dividends lockstep (brief netrunner-ai/fixes/dividends/brief.md rev 1, bar 1, with step 0 item 2's pool count
 * folded in). Measurement only; nothing in src. A copy of scripts/untangle/f171-lockstep.ts with its tags changed.
 *
 * Three trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   play    BASE's src from git: plays the self-play deals (Normal v Normal), so every board is the parent's own game;
 *   parent  BASE's src again;
 *   tip     this checkout's src.
 * Every decision (chooseAction, either side) and every priority window is asked of both trees, with fresh agents
 * carrying the playing agent's fields, in a seeded order per board. A moved pick is tagged by the board: 'dividends'
 * (a Dividends agenda installed at or past its requirement, a scored one hosting agenda counters, or a Dividends card's
 * prompt), 'installed' (a Dividends agenda installed below its requirement: a playout can advance it past), 'sameTurn'
 * (a 'dividends' board earlier in this turn of the played game), or 'other' (bar: 0); moved picks that are not
 * 'dividends' are named by the prompt's card or the action type (`otherBy`).
 * Pool count (M3): on each Corp main-phase board with a Dividends agenda at or past its requirement and an advance on it
 * legal, each tree's pick (score / advance / other); each Dividends discard-phase answer by tree, card and whether a
 * use does anything (`useful`); from the parent's played game and from the tip's own game of the same deal (TIP_GAME=0
 * to skip it): Dividends scores, agenda counters placed per score, counters used on a target that does nothing (2 placed
 * counters on a card with no use for them), counters left at game end. Time: tip against parent per decision.
 *
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/dividends/lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/dividends/lockstep.ts -- BASE=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/dividends/lockstep-sum.mjs.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { GameAction, GameState } from '../../src/core';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { loadTree, type Tree } from '../runner-rework/facts-trees';
import { dealsOf, readArgs } from '../untangle/trees';

readArgs();
const BASE = process.env.BASE ?? '';
if (!/^[0-9a-f]{40}$/.test(BASE)) throw new Error('BASE=<full sha> is required');
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/dividends-lockstep', String(shard));
const POOLS = (process.env.POOL ?? 'batch,nrdb,human').split(',');
const DEALS = (process.env.DEALS ?? '').split(',').filter(Boolean);
const MAX_STEPS = Number(process.env.MAX_STEPS ?? 6000);
const MAX_MIN = Number(process.env.MAX_MIN ?? 100);
const KEEP = Number(process.env.KEEP ?? 20);
const TIP_GAME = process.env.TIP_GAME !== '0';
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
/** A Dividends card (CardAI.dividends, read from the tip's cards). */
const isDiv = (cards: any, code: string): boolean => (cards[code]?.dividends ?? 0) > 0;
/** 'dividends', 'installed' or null: the board's Dividends situation (see the header). */
function divBoard(core: any, cards: any, s: GameState): 'dividends' | 'installed' | null {
  const p = core.activePrompt(s);
  if (p && 'source' in p && isDiv(cards, p.source.cardCode)) return 'dividends';
  if (s.corp.scoreArea.some((c: any) => isDiv(cards, c.cardCode) && (c.tokens?.agenda ?? 0) > 0)) return 'dividends';
  let below = false;
  for (const v of Object.values(s.corp.servers) as any[])
    for (const c of v.root)
      if (isDiv(cards, c.cardCode)) {
        if ((c.advancementCounters ?? 0) >= core.advancementRequirement(s, c)) return 'dividends';
        below = true;
      }
  return below ? 'installed' : null;
}
/** The installed Dividends agenda at or past its requirement that an ADVANCE in `legal` would advance, if any. */
function divAtReq(core: any, cards: any, s: GameState): string | null {
  for (const v of Object.values(s.corp.servers) as any[])
    for (const c of v.root) if (isDiv(cards, c.cardCode) && (c.advancementCounters ?? 0) >= core.advancementRequirement(s, c)) return c.instanceId;
  return null;
}
/** Whether a Dividends counter's use does anything on this board (the card's own target, read structurally). */
function useful(core: any, s: GameState, code: string): boolean {
  const roots = (Object.values(s.corp.servers) as any[]).flatMap(v => v.root);
  switch (code) {
    case '35049': // Sericulture: an agenda short of its requirement, or a card whose text reads its advancement counters
      return roots.some((c: any) => (core.cardDef(c).type_code === 'agenda' && (c.advancementCounters ?? 0) < core.advancementRequirement(s, c)) || /advancement counter/i.test(core.cardDef(c).stripped_text ?? ''));
    case '35038': // Ingatan: a card in Archives it can install
      return [...s.corp.archives.faceUp, ...s.corp.archives.faceDown].some((c: any) => !['operation', 'agenda'].includes(core.cardDef(c).type_code));
    case '35059': // Embedded Reporting: an operation in R&D
      return s.corp.rd.some((c: any) => core.cardDef(c).type_code === 'operation');
    default:
      return s.corp.rd.length > 0;
  }
}
/** A game's Dividends facts from its log and end board: scores and counters placed, uses on nothing, counters left. */
function gameDivs(cards: any, s: GameState, perUse: { use: number; nothing: number }) {
  const placed: number[] = [];
  for (const l of (s.log ?? []) as any[]) {
    const m = /: dividends, (\d+) agenda counter/.exec(String(l?.message ?? l?.text ?? l));
    if (m) placed.push(Number(m[1]));
  }
  const left = s.corp.scoreArea.filter((c: any) => isDiv(cards, c.cardCode)).reduce((a: number, c: any) => a + (c.tokens?.agenda ?? 0), 0);
  return { scores: placed.length, placed: placed.reduce((a, b) => a + b, 0), placedList: placed, uses: perUse.use, usesOnNothing: perUse.nothing, left };
}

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
      let nDiff = 0;
      let divTurn = -1;
      let divBoards = 0;
      let step = 0;
      let copyDiff = 0;
      let late = false;
      const core = T.parent.core;
      const cards = T.tip.cards;
      // Pool count: main boards with a Dividends agenda at/past its requirement and an advance legal, each tree's pick
      const atReq: Record<string, number> = {};
      // Dividends discard-phase answers: card:useful:parentAnswer>tipAnswer
      const answers: Record<string, number> = {};
      const playUses = { use: 0, nothing: 0 };

      /** One tree's answer on a copy of the board, with a fresh agent carrying `fields`. */
      const ask = (n: 'parent' | 'tip', s: GameState, side: Side, how: How, fields: Fields): { pick: string; ms: number; asked?: boolean } => {
        const t = T[n];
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
        return { pick: pickKey(a), ms, asked };
      };

      const pickClass = (s: GameState, pick: string, id: string): string => {
        const a = JSON.parse(pick);
        if (a?.type === 'SCORE_AGENDA') return a.cardInstanceId === id ? 'score' : 'scoreOther';
        if (a?.type === 'ADVANCE_CARD') return a.cardInstanceId === id ? 'advance' : 'advanceOther';
        return a?.type ?? '?';
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, real?: string) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        const div = divBoard(core, cards, s);
        const turnKey = s.turnNumber * 2 + (s.activePlayer === 'corp' ? 0 : 1);
        if (div === 'dividends') {
          divBoards++;
          divTurn = turnKey;
        }
        const order: ('parent' | 'tip')[] = (source.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
        const res: Record<string, { pick: string; ms: number; asked?: boolean }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields);
        const D = (dec[k] ??= { n: 0, parentMs: 0, tipMs: 0, parentMax: 0, tipMax: 0 });
        D.n++;
        D.parentMs += res.parent.ms;
        D.tipMs += res.tip.ms;
        D.parentMax = Math.max(D.parentMax, res.parent.ms);
        D.tipMax = Math.max(D.tipMax, res.tip.ms);
        if (real !== undefined && res.parent.pick !== pickKey(JSON.parse(real))) copyDiff++;
        const id = k === 'cMain' ? divAtReq(core, cards, s) : null;
        if (id && core.getLegalActions(s, 'corp').some((a: any) => a.type === 'ADVANCE_CARD' && a.cardInstanceId === id)) {
          const key = `${pickClass(s, res.parent.pick, id)}>${pickClass(s, res.tip.pick, id)}`;
          atReq[key] = (atReq[key] ?? 0) + 1;
        }
        const p = how === 'act' ? core.activePrompt(s) : null;
        if (p && 'source' in p && isDiv(cards, p.source.cardCode) && p.kind === 'effect_choice') {
          const opt = (x: string) => JSON.parse(x)?.choice?.optionId ?? '?';
          const key = `${p.source.cardCode}:${useful(core, s, p.source.cardCode) ? 'useful' : 'nothing'}:${opt(res.parent.pick)}>${opt(res.tip.pick)}`;
          answers[key] = (answers[key] ?? 0) + 1;
        }
        if (res.parent.pick === res.tip.pick) return;
        nDiff++;
        const tag = `${k}:${div === 'dividends' ? 'dividends' : divTurn === turnKey ? 'sameTurn' : div === 'installed' ? 'installed' : 'other'}`;
        diffBy[tag] = (diffBy[tag] ?? 0) + 1;
        if (div !== 'dividends') {
          const about = `${tag}:${aboutOf(core, s, res.parent.pick)}`;
          otherBy[about] = (otherBy[about] ?? 0) + 1;
        }
        if (diffs.length < KEEP) {
          const run = s.activeRun;
          diffs.push({ step, T: s.turnNumber, k, div, run: run ? `${run.server}/${run.phase}` : null, window: s.priority?.step, parent: res.parent.pick.slice(0, 200), tip: res.tip.pick.slice(0, 200) });
        }
      };

      /** Counts a played Dividends answer of one game (`uses`): a "use", and whether it does anything. */
      const countUse = (s: GameState, a: any, uses: { use: number; nothing: number }) => {
        const p = core.activePrompt(s);
        if (!p || !('source' in p) || !isDiv(cards, p.source.cardCode) || p.kind !== 'effect_choice' || a?.choice?.optionId !== 'use') return;
        uses.use++;
        if (!useful(core, s, p.source.cardCode)) uses.nothing++;
      };

      /** The tip's own game of the deal (no lockstep): its Dividends facts. */
      const tipGame = (c: any, r: any) => {
        const t = T.tip;
        t.clear();
        const agents: Record<Side, any> = { corp: t.createAgent('corp', 'normal'), runner: t.createAgent('runner', 'normal') };
        const uses = { use: 0, nothing: 0 };
        const f = agents.corp.chooseAction.bind(agents.corp);
        agents.corp.chooseAction = (s: GameState) => {
          const a = f(s);
          countUse(s, a, uses);
          return a;
        };
        const g = new t.GameRunner(t.core.createInitialGameState(t.decks.deckGameSetup(source.seed, c, r)), agents);
        const t0 = Date.now();
        for (let i = 0; i < MAX_STEPS && !g.state.winner && elapsed() <= MAX_MIN; i++) if (!g.step()) break;
        return { ...gameDivs(cards, g.state, uses), winner: g.state.winner ?? null, T: g.state.turnNumber, s: Math.round((Date.now() - t0) / 1000) };
      };

      let turns = 0;
      let winner: string | null = null;
      let playDivs: Record<string, unknown> | null = null;
      let tipDivs: Record<string, unknown> | null = null;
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
            if (side === 'corp') countUse(s, a, playUses);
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
        playDivs = gameDivs(cards, g.state, playUses);
        if (TIP_GAME && !late) tipDivs = tipGame(c, r);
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
        divBoards,
        atReq,
        answers,
        playDivs,
        tipDivs,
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
