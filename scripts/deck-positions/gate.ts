/**
 * The test-position gate (tracker F323; spec netrunner-ai/deck-pass/position-gate.md): one tool for both sides.
 *
 * A position is a board from a recorded game with a clearly right play. Accepted positions live in
 * tests/fixtures/positions/<deck id>.json, each with the moves that rebuild its board, a short print of that board, and
 * today's result (`pass` or `known-fail`, over 5 looks) beside what look 0 alone gives today (`oneLook`).
 * tests/deckPositions.test.ts (slow tests) asks today's AI once per position (look 0) and goes red when that differs
 * from `oneLook`.
 *
 * Commands (bun with the repo's defines: bun --define __ALL_DECKS__=true --define __BETA_TOOLS__=true
 * --define __APP_VERSION__='"x"' scripts/deck-positions/gate.ts ...):
 *   run --side corp|runner [--set open|check|all] [--base results.json] [--opt key:value;..] [--planoff side:piece,..] [--jobs N] [--out results.json] [--no-readout] [--show]
 *       every position of that side, in up to 5 looks; prints fixed, broken, stale, unsteady by kind, the warning and
 *       stop lines (a stop: STOP_BROKEN or more broken and STOP_SHARE of a kind's passing boards), and the time. --base:
 *       compare with another run's results file (--out) of the same position set instead of the stored results. --opt:
 *       SIMPLE settings for this run (the known-duds check: --opt assetWide:true).
 *   import <draft positions.json> <records> --deck <deck id>
 *       draft positions ({id, kind, seed | game, at, right, wrong?, why, backing}) plus the recorded games become fixture
 *       entries, after the entry check: 5 looks, stored `pass` at 4+ right, `known-fail` at 1 or fewer, `unsteady` at 2
 *       or 3 (not passing, can't break, can turn). A draft's `by: "turn"` makes it right when a matching action is played
 *       before the side's turn ends. <records>: a folder or file of record.ts lines
 *       ({config: {seed, corp, runner}, moves}) or R-D's gzipped records ({corp, runner, seed, moves}). Only positions a
 *       coordinator has accepted are imported.
 *   seeds <report.json> corp|runner <move index>...
 *       step 0: a new look (another board id) changes only the samples (the view's hidden zones and the replies).
 *
 * A look: the same board, warm-up boards included, with another `id`. threatModel.ts turnSeed hashes the id and the
 * turn, turnPlanner.ts decisionSeedFor adds the clicks, so the decision's deal and its reply samples change; state.rng
 * and the real cards don't (step 0). Look 0 is the board as recorded.
 */
import { cpus, tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent, GameRunner } from '../../src/ai';
import { SIMPLE } from '../../src/ai/simpleCorp';
import { applyPlanOff } from '../../src/ai/synergy';
import { corpDecisionView, runnerDecisionView } from '../../src/ai/turnPlanner';
import { aiCacheClears } from '../cache-clears';

// ---- settings ----

/** Looks per position; a pass is right in PASS_LOOKS of them, broken is right in at most BROKEN_LOOKS. */
export const LOOKS = 5;
export const PASS_LOOKS = 4;
export const BROKEN_LOOKS = 1;
/** Stop: one kind loses this share or more of its passing boards across the side (a starting guess; the known-duds run moves it). */
export const STOP_SHARE = 0.2;
/** ... and at least this many broken boards. */
export const STOP_BROKEN = 3;
/** Kinds whose failing first pick is asked again by turn at import. */
export const BY_TURN_KINDS = ['centrals', 'agenda-safety'];
/** More than this share of the passing boards unsteady: trace one. */
export const UNSTEADY_SHARE = 0.05;
/** Fundamentals kinds (each deck carries two of each); `pattern` is the deck's own play. */
export const FUNDAMENTALS: Record<'corp' | 'runner', string[]> = {
  corp: ['centrals', 'economy', 'agenda-safety', 'scoring'],
  runner: ['rig', 'economy', 'pressure', 'defence'],
};
/** Accepted positions; POSITIONS_DIR points the tool at another folder (a proof set, a deck thread's trial). */
export const FIXTURES = process.env.POSITIONS_DIR ? new URL(`file://${process.env.POSITIONS_DIR.replace(/\/?$/, '/')}`) : new URL('../../tests/fixtures/positions/', import.meta.url);

