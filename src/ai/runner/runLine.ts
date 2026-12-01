/**
 * R-C1 W1 commit 2: the Runner's reading of the one traversal and its question (brief rc1-w1-runner-question.md rev 1;
 * plan r-c1/plan-draft-1.md 4.2, form (ii) with its contract). Read in play since W2 through the readers only,
 * runner/read.ts and runner/inRun.ts (tests/codeHealth.test.ts).
 *
 * The reading: the value of a way is the worth of the end board it reaches (runner/walkWorth.ts), the Runner's choice the
 * max, the Corp's the min; the pool carried in the state, a payment it cannot cover fails that way, Aircheck's lock makes
 * the pool readable and not spendable (1.2.2); rows 2, 3 and 5's cuts off (3b, 6 and 15 are shared rules), and every
 * member W1 commit 1 added at its Runner value (cut table r-c1/w0/cut-table.md). The memo key adds the pool, the damage,
 * core damage and discards, `bounced`, the no-steal mark and the labels (row 16; M4: the clicks are in the traversal's key
 * with `keysClicks`, the lock is a constant of the question). Each end board's worth is memoized per question.
 *
 * The question (`runLine`): one run on one server, from the Runner's view only (the dealt view it decides on): from the
 * run's start (Traversal.fromRunStart: the caller's clicks after the run's own, R-14k; the fund, a run event's bonus) or
 * from where the run under way stands (fromIce, fromMovement). Never the turn walk, never retries (Q4; Gemini 2). A
 * mid-resolution position is refused (S6).
 *
 * The line (S5): after the search, a second pass with the line kept (the traversal's `step` hook, off in the search),
 * which names each step of the best line and its end board; its value equals the search's (a test).
 */
import { GameState } from '../../core';
import type { RunOptions } from '../runs';
import { frameChecks } from '../pricing';
import { Traversal, chargeWork, walkWork, workMark, workSince, type WalkWork } from '../walk/traversal';
import type { BoardMark, LineStep, Reading, TrashWhat, WalkPlan, WalkState } from '../walk/traversal';
import { gatherRun } from './walkView';
import type { Refusal, RunnerQuestion } from './walkView';
import { endParts, endWorth, flatlineLoss, labelPrice, outsidePrice, type BreachMemo, type EndParts } from './walkWorth';
import type { EndBoard, Outside } from './walkWorth';

/** The Runner's walk state: the traversal's, the pool and the end board's fields the walk does not carry. */
export interface RunnerWalkState extends WalkState {
  pool: number;
  damage: number;
  core: number;
  discard: number;
  bounced: number[];
  noSteal: boolean;
  labels: string[];
}

/** How a reading's values fold: the search's numbers, or the line pass's values with their line. */
interface Algebra<V> {
  of(v: number, end: EndBoard | null): V;
  value(v: V): number;
  runner(a: V, b: V): V;
  corp(a: V, b: V): V;
  chance(p: number, yes: V, no: V): V;
  step?(s: LineStep, v: V): V;
}

const NUMBERS: Algebra<number> = {
  of: v => v,
  value: v => v,
  runner: (a, b) => (a >= b ? a : b),
  corp: (a, b) => (a <= b ? a : b),
  chance: (p, yes, no) => (p <= 0 ? no : p >= 1 ? yes : p * yes + (1 - p) * no),
};

/** A way's value with its line, from where it is asked (each step prepended as the traversal folds it) and its end board. */
export interface Lined {
  v: number;
  line: LineStep[];
  end: EndBoard | null;
}
const LINED: Algebra<Lined> = {
  of: (v, end) => ({ v, line: [], end }),
  value: x => x.v,
  // Ties keep the way found first, so the line is the same on every run of the pass; a tie between going on and jacking
  // out here (the traversal folds the jack-out second) goes to the jack-out (R-C1 W2: the run ends the same, now, 6.9.4c),
  // unless the way on breaches: then the breach (W2 bar 9: a successful run, 6.9.5a, and its breach, 6.9.5b, cost nothing more)
  runner: (a, b) => (b.v > a.v || (b.v === a.v && b.line[0]?.kind === 'jack' && a.line[0]?.kind !== 'jack' && a.end?.kind !== 'breach') ? b : a),
  corp: (a, b) => (b.v < a.v ? b : a),
  // Diviner's chance (row 17): the value is the mix; the line goes on with the run going on, the end board with it
  chance: (p, yes, no) => (p <= 0 ? no : p >= 1 ? yes : { v: p * yes.v + (1 - p) * no.v, line: no.line, end: no.end }),
  step: (s, x) => ({ v: x.v, line: [s, ...x.line], end: x.end }),
};

