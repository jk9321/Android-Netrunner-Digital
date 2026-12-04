/**
 * The R-D checkpoint fix round's bar 1 (brief netrunner-ai/runner-rework/briefs/rd-cp-fix.md rev 1, section D: one lockstep
 * of the build's tip against beta, moved picks classed by section). Measurement only. A copy of
 * scripts/runner-rework/rd2e/lockstep.ts with the tip's counters (TIP_PATCHES, globalThis.__RDCP; no value changes):
 *   'freeRun0'  (A, R-239) the tip's free-action cut took a card-begun run row that spends no net click (runnerAI.ts
 *               scoreMain's freeRunCut on a finite score);
 *   'archSet'   (B) the steal-set owner priced a set of two or more known agendas (runs.ts stealSet);
 *   'rerunCard' (E) a tip line ran the server again after a stopper's end (runs.ts accessFires.rerun, runLine.ts). The
 *               parent reran after a plain run too, so this class holds E's new reruns and any rerun R2/R3 moved;
 * first that applies, then 2e's own fire classes ('stopper', 'failed', 'tao'), 'sameTurn', else 'other'. C is
 * play-identical (a switch guard): no class. Corp: 'corpRun' (a Corp decision where the tip's Runner reply fired one of the
 * above; 'corpRezLine' when it is a rez answer or a Corp answer in a run), 'sameTurn', 'other'. Bar: 'other' 0, either side.
 * Time: rMain and rRun apart (the dec table).
 *
 * Below, 2a's notes as they were:
 *
 * Three trees, each its own module graph (runner-rework/facts-trees.ts loadTree):
 *   play    BASE's src from git: plays the self-play deals (Normal v Normal), so every board is the parent's own game;
 *   parent  BASE's src again;
 *   tip     this checkout's src.
 * Every decision (chooseAction, either side) and every priority window is asked of both trees, with fresh agents carrying
 * the playing agent's fields, in a seeded order per board. The tip tree counts what fired while it answered (runs.ts
 * accessFires, on only here): `trash` (accessTrash or the no-purse trash priced a trash), `tax` (accessSteal met an
 * additional cost to steal: Magistrate Revontulet's, Méliès City Luxury Line's, an unseen pool's), `noSteal` (a walk end
 * that cannot steal priced through serverValue), `answer` (accessAnswer answered an access prompt), `winSteal` (a winning
 * steal through accessSteal: R-D 2b's win folded into the owner, the rebased tip). A moved pick is tagged, first that
 * applies:
 *   Runner: 'noSteal', 'winSteal', 'tax', 'trash' (an access_trash prompt open, or a trash fired), 'rider' (a card with a
 *           runner_trashed_corp_card trigger active: René Arcemont, Aggressive Trendsetting, Epiphany Analytica,
 *           Solidarity Badge, Cacophony; red team M3), 'sameTurn' (a tagged board earlier this turn), else 'other';
 *   Corp (co-read K1): 'corpRezLine' (a rez answer at an approach window, or a Corp answer during a run, with a fire),
 *           'corpReply' (any other Corp decision with a fire: its sampled reply met a moved Runner access), 'sameTurn',
 *           else 'other'.
 * Bar 1: 'other' 0, either side. Fire counts per tag (`fires`, every asked decision) are reported before any batch.
 * POOL=human: the human-game files replayed move by move; every board where a side acts is asked the same way.
 *
 *   ARGS="BASE=<full sha> POOL=batch DEALS=1001 MAX_STEPS=300" npx vite-node scripts/runner-rework/rd2a/lockstep.ts
 *   SHARD=0/256 npx vite-node scripts/runner-rework/rd2a/lockstep.ts -- BASE=<full sha> POOL=batch,nrdb,human
 * Summed by scripts/runner-rework/rd2a/lockstep-sum.mjs.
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
const root = resolve(process.env.TROOT ?? 'node_modules/.cache/rdcp-lockstep', String(shard));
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
/** What a moved 'other' pick is about: the active prompt's card and step, or the action's type. */
const aboutOf = (core: any, s: GameState, pick: string): string => {
  const p = core.activePrompt(s);
  if (p && 'source' in p) return `${p.source.cardCode}:${p.source.step ?? ''}`;
  // an access_trash split by where the card sits (an installed card, or a card accessed in R&D/HQ/Archives) and the parent's
  // answer (the tip's is the other): the 2a trace of deal 1053 (Manegarm trashed from R&D at its installed worth)
  if (p?.kind === 'access_trash') {
    const card = core.findCardAnywhere(s, p.cardInstanceId);
    const at = card && core.locateCorpCard(s, card.instanceId)?.zone;
    const where = !at ? '?' : at === s.corp.hq ? 'hq' : at === s.corp.rd ? 'rd' : at === s.corp.archives.faceUp || at === s.corp.archives.faceDown ? 'archives' : 'installed';
    return `access_trash:${where}:${card ? core.getCardDefinition(card.cardCode).type_code : '?'}:parent-${/"trash":true/.test(pick) ? 'trash' : 'keep'}`;
  }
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

type Counters = { freeRun0: number; archSet: number };
const C = (): Counters => (globalThis as any).__RDCP as Counters;
(globalThis as any).__RDCP = { freeRun0: 0, archSet: 0 } satisfies Counters;
/** Counters in the tip only (each must match once; a mismatch stops the run). */
const TIP_PATCHES: [file: string, at: string, to: string][] = [
  [
    'ai/runnerAI.ts',
    'const freeRunCut = (s: number): number => (!spendsClick && s <= NOTHING ? -Infinity : s);',
    'const freeRunCut = (s: number): number => (!spendsClick && s <= NOTHING ? (Number.isFinite(s) && (globalThis as any).__RDCP && (globalThis as any).__RDCP.freeRun0++, -Infinity) : s);',
  ],
  ['ai/runs.ts', '  const points = (c: CardInstance) => cardDef(c).agenda_points ?? 1;\n  const pay = ', "  if (cards.length >= 2 && (globalThis as any).__RDCP) (globalThis as any).__RDCP.archSet++;\n  const points = (c: CardInstance) => cardDef(c).agenda_points ?? 1;\n  const pay = "],
];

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
    const file = join(dirs.tip, 'src', f);
    const text = readFileSync(file, 'utf8');
    if (text.split(at).length !== 2) throw new Error(`a tip patch does not match once in ${f}: ${at.slice(0, 70)}`);
    writeFileSync(file, text.replace(at, to));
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
      let nDiff = 0;
      const classBoards: Record<string, number> = {};
      const fires: Record<string, number> = {};
      let classTurn = -1;
      let copyDiff = 0;
      let step = 0;
      let late = false;
      const core = T.parent.core;
      const tipFires = T.tip.runs.accessFires as Record<string, number | boolean> | undefined;
      if (!tipFires || !('stopper' in tipFires) || !('rerun' in tipFires) || !('failed' in tipFires) || !('tao' in tipFires)) throw new Error('the tip tree has no accessFires.stopper/rerun/failed/tao (runs.ts): not an R-D 2e tree (a522aee4 or later)');

      /** One tree's answer on a copy of the board, with a fresh agent carrying `fields`. */
      const ask = (n: 'parent' | 'tip', s: GameState, side: Side, how: How, fields: Fields): { pick: string; ms: number; asked?: boolean; fired?: string[] } => {
        const t = T[n];
        t.clear();
        // The tip's fires during this answer only (accessFires: counted while on)
        if (n === 'tip') {
          Object.assign(tipFires, { on: true, trash: 0, tax: 0, noSteal: 0, answer: 0, winSteal: 0, instead: 0, zone: 0, stopper: 0, failed: 0, rerun: 0, tao: 0 });
          Object.assign(C(), { freeRun0: 0, archSet: 0 });
        }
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
        if (n !== 'tip') return { pick: pickKey(a), ms, asked };
        tipFires.on = false;
        const fired: string[] = (['stopper', 'rerun', 'failed', 'tao', 'zone', 'instead', 'noSteal', 'winSteal', 'tax', 'trash', 'answer'] as const).filter(f => (tipFires[f] as number) > 0);
        if (C().freeRun0 > 0) fired.unshift('freeRun0');
        if (C().archSet > 0) fired.unshift('archSet');
        return { pick: pickKey(a), ms, asked, fired };
      };

      const decision = (s: GameState, side: Side, how: How, fields: Fields, real?: string) => {
        if (late || elapsed() > MAX_MIN) {
          late = true;
          return;
        }
        const k = kindOf(core, s, side, how);
        const turnKey = s.turnNumber * 2 + (s.activePlayer === 'corp' ? 0 : 1);
        const order: ('parent' | 'tip')[] = (source.seed * 31 + step * 131) % 2 ? ['parent', 'tip'] : ['tip', 'parent'];
        const res: Record<string, { pick: string; ms: number; asked?: boolean; fired?: string[] }> = {};
        for (const n of order) res[n] = ask(n, s, side, how, fields);
        const fired = res.tip.fired ?? [];
        for (const f of fired) fires[`${side}:${f}`] = (fires[`${side}:${f}`] ?? 0) + 1;
        // The board's class: the tip's fires, the open prompt, the riders (Runner); a fire, by the decision's kind (Corp)
        const inRun = !!s.activeRun || (how === 'window' && (s.priority?.step === 'approach_ice' || s.priority?.step === 'approach_server'));
        const cls =
          side === 'runner'
            ? fired.includes('freeRun0') ? 'freeRun0' : fired.includes('archSet') ? 'archSet' : fired.includes('rerun') ? 'rerunCard' : fired.includes('stopper') ? 'stopper' : fired.includes('failed') ? 'failed' : fired.includes('tao') ? 'tao' : ''
            : fired.some(f => ['freeRun0', 'archSet', 'rerun', 'stopper', 'failed', 'tao'].includes(f)) ? (inRun ? 'corpRezLine' : 'corpRun') : '';
        if (cls) {
          classBoards[cls] = (classBoards[cls] ?? 0) + 1;
          classTurn = turnKey;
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
        const tag = `${k}:${cls || (classTurn === turnKey ? 'sameTurn' : 'other')}`;
        diffBy[tag] = (diffBy[tag] ?? 0) + 1;
        const about = `${tag}:${aboutOf(core, s, res.parent.pick)}`;
        otherBy[about] = (otherBy[about] ?? 0) + 1;
        if (diffs.length < KEEP) {
          const run = s.activeRun;
          diffs.push({ step, T: s.turnNumber, k, cls, fired, run: run ? `${run.server}/${run.phase}` : null, window: s.priority?.step, parent: res.parent.pick.slice(0, 200), tip: res.tip.pick.slice(0, 200) });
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
        classBoards,
        fires,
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