// ---- positions ----

export type Side = 'corp' | 'runner';
/** Action fields that must be equal; `title` stands for the action's card. */
export type Match = Record<string, unknown>;
export interface Readout { centralIce: number; hqAgendas: number; corpCredits: number; corpScore: number; runnerScore: number; /** The turn the play-on stopped in. */ turn: number }
export interface Position {
  id: string;
  deck: string;
  kind: string;
  side: Side;
  /** The deal (Standard pool deck ids), or a bug-report game file under the repo (`game`). */
  seed: number;
  corp?: string;
  runner?: string;
  game?: string;
  /** The board is the one before move `at`; `moves` are moves 0 .. at-1, `recorded` is move `at` as played. */
  at: number;
  moves: GameAction[];
  recorded: GameAction;
  right: Match[];
  wrong?: Match[];
  why: string;
  backing: string;
  /** The board's print (boardPrint): a rebuild that prints otherwise is stale. */
  board: string;
  /**
   * Over the 5 looks at entry: `pass` at PASS_LOOKS or more right, `known-fail` at BROKEN_LOOKS or fewer, `unsteady` between:
   * an unsteady board isn't passing, can't break and can turn (fixed).
   */
  result: 'pass' | 'known-fail' | 'unsteady';
  /** 'turn': right when a matching action is played any time before the side's turn ends (today's AI plays on); default the first pick. */
  by?: 'turn';
  /** Right looks of the 5 at entry, to show boards near the line. */
  rights: number;
  /** What look 0 alone gives today: the ratchet test's one-look check, which a 4-of-5 board can differ from. */
  oneLook: 'pass' | 'known-fail';
  reason?: string;
  /** Pattern boards: the board after the rest of that turn and the next Corp turn, played on by today's AI (look 0). */
  readout?: Readout;
}

/** The fixed split (by deal seed, so two boards of one game are never on both sides): about a quarter is the reviewer's check set. */
export const inCheckSet = (p: Pick<Position, 'seed'>): boolean => {
  let h = 2166136261 ^ p.seed;
  h = Math.imul(h ^ (h >>> 13), 16777619);
  return ((h >>> 0) & 3) === 0;
};

export function loadPositions(side?: Side): Position[] {
  const dir = FIXTURES.pathname;
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter(f => f.endsWith('.json'))
    .flatMap(f => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Position[])
    .filter(p => !side || p.side === side);
}

const deck = (id: string) => {
  const d = STANDARD_POOL_DECKS.find(x => x.id === id || x.name === id);
  if (!d) throw new Error('no Standard deck ' + id);
  return d;
};
const ROOT = new URL('../../', import.meta.url).pathname;

/** The first board of a position's game. */
function firstBoard(p: Pick<Position, 'seed' | 'corp' | 'runner' | 'game'>): GameState {
  if (p.game) {
    const r = JSON.parse(readFileSync(join(ROOT, p.game), 'utf8'));
    return { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops ?? { corp: 'ai', runner: 'ai' } };
  }
  return { ...createInitialGameState(deckGameSetup(p.seed, deck(p.corp!) as never, deck(p.runner!) as never)), stops: { corp: 'ai', runner: 'ai' } };
}

/** Every board up to the position's: boards[i] is the one before move i. */
export function boardsOf(p: Pick<Position, 'seed' | 'corp' | 'runner' | 'game' | 'moves'>): GameState[] {
  let s = firstBoard(p);
  return [s, ...p.moves.map(m => (s = executeAction(s, m)))];
}