const markOf = (ws: RunnerWalkState, m: BoardMark): RunnerWalkState => {
  switch (m.kind) {
    case 'damage':
      return { ...ws, damage: ws.damage + m.n, core: m.type === 'core' ? ws.core + m.n : ws.core };
    case 'discard':
      return { ...ws, discard: ws.discard + m.n };
    case 'bounced':
      return { ...ws, bounced: [...ws.bounced, m.idx].sort((a, b) => a - b) };
    case 'noSteal':
      return ws.noSteal ? ws : { ...ws, noSteal: true };
    case 'label': {
      const text = m.effect.kind === 'iceStrengthThisRun' ? '' : m.effect.text;
      return { ...ws, labels: [...ws.labels, `${m.ice}#${m.sub}|${m.effect.kind}|${text}`].sort() };
    }
  }
};

/** The end board of a way that ended here (its kind, the state as the run ends). */
export const endBoard = (ws: RunnerWalkState, kind: EndBoard['kind']): EndBoard => ({
  kind,
  pool: ws.pool,
  clicks: ws.clicks,
  fund: ws.fund,
  hosted: ws.hosted,
  stealth: ws.stealth,
  grip: ws.grip,
  damage: ws.damage,
  core: ws.core,
  discard: ws.discard,
  tags: ws.tags,
  virus: ws.virus,
  power: ws.power,
  gone: ws.gone,
  bounced: ws.bounced,
  noSteal: ws.noSteal,
  labels: ws.labels,
  corp: ws.corp,
  up: ws.up,
});

/** The end board's memo key: every field the worth reads (CP1 fix round F4: the fund too, V3's purse prices it apart; V8: the ice rezzed). */
export const endKey = (e: EndBoard): string =>
  `${e.kind}|${e.pool}|${e.clicks}|${e.fund}|${e.hosted}|${e.stealth}|${e.grip}|${e.damage}|${e.core}|${e.discard}|${e.tags}|${e.virus}|${e.power}|${e.gone}|${e.bounced}|${e.noSteal ? 1 : 0}|${e.labels}|${e.corp}|${e.up}`;

/** The memo key's tail of the marks: all of them, the damage, the no-steal mark and the labels each as they are. */
export const marksTail = (ws: RunnerWalkState): string => `|${ws.pool}|${ws.damage},${ws.core},${ws.discard}|${ws.bounced}|${ws.noSteal ? 1 : 0}|${ws.labels}`;

/**
 * F143 A (brief rc1-cp2-speed-f143-f144.md, ruling 2026-11-30 14:45Z): the tail for a worth that reads the end's kind
 * alone (breachOnly): the pool and the bounced cards, which the walk reads (a payment, Diviner's chance); the rest of
 * the marks only the end board's worth reads.
 */
const breachTail = (ws: RunnerWalkState): string => `|${ws.pool}|${ws.bounced}`;

/** A whole number of 1/1024ths, well inside a double's integers: sums of such prices are exact in any order. */
const dyadic = (p: number): boolean => Math.abs(p) < 2 ** 30 && Number.isInteger(p * 1024);
class NotDyadic extends Error {}

/**
 * F143 C: the tail for the owners' worth, the labels by their price total (walkWorth.ts endParts adds labelPrice over
 * the end board's labels, and reads them in no other way). Exact only while every price is dyadic: two lists with the
 * same total then reach, with the same labels added later, the same total in endParts' order, bit for bit. A label
 * priced otherwise throws NotDyadic and the question is walked again with the labels as they are.
 */
export function labelTotal(state: GameState): (ws: RunnerWalkState) => string {
  const prices = new Map<string, number>();
  return ws => {
    let total = 0;
    for (const l of ws.labels) {
      let p = prices.get(l);
      if (p === undefined) {
        prices.set(l, (p = labelPrice(state, l)));
        if (!dyadic(p)) throw new NotDyadic();
      }
      total += p;
    }
    return `|${ws.pool}|${ws.damage},${ws.core},${ws.discard}|${ws.bounced}|${ws.noSteal ? 1 : 0}|$${total}`;
  };
}

/**
 * The Runner's reading over one question: `worth` prices an end board (memoized by its key), `loss` is a flatline,
 * `tail` the memo key's part for the marks (marksTail unless the worth reads less of them).
 * Exported for the tests (the comparable, rule 1; the members' Runner values).
 */
export function runnerReading<V>(A: Algebra<V>, q: Pick<RunnerQuestion, 'locked' | 'trashable' | 'board'>, worth: (e: EndBoard) => number, loss: number, ends = new Map<string, number>(), tail = marksTail): Reading<V, RunnerWalkState> {
  const fail = A.of(-Infinity, null);
  const priced = (ws: RunnerWalkState, kind: EndBoard['kind']): V => {
    const e = endBoard(ws, kind);
    const k = endKey(e);
    let v = ends.get(k);
    if (v === undefined) {
      // Untangle U1w: an end board worked out is the meter's worth count (walkWork.w); this memo is its basis, never charged back
      walkWork.w++;
      ends.set(k, (v = worth(e)));
    }
    return A.of(v, e);
  };
  return {
    fail,
    flatline: A.of(loss, null),
    runner: A.runner,
    corp: A.corp,
    payPool: (ws, n, then) => (n <= 0 ? then(ws) : q.locked || n > ws.pool ? fail : then({ ...ws, pool: ws.pool - n })),
    lose: (ws, n, then) => (q.locked || n <= 0 ? then(ws) : then({ ...ws, pool: Math.max(0, ws.pool - n) })),
    gain: (ws, n, then) => (n > 0 ? then({ ...ws, pool: ws.pool + n }) : then(ws)),
    // "If the Runner has n credits or less" reads the credit pool (under the lock too: readable, not spendable)
    creditsAtMost: (ws, n, next, end) => (ws.pool <= n ? end() : next(ws)),
    corpRicher: (ws, next, end) => (ws.corp > ws.pool ? end() : next(ws)),
    breach: ws => priced(ws, 'breach'),
    end: (ws, kind) => priced(ws, kind),
    cutsEnding: false,
    keysClicks: true,
    keyTail: tail,
    leavesOut: false,
    trashable: q.trashable,
    jackOut: true,
    orEndTakesEnd: false,
    noStealEnds: false,
    trashForCostBound: false,
    chance: (p, yes, no, ws) => A.chance(trashedOdd(p, q.board.rigOdd ?? [], ws), yes(), no()),
    mark: markOf,
    ...(A.step ? { step: A.step } : {}),
  };
}

/**
 * R-142: the chance the card Diviner's damage trashed has an odd printed cost. It came at random from the grip as it was
 * (`ws.grip` + 1): the cards bounced to it on the way (each its own cost's parity, `rigOdd`), the rest the grip the run
 * began with (its share `p`, WalkBoard.oddCost). Into an empty grip the bounced card is the one trashed. A bounced card is
 * counted in the grip still (an earlier damage's pick among them is not followed).
 */
function trashedOdd(p: number | undefined, rigOdd: boolean[], ws: RunnerWalkState): number {
  const grip = ws.grip + 1;
  const bounced = Math.min(ws.bounced.length, grip);
  const odd = ws.bounced.filter(i => rigOdd[i]).length * (bounced / Math.max(1, ws.bounced.length));
  if (grip > bounced && p === undefined) throw new Error("runner walk: Diviner's chance without the Runner's grip (WalkBoard.oddCost)");
  return ((grip - bounced) * (p ?? 0) + odd) / grip;
}

/** What one ask returns (scripts/runner-rework/w1-count.ts `Asked`). */
export interface Asked {
  /** The best line's worth; -Infinity when no way gets anywhere (every way fails). */
  worth: number;
  /** The best line breaches the server. */
  reaches: boolean;
  /** The best line's first step (JSON), or null for a line with no step (it walks straight in or ends at once). */
  first: string | null;
  line: LineStep[];
  end: EndBoard | null;
  /** The rig's instance ids by the walk's rig index, and the question's break plans: what the translator reads of a line. */
  rig: string[];
  plans: Record<string, WalkPlan[]>;
  refused?: Refusal;
  /** The best line's end board by its worth's parts (the line pass, the owners' worth): the playout's reading (Rev 1 S8). */
  parts?: EndParts;
  /** The clicks the run had at its start (the question's, R-14k): with the end board's, what the line spent (S8). */
  startClicks?: number;
  /**
   * The credits on cards the run had at its start (the question's first state: `hosted`, on the cards that pay during
   * runs; `stealth`, on stealth cards): with the end board's, what the line spent from cards (CP1 fix round F3).
   */
  startCards?: { hosted: number; stealth: number };
}