const titles = (cs: Parameters<typeof cardDef>[0][]) => cs.map(c => cardDef(c).title).join(', ');
/** A short print of the board: turn, who acts, clicks, credits, scores, tags, both hands, the servers. */
export function boardPrint(s: GameState): string {
  const servers = Object.values(s.corp.servers)
    .map(v => `${v.id}:[${v.ice.map(c => (c.isRezzed ? '' : 'u:') + cardDef(c).title).join('/')}]{${v.root.map(c => (c.isRezzed ? '' : 'u:') + cardDef(c).title + (c.advancementCounters ? '+' + c.advancementCounters : '')).join('/')}}`)
    .join(' ');
  const rig = [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
  return `T${s.turnNumber} ${s.activePlayer} clicks C${s.corp.clicks}/R${s.runner.clicks} credits C${s.corp.credits}/R${s.runner.credits} score C${s.corp.score}/R${s.runner.score} tags ${s.runner.tags} | HQ: ${titles(s.corp.hq)} | grip: ${titles(s.runner.grip)} | rig: ${titles(rig)} | ${servers}`;
}

const titleOf = (s: GameState, a: GameAction) => {
  const id = 'cardInstanceId' in a ? a.cardInstanceId : undefined;
  const c = typeof id === 'string' ? findCardAnywhere(s, id) : undefined;
  return c ? cardDef(c).title : undefined;
};
export const actionText = (s: GameState, a: GameAction): string => JSON.stringify({ title: titleOf(s, a), ...a });
/** A discard is the same whatever order its cards are named in; every other choice compares as written. */
const unordered = (v: unknown): unknown => {
  const c = v as { kind?: string; cardInstanceIds?: string[] } | undefined;
  return c?.kind === 'discard' && c.cardInstanceIds ? { ...c, cardInstanceIds: [...c.cardInstanceIds].sort() } : v;
};
export const fits = (s: GameState, a: GameAction, m: Match): boolean =>
  Object.entries(m).every(([k, v]) => JSON.stringify(unordered(k === 'title' ? titleOf(s, a) : (a as unknown as Match)[k])) === JSON.stringify(unordered(v)));

// ---- asking ----

/** The board as look `k` sees it: look 0 is the board itself; another look gives it another id. */
const withLook = (s: GameState, k: number): GameState => (k === 0 ? s : { ...s, id: `${s.id}#look${k}` });

/**
 * Today's pick at the position's board in look `k`: fresh agents and cleared AI caches, then the side's earlier
 * decisions of that turn asked first (a side plans its turn as a line; their answers are not played, the recorded moves
 * are), every board in the same look.
 */
export function ask(p: Position, k: number, boards = boardsOf(p)): GameAction {
  for (const clear of Object.values(aiCacheClears)) clear();
  const agents = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
  const one = (b: GameState) => {
    const g = new GameRunner(withLook(b, k), agents);
    g.step();
    return g.last!;
  };
  const s = boards[p.at];
  boards.slice(0, p.at).forEach((b, i) => {
    if (b.turnNumber === s.turnNumber && b.activePlayer === s.activePlayer && p.moves[i].player === p.side) one(b);
  });
  return one(s);
}

/**
 * One look: its pick (the first, or with `by: 'turn'` the first matching action of the side's turn) and whether it is right.
 * With `by: 'turn'` today's AI plays the side's turn on, in that look, until the turn ends or the game does.
 */
export function lookRight(p: Position, k: number, boards = boardsOf(p)): { pick: string; right: boolean } {
  const s = boards[p.at];
  const first = ask(p, k, boards);
  if (p.right.some(m => fits(s, first, m))) return { pick: actionText(s, first), right: true };
  if (p.by !== 'turn') return { pick: actionText(s, first), right: false };
  const g = new GameRunner(withLook(s, k), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let n = 0; n < 400 && !g.state.winner && g.state.turnNumber === s.turnNumber && g.state.activePlayer === s.activePlayer; n++) {
    const before = g.state;
    if (!g.step()) break;
    const a = g.last!;
    if (a.player === p.side && p.right.some(m => fits(before, a, m))) return { pick: actionText(before, a), right: true };
  }
  return { pick: actionText(s, first), right: false };
}

export type Verdict = 'right' | 'wrong' | 'unsteady' | 'stale';
export interface Judged { id: string; deck: string; kind: string; side: Side; stored: Position['result']; verdict: Verdict; rights: number; looks: number; picks: string[]; readout?: Readout }

/** Up to LOOKS looks, stopping once PASS_LOOKS are right or LOOKS - BROKEN_LOOKS are wrong. */
export function judge(p: Position, readout = true): Judged {
  const base = { id: p.id, deck: p.deck, kind: p.kind, side: p.side, stored: p.result };
  // A move list the engine no longer takes, or a rebuild that prints another board, is stale
  let boards: GameState[];
  try {
    boards = boardsOf(p);
  } catch {
    return { ...base, verdict: 'stale', rights: 0, looks: 0, picks: [] };
  }
  const s = boards[p.at];
  if (boardPrint(s) !== p.board) return { ...base, verdict: 'stale', rights: 0, looks: 0, picks: [] };
  let rights = 0;
  const picks: string[] = [];
  for (let k = 0; k < LOOKS; k++) {
    const look = lookRight(p, k, boards);
    picks.push(look.pick);
    if (look.right) rights++;
    const wrongs = picks.length - rights;
    if (rights >= PASS_LOOKS || wrongs >= LOOKS - BROKEN_LOOKS) break;
  }
  const verdict: Verdict = rights >= PASS_LOOKS ? 'right' : rights <= BROKEN_LOOKS ? 'wrong' : 'unsteady';
  return { ...base, verdict, rights, looks: picks.length, picks, readout: readout && p.kind === 'pattern' ? playOn(p, boards) : undefined };
}

/** A pattern board played on by today's AI (look 0) through the rest of that turn and the next Corp turn. */
export function playOn(p: Position, boards = boardsOf(p)): Readout {
  for (const clear of Object.values(aiCacheClears)) clear();
  const g = new GameRunner(boards[p.at], { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const start = boards[p.at].turnNumber;
  // The next Corp turn: the first one after the board's turn (a Corp board plays its own turn and the Runner's first); it
  // ends when the Runner acts on that turn
  let corpTurn = -1;
  for (let n = 0; n < 4000 && !g.state.winner; n++) {
    const s = g.state;
    if (s.activePlayer === 'corp' && s.turnNumber > start && corpTurn < 0) corpTurn = s.turnNumber;
    if (corpTurn > start && s.activePlayer === 'runner' && s.turnNumber >= corpTurn) break;
    if (!g.step()) break;
  }
  const s = g.state;
  return {
    centralIce: s.corp.servers.hq.ice.length + s.corp.servers.rd.ice.length,
    hqAgendas: s.corp.hq.filter(c => cardDef(c).type_code === 'agenda').length,
    corpCredits: s.corp.credits,
    corpScore: s.corp.score,
    runnerScore: s.runner.score,
    turn: s.turnNumber,
  };
}

// ---- the report ----

export type Change = 'fixed' | 'broken' | 'stale' | 'unsteady' | 'same';
/** A result against the stored one (or a base run's). */
export function change(j: Judged, before: Position['result'] | 'stale'): Change {
  if (j.verdict === 'stale') return 'stale';
  // A board that entered unsteady (or was stale in the base run) can turn, never break
  if (before === 'unsteady' || before === 'stale') return j.verdict === 'right' ? 'fixed' : 'same';
  if (j.verdict === 'unsteady') return 'unsteady';
  const now = j.verdict === 'right' ? 'pass' : 'known-fail';
  if (now === before) return 'same';
  return now === 'pass' ? 'fixed' : 'broken';
}

export interface KindLine { kind: string; passing: number; failing: number; fixed: number; broken: number; stale: number; unsteady: number }
export interface Report { lines: KindLine[]; warnings: string[]; stops: string[]; notes: string[] }

/** By kind across the side: the warning (any fundamentals board broken) and the stop (a kind loses STOP_SHARE of its passing boards). */
export function report(side: Side, judged: Judged[], before: (j: Judged) => Position['result'] | 'stale'): Report {
  const kinds = [...new Set(judged.map(j => j.kind))].sort();
  const lines = kinds.map(kind => {
    const of = judged.filter(j => j.kind === kind);
    const ch = of.map(j => change(j, before(j)));
    const count = (c: Change) => ch.filter(x => x === c).length;
    return { kind, passing: of.filter(j => before(j) === 'pass').length, failing: of.filter(j => before(j) !== 'pass').length, fixed: count('fixed'), broken: count('broken'), stale: count('stale'), unsteady: count('unsteady') };
  });
  const warnings: string[] = [];
  const stops: string[] = [];
  const notes: string[] = [];
  for (const l of lines) {
    if (l.broken && FUNDAMENTALS[side].includes(l.kind)) warnings.push(`${l.kind}: ${l.broken} of ${l.passing} passing boards broken (${judged.filter(j => j.kind === l.kind && change(j, before(j)) === 'broken').map(j => j.id).join(', ')})`);
    if (l.passing && l.broken >= STOP_BROKEN && l.broken / l.passing >= STOP_SHARE) stops.push(`${l.kind}: ${l.broken} of ${l.passing} passing boards broken (stop at ${Math.round(STOP_SHARE * 100)}%)`);
  }
  const passing = judged.filter(j => before(j) === 'pass');
  const unsteady = passing.filter(j => j.verdict === 'unsteady');
  if (passing.length && unsteady.length / passing.length > UNSTEADY_SHARE) notes.push(`${unsteady.length} of ${passing.length} passing boards unsteady (over ${Math.round(UNSTEADY_SHARE * 100)}%): trace one (${unsteady.map(j => j.id).join(', ')})`);
  const stale = judged.filter(j => j.verdict === 'stale');
  if (stale.length) notes.push(`${stale.length} stale (the moves rebuild another board; re-record): ${stale.map(j => j.id).join(', ')}`);
  return { lines, warnings, stops, notes };
}

// ---- records (import) ----

type Rec = { seed: number; corp: string; runner: string; moves: GameAction[] };
/** Recorded games by seed: record.ts lines ({config: {seed, corp, runner}, moves}) or R-D's gzipped records ({seed, corp, runner, moves}). */
function readRecords(path: string, seeds: Set<number>): Map<number, Rec> {
  const files = statSync(path).isDirectory() ? readdirSync(path).map(f => join(path, f)) : [path];
  const out = new Map<number, Rec>();
  for (const f of files) {
    if (f.endsWith('.json.gz')) {
      const r = JSON.parse(gunzipSync(readFileSync(f)).toString());
      if (seeds.has(r.seed)) out.set(r.seed, { seed: r.seed, corp: r.corp, runner: r.runner, moves: r.moves });
    } else if (f.endsWith('.jsonl') || f.endsWith('.txt')) {
      for (const line of readFileSync(f, 'utf8').split('\n')) {
        const seed = Number(line.match(/^\{"config":\{"seed":(\d+)/)?.[1]);
        if (!seeds.has(seed)) continue;
        const r = JSON.parse(line);
        out.set(seed, { seed, corp: deck(r.config.corp).id, runner: deck(r.config.runner).id, moves: r.moves });
      }
    }
  }
  return out;
}

type Draft = { id: string; kind: string; seed?: number; game?: string; at: number; right: Match[]; wrong?: Match[]; why: string; backing: string; by?: 'turn' };

/** Draft positions plus their records as fixture entries: `pass` at 4+ right looks of 5, `known-fail` at 1 or fewer, `unsteady` between. */
export function importPositions(drafts: Draft[], records: Map<number, Rec>, deckId: string): { accepted: Position[]; refused: string[]; byTurn: string[] } {
  const accepted: Position[] = [];
  const refused: string[] = [];
  const byTurn: string[] = [];
  for (const d of drafts) {
    let game: { seed: number; corp?: string; runner?: string; game?: string; moves: GameAction[] };
    if (d.game) game = { seed: JSON.parse(readFileSync(join(ROOT, d.game), 'utf8')).config.seed, game: d.game, moves: JSON.parse(readFileSync(join(ROOT, d.game), 'utf8')).moves };
    else {
      const r = records.get(d.seed!);
      if (!r) { refused.push(`${d.id}: seed ${d.seed} not in the records`); continue; }
      game = { ...r };
    }
    const recorded = game.moves[d.at];
    if (!recorded) { refused.push(`${d.id}: no move ${d.at}`); continue; }
    const side = recorded.player as Side;
    const p: Position = {
      id: d.id, deck: deckId, kind: d.kind, side, seed: game.seed, corp: game.corp, runner: game.runner, game: game.game,
      at: d.at, moves: game.moves.slice(0, d.at), recorded, right: d.right, wrong: d.wrong, why: d.why, backing: d.backing,
      board: '', result: 'known-fail', rights: 0, oneLook: 'known-fail',
    };
    const boards = boardsOf(p);
    const s = boards[d.at];
    p.board = boardPrint(s);
    const legal = getLegalActions(s, side);
    if (!d.right.some(m => legal.some(a => fits(s, a, m)))) { refused.push(`${d.id}: no legal action fits "right"`); continue; }
    if (d.by) p.by = d.by;
    const looks = Array.from({ length: LOOKS }, (_, k) => lookRight(p, k, boards));
    p.rights = looks.filter(l => l.right).length;
    p.result = p.rights >= PASS_LOOKS ? 'pass' : p.rights <= BROKEN_LOOKS ? 'known-fail' : 'unsteady';
    p.oneLook = looks[0].right ? 'pass' : 'known-fail';
    // A centrals or agenda-safety board that fails on its first pick is asked again by turn (the ice often goes in after
    // another install the same turn); stored by turn when that changes its result
    if (!p.by && p.result !== 'pass' && BY_TURN_KINDS.includes(p.kind)) {
      const t: Position = { ...p, by: 'turn' };
      const again = Array.from({ length: LOOKS }, (_, k) => lookRight(t, k, boards));
      const rights = again.filter(l => l.right).length;
      const result = rights >= PASS_LOOKS ? 'pass' : rights <= BROKEN_LOOKS ? 'known-fail' : 'unsteady';
      if (result !== p.result) {
        byTurn.push(`${p.id}: ${p.result} -> ${result} by turn`);
        Object.assign(p, { by: 'turn', rights, result, oneLook: again[0].right ? 'pass' : 'known-fail' });
      }
    }
    if (d.kind === 'pattern') p.readout = playOn(p, boards);
    accepted.push(p);
  }
  return { accepted, refused, byTurn };
}

// ---- step 0 (seeds) ----

/** Paths where two JSON values differ. */
function diff(a: unknown, b: unknown, path = '', out: string[] = []): string[] {
  if (out.length > 400) return out;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    if (JSON.stringify(a) !== JSON.stringify(b)) out.push(path || '.');
    return out;
  }
  for (const k of new Set([...Object.keys(a as object), ...Object.keys(b as object)])) diff((a as Match)[k], (b as Match)[k], `${path}.${k}`, out);
  return out;
}
const zone = (p: string) => (/^\.corp\.servers\./.test(p) ? p.replace(/\.(ice|root)\.\d+\./, '.$1.N.') : p.replace(/\.\d+(\..*)?$/, ''));
/** The zones a side can't see (and the id and rng): what a new look may change in that side's view. */
const HIDDEN: Record<Side, RegExp> = {
  corp: /^\.(id|rng|runner\.grip|runner\.stack|corp\.rd)(\.|$)/,
  runner: /^\.(id|rng|corp\.hq|corp\.rd|runner\.stack|corp\.servers\.[^.]+\.(ice|root)\.N\.cardCode|corp\.archives\.faceDown)(\.|$)/,
};
/** Step 0 on one board: the real board apart from its id, and the side's view's zones that move between 3 looks. */
export function seedCheck(s: GameState, side: Side): { real: string[]; moved: string[]; outside: string[] } {
  const looks = [0, 1, 2].map(k => structuredClone(withLook(s, k)));
  const real = diff(looks[0], { ...looks[1], id: looks[0].id });
  const views = looks.map(b => (side === 'corp' ? corpDecisionView(b) : runnerDecisionView(b)));
  const moved = new Set<string>();
  for (const v of views.slice(1)) for (const p of diff(views[0], v)) moved.add(zone(p));
  return { real, moved: [...moved], outside: [...moved].filter(z => !HIDDEN[side].test(z)) };
}

// ---- the command line ----

const DEFINES = ['--define', '__ALL_DECKS__=true', '--define', '__BETA_TOOLS__=true', '--define', '__APP_VERSION__="x"'];
const flag = (args: string[], name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const applyOpt = (opt?: string) => {
  for (const kv of (opt ?? '').split(';').filter(Boolean)) {
    const [k, v] = kv.split(':');
    (SIMPLE as Record<string, unknown>)[k] = v === 'true' ? true : v === 'false' ? false : Number.isNaN(Number(v)) ? v : Number(v);
  }
};

async function runCommand(args: string[]): Promise<void> {
  const side = flag(args, 'side') as Side;
  if (side !== 'corp' && side !== 'runner') throw new Error('--side corp|runner');
  const set = flag(args, 'set') ?? 'open';
  const all = loadPositions(side).filter(p => set === 'all' || (set === 'check') === inCheckSet(p));
  const worker = flag(args, 'worker');
  applyOpt(flag(args, 'opt'));
  // Plan pieces off for this run (as play.ts PLAN_OFF), e.g. corp:runnerReply: the look-ahead with no Runner reply
  if (flag(args, 'planoff')) applyPlanOff(flag(args, 'planoff')!);
  const readout = !args.includes('--no-readout');
  if (worker) {
    const [i, n] = worker.split('/').map(Number);
    const mine = all.filter((_, j) => j % n === i).map(p => judge(p, readout));
    writeFileSync(flag(args, 'out')!, JSON.stringify(mine));
    return;
  }
  const t0 = Date.now();
  const jobs = Math.max(1, Math.min(all.length, Number(flag(args, 'jobs') ?? cpus().length)));
  const dir = join(tmpdir(), `gate-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  const self = new URL(import.meta.url).pathname;
  const pass = args.filter((a, i) => !['--jobs', '--out', '--base', '--show'].includes(a) && !['--jobs', '--out', '--base'].includes(args[i - 1]));
  await Promise.all(
    Array.from({ length: jobs }, (_, i) =>
      new Promise<void>((done, fail) => {
        const c = spawn(process.execPath, [...DEFINES, self, 'run', ...pass, '--worker', `${i}/${jobs}`, '--out', join(dir, `${i}.json`)], { stdio: ['ignore', 'ignore', 'inherit'] });
        c.on('exit', code => (code === 0 ? done() : fail(new Error(`worker ${i} exited ${code}`))));
      }),
    ),
  );
  const judged = Array.from({ length: jobs }, (_, i) => JSON.parse(readFileSync(join(dir, `${i}.json`), 'utf8')) as Judged[]).flat();
  const baseFile = flag(args, 'base');
  const base = baseFile ? new Map((JSON.parse(readFileSync(baseFile, 'utf8')) as Judged[]).map(j => [j.id, j])) : undefined;
  const before = (j: Judged): Position['result'] | 'stale' => {
    const b = base?.get(j.id);
    if (!b) return j.stored;
    return b.verdict === 'right' ? 'pass' : b.verdict === 'wrong' ? 'known-fail' : b.verdict;
  };
  const out = flag(args, 'out');
  if (out) writeFileSync(out, JSON.stringify(judged, null, 1));
  const r = report(side, judged, before);
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  if (set === 'check' && !args.includes('--show')) {
    // The builder is told only how many pass
    console.log(`check set, ${side}: ${judged.filter(j => j.verdict === 'right').length} of ${judged.length} right; stops ${r.stops.length}; ${secs} s`);
    return;
  }
  for (const j of judged.sort((a, b) => a.id.localeCompare(b.id))) {
    const c = change(j, before(j));
    if (c !== 'same' || args.includes('--show')) console.log(`${c.padEnd(8)} ${j.id} [${j.kind}] ${j.rights}/${j.looks} right${args.includes('--show') ? ': ' + [...new Set(j.picks)].join(' | ') : ''}`);
  }
  console.log('kind            passing  failing  fixed  broken  unsteady  stale');
  for (const l of r.lines) console.log(`${l.kind.padEnd(16)}${String(l.passing).padStart(7)}${String(l.failing).padStart(9)}${String(l.fixed).padStart(7)}${String(l.broken).padStart(8)}${String(l.unsteady).padStart(10)}${String(l.stale).padStart(7)}`);
  const fixedBy = new Map<string, string[]>();
  for (const j of judged) if (change(j, before(j)) === 'fixed') fixedBy.set(j.deck, [...(fixedBy.get(j.deck) ?? []), j.id]);
  for (const [deck, ids] of [...fixedBy].sort()) console.log(`newly passing, ${deck}: ${ids.join(', ')}`);
  for (const w of r.warnings) console.log(`WARNING ${w}`);
  for (const s of r.stops) console.log(`STOP ${s}`);
  for (const n of r.notes) console.log(`NOTE ${n}`);
  const pattern = judged.filter(j => j.readout);
  if (pattern.length) {
    const byId = new Map(all.map(p => [p.id, p]));
    const sum = (f: (x: Readout) => number, which: 'now' | 'stored') => pattern.reduce((n, j) => n + f(which === 'now' ? j.readout! : (byId.get(j.id)?.readout ?? j.readout!)), 0);
    const line = (name: string, f: (x: Readout) => number) => `${name} ${sum(f, 'now')} v ${sum(f, 'stored')}`;
    console.log(`readout (pattern boards played on through the next Corp turn, now v stored, summed over ${pattern.length}): ${line('central ice', x => x.centralIce)}; ${line('HQ agendas', x => x.hqAgendas)}; ${line('Corp credits', x => x.corpCredits)}; ${line('Corp points', x => x.corpScore)}; ${line('Runner points', x => x.runnerScore)}`);
  }
  console.log(`${judged.length} positions (${side}, ${set} set) in ${secs} s on ${jobs} cores${r.stops.length ? ': STOP' : ''}`);
}

/** A fixture file: one position a block, each field on its own line and the moves on one line. */
export const positionsText = (ps: Position[]): string =>
  '[\n' + ps.map(p => ' {\n' + Object.entries(p).filter(([, v]) => v !== undefined).map(([k, v]) => `  ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n') + '\n }').join(',\n') + '\n]\n';

function importCommand(args: string[]): void {
  const [draftFile, recPath] = args.filter(a => !a.startsWith('--') && a !== flag(args, 'deck'));
  const deckId = flag(args, 'deck');
  if (!draftFile || !recPath || !deckId) throw new Error('import <draft positions.json> <records> --deck <deck id>');
  const drafts = JSON.parse(readFileSync(draftFile, 'utf8')) as Draft[];
  const records = readRecords(recPath, new Set(drafts.map(d => d.seed).filter((s): s is number => s !== undefined)));
  const { accepted, refused, byTurn } = importPositions(drafts, records, deckId);
  const file = join(FIXTURES.pathname, `${deckId}.json`);
  mkdirSync(FIXTURES.pathname, { recursive: true });
  const kept = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Position[]).filter(p => !accepted.some(a => a.id === p.id)) : [];
  writeFileSync(file, positionsText([...kept, ...accepted]));
  for (const p of accepted) console.log(`${p.result.padEnd(10)} ${p.rights}/${LOOKS} right${p.oneLook !== p.result ? ` (look 0: ${p.oneLook})` : ''} ${p.id} [${p.kind}] ${p.side} ${inCheckSet(p) ? '(check set)' : ''}`);
  for (const r of refused) console.log(`REFUSED ${r}`);
  for (const b of byTurn) console.log(`BY TURN (tell the deck thread) ${b}`);
  console.log(`${accepted.length} imported into ${file}, ${refused.length} refused`);
}

function seedsCommand(args: string[]): void {
  const [file, side, ...ats] = args;
  const r = JSON.parse(readFileSync(file, 'utf8'));
  let bad = 0;
  for (const at of ats.map(Number)) {
    let s: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
    for (let i = 0; i < at; i++) s = executeAction(s, r.moves[i]);
    const c = seedCheck(s, side as Side);
    if (c.real.length || c.outside.length) bad++;
    console.log(`#${at} T${s.turnNumber}: real board differs at [${c.real.join(', ')}]; view zones that move [${c.moved.join(', ')}]; outside the hidden zones [${c.outside.join(', ')}]`);
  }
  console.log(bad ? `${bad} board(s) change outside the samples` : 'only the samples change');
}

if (import.meta.main) {
  const [command, ...args] = process.argv.slice(2).filter(a => a !== '--');
  if (command === 'run') await runCommand(args);
  else if (command === 'import') importCommand(args);
  else if (command === 'seeds') seedsCommand(args);
  else throw new Error('gate.ts run | import | seeds (see the header)');
}