export interface LineOptions {
  /** The line pass (S5): on by default; off, only the worth (the search alone). */
  line?: boolean;
  /** Replaces the end-board worth and the outside price (the poison test: the walk without the owners). */
  worth?: (e: EndBoard) => number;
  /** Grip cards the asked board lost by chance before the walk (reader 3, prompts.ts walkDamage): priced with the line's damage (damageMark). */
  lost?: number;
  /**
   * F143 A: the worth is 1 for a breach and 0 for any other end, a flatline -1e6, nothing priced outside (the shortfall's
   * question, read.ts); the memo key leaves out the marks that worth never reads. Asked with the line off, the answer is
   * kept in breachAnswers (B).
   */
  breachOnly?: boolean;
}

const breachWorth = (e: EndBoard): number => (e.kind === 'breach' ? 1 : 0);

/**
 * F143 B: the breach-only answers by the whole walk input (the target, the board, the start, the entry, the lock and what
 * each "trash 1 installed X" may take): the walk reads nothing else, so an answer is the same number whenever its key
 * comes again, in this game or another (tracker R-164: no process history reaches play through it). Bounded: past
 * BREACH_CAP keys the oldest goes. Each answer keeps the walk work it cost, charged back on a hit (untangle U1w: the work
 * meter counts the same whatever this cross-game memo holds, so no process history reaches the Corp's cap through it).
 */
const breachAnswers = new Map<string, { value: number; work: WalkWork }>();
const BREACH_CAP = 4096;
/** Empties breachAnswers, and its size (tests and scripts: scripts/cache-clears.ts, the measurement trees' clear). */
export const clearBreachAnswers = (): void => breachAnswers.clear();
export const breachAnswerCount = (): number => breachAnswers.size;

const TRASH_WHATS: TrashWhat[] = ['card', 'program', 'resource', 'hardware', 'resourceOrHardware', 'nonBreakerProgram'];
/**
 * The walk input as text, or null when some part would not be told apart in it (a function, a Map or Set, a symbol):
 * numbers JSON writes as null or 0 (the infinities, NaN, -0) and undefined are written apart.
 */
function walkInputKey(q: RunnerQuestion, start: RunnerWalkState): string | null {
  let plain = true;
  const text = JSON.stringify([q.target, q.board, start, q.entry, q.locked, TRASH_WHATS.map(w => q.trashable(w))], (_k, v: unknown) => {
    if (typeof v === 'number') return Number.isFinite(v) && !Object.is(v, -0) ? v : { '\u0000n': Object.is(v, -0) ? '-0' : String(v) };
    if (v === undefined) return { '\u0000u': 1 };
    if (typeof v === 'function' || typeof v === 'symbol' || typeof v === 'bigint' || v instanceof Map || v instanceof Set) plain = false;
    return v;
  });
  return plain ? text : null;
}

/** The question's start state: the gathered first state, the pool (less what is kept back for unknown ice), no marks. */
function startOf(q: RunnerQuestion, outside: Outside): RunnerWalkState {
  // "Reaches" is judged on the pool less the credits kept back for the unknown ice ahead (S7); none under the lock
  const pool = q.locked ? q.pool : Math.max(0, q.pool - outside.credits);
  return { ...q.first, pool, damage: 0, core: 0, discard: 0, bounced: [], noSteal: false, labels: [] };
}

function ask<V>(q: RunnerQuestion, A: Algebra<V>, worth: (e: EndBoard) => number, loss: number, start: RunnerWalkState, ends: Map<string, number>, tail?: (ws: RunnerWalkState) => string): V {
  const walk = new Traversal<V, RunnerWalkState>(runnerReading(A, q, worth, loss, ends, tail), q.board, [q.target]);
  const e = q.entry;
  return e.kind === 'start' ? walk.fromRunStart(start) : e.kind === 'movement' ? walk.fromMovement(start, e.pos, e.after) : e.kind === 'server' ? walk.fromServer(start) : walk.fromIce(start, e.pos);
}

/**
 * The Runner's question to the walk: one run on `server` from the Runner's view `state` (its dealt view), with the run's
 * options (RunOptions, the run card's facts). The best line's worth, whether it breaches, the line and its end board.
 */
export function runLine(state: GameState, server: string, options: RunOptions = {}, opts: LineOptions = {}): Asked {
  // Window of Opportunity (C7, M8), planning: a rezzed ice is derezzed as the run begins, so the walk is asked once per
  // candidate with that ice derezzed (known to the Runner, 1.12.5: priced outside as a known unrezzed ice, today's
  // policy, V8), and with none; the best of them. In the run the derez is its prompt's (reader 3)
  if (options.derezOne && !state.activeRun) {
    const rest = { ...options, derezOne: false };
    let best = askRun(state, server, rest, opts);
    for (const c of state.corp.servers[server]?.ice ?? []) {
      if (!c.isRezzed) continue;
      const sv = state.corp.servers[server];
      const derezzed: GameState = { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [server]: { ...sv, ice: sv.ice.map(x => (x === c ? { ...x, isRezzed: false, runnerKnows: true } : x)) } } } };
      const a = askRun(derezzed, server, rest, opts);
      if (a.worth > best.worth) best = a;
    }
    return best;
  }
  return askRun(state, server, options, opts);
}

function askRun(state: GameState, server: string, options: RunOptions, opts: LineOptions): Asked {
  const q = gatherRun(state, server, options);
  if (typeof q === 'string') return { worth: -Infinity, reaches: false, first: null, line: [], end: null, rig: [], plans: {}, refused: q };
  const rig = q.rig.map(c => c.instanceId);
  const own = opts.breachOnly ? breachWorth : opts.worth;
  const outside = own ? { credits: 0, lost: 0, waste: 0 } : outsidePrice(state, q, options);
  const start = startOf(q, outside);
  if (opts.breachOnly && opts.line === false) {
    const key = walkInputKey(q, start);
    const kept = key === null ? undefined : breachAnswers.get(key);
    let value: number;
    if (kept) {
      chargeWork(kept.work);
      value = kept.value;
    } else {
      const from = workMark();
      value = ask(q, NUMBERS, breachWorth, -1e6, start, new Map(), breachTail);
      if (key !== null) {
        if (breachAnswers.size >= BREACH_CAP) breachAnswers.delete(breachAnswers.keys().next().value!);
        breachAnswers.set(key, { value, work: workSince(from) });
      }
    }
    return { worth: value, reaches: false, first: null, line: [], end: null, rig, plans: q.board.plans };
  }
  // One question's memos (the 2121 T20 time outlier, W2): the end boards' worths, shared by the search and the line pass,
  // and the breach's worth by the fields it reads (walkWorth.ts endParts, BreachMemo). Each is a number of the question's
  // constants and its key's fields only, so a memo hit is the same number: play identical
  const ends = new Map<string, number>();
  const breaches: BreachMemo = new Map();
  const worth = own ?? ((e: EndBoard) => endWorth(state, q, options, outside, start.pool, e, opts.lost, breaches));
  const loss = own ? -1e6 : flatlineLoss(state);
  // The memo key's marks: the breach-only worth's (A), the owners' with the labels by their total (C), a caller's own
  // worth all of them. C's tail throws at a label priced off the dyadic grid: then the question is walked with them all
  let tail = opts.breachOnly ? breachTail : own ? marksTail : labelTotal(state);
  const walked = <V>(A: Algebra<V>): V => {
    if (tail === marksTail || tail === breachTail) return ask(q, A, worth, loss, start, ends, tail);
    try {
      return ask(q, A, worth, loss, start, ends, tail);
    } catch (e) {
      if (!(e instanceof NotDyadic)) throw e;
      tail = marksTail;
      return ask(q, A, worth, loss, start, ends, tail);
    }
  };
  if (opts.line === false) {
    const value = walked(NUMBERS);
    return { worth: value, reaches: false, first: null, line: [], end: null, rig, plans: q.board.plans };
  }
  // The line pass's value is the search's (the same folds, ties aside), so the search is not walked again beside it; with
  // the frame checks on (tests, the fuzzer) it is, and the two must agree. The check walk is not play's work: it is taken
  // off the work meter (marked before, set back after, F153), so a question counts the same with the checks on or off
  const lined = walked(LINED);
  const value = lined.v;
  if (frameChecks.on) {
    const from = workMark();
    const searched = walked(NUMBERS);
    Object.assign(walkWork, from);
    if (searched !== value && !(Number.isNaN(searched) && Number.isNaN(value))) throw new Error(`runner walk: the line pass (${value}) differs from the search (${searched})`);
  }
  const parts = lined.end && !own ? endParts(state, q, options, outside, start.pool, lined.end, opts.lost) : undefined;
  return { worth: value, reaches: lined.end?.kind === 'breach', first: lined.line.length ? JSON.stringify(lined.line[0]) : null, line: lined.line, end: lined.end, rig, plans: q.board.plans, startClicks: q.clicks, startCards: { hosted: q.first.hosted, stealth: q.first.stealth }, ...(parts ? { parts } : {}) };
}
