/**
 * R-C1 W1 commit 2: the Runner's reading of the one traversal and its question (brief rc1-w1-runner-question.md rev 1;
 * plan r-c1/plan-draft-1.md 4.2, form (ii) with its contract). Exported, read by nothing in play in W1
 * (tests/codeHealth.test.ts): scripts/runner-rework/w1-count.ts asks it beside runScore; W2 adds the readers.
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
import { creditCost, serverValue } from '../runs';
import { Traversal } from '../walk/traversal';
import type { BoardMark, LineStep, Reading, WalkPlan, WalkState } from '../walk/traversal';
import { gatherRun } from './walkView';
import type { Refusal, RunnerQuestion } from './walkView';
import { endParts, endWorth, flatlineLoss, outsidePrice, type EndParts } from './walkWorth';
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
  // out here (the traversal folds the jack-out second) goes to the jack-out (R-C1 W2: the run ends the same, now, 6.9.4c)
  runner: (a, b) => (b.v > a.v || (b.v === a.v && b.line[0]?.kind === 'jack' && a.line[0]?.kind !== 'jack') ? b : a),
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
});

const endKey = (e: EndBoard): string =>
  `${e.kind}|${e.pool}|${e.clicks}|${e.hosted}|${e.stealth}|${e.grip}|${e.damage}|${e.core}|${e.discard}|${e.tags}|${e.virus}|${e.power}|${e.gone}|${e.bounced}|${e.noSteal ? 1 : 0}|${e.labels}|${e.corp}`;

/**
 * The Runner's reading over one question: `worth` prices an end board (memoized by its key), `loss` is a flatline.
 * Exported for the tests (the comparable, rule 1; the members' Runner values).
 */
export function runnerReading<V>(A: Algebra<V>, q: Pick<RunnerQuestion, 'locked' | 'trashable' | 'board'>, worth: (e: EndBoard) => number, loss: number): Reading<V, RunnerWalkState> {
  const fail = A.of(-Infinity, null);
  const ends = new Map<string, number>();
  const priced = (ws: RunnerWalkState, kind: EndBoard['kind']): V => {
    const e = endBoard(ws, kind);
    const k = endKey(e);
    let v = ends.get(k);
    if (v === undefined) ends.set(k, (v = worth(e)));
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
    keyTail: ws => `|${ws.pool}|${ws.damage},${ws.core},${ws.discard}|${ws.bounced}|${ws.noSteal ? 1 : 0}|${ws.labels}`,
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
}

export interface LineOptions {
  /** The line pass (S5): on by default; off, only the worth (the search alone). */
  line?: boolean;
  /** Replaces the end-board worth and the outside price (the poison test: the walk without the owners). */
  worth?: (e: EndBoard) => number;
}

/** The question's start state: the gathered first state, the pool (less what is kept back for unknown ice), no marks. */
function startOf(q: RunnerQuestion, outside: Outside): RunnerWalkState {
  // "Reaches" is judged on the pool less the credits kept back for the unknown ice ahead (S7); none under the lock
  const pool = q.locked ? q.pool : Math.max(0, q.pool - outside.credits);
  return { ...q.first, pool, damage: 0, core: 0, discard: 0, bounced: [], noSteal: false, labels: [] };
}

function ask<V>(q: RunnerQuestion, A: Algebra<V>, worth: (e: EndBoard) => number, loss: number, start: RunnerWalkState): V {
  const walk = new Traversal<V, RunnerWalkState>(runnerReading(A, q, worth, loss), q.board, [q.target]);
  const e = q.entry;
  return e.kind === 'start' ? walk.fromRunStart(start) : e.kind === 'movement' ? walk.fromMovement(start, e.pos, e.after) : walk.fromIce(start, e.pos);
}

/**
 * The Runner's question to the walk: one run on `server` from the Runner's view `state` (its dealt view), with the run's
 * options (RunOptions, as runScore takes them). The best line's worth, whether it breaches, the line and its end board.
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
  const outside = opts.worth ? { credits: 0, lost: 0, waste: 0 } : outsidePrice(state, q, options);
  const start = startOf(q, outside);
  const worth = opts.worth ?? ((e: EndBoard) => endWorth(state, q, options, outside, start.pool, e));
  const loss = opts.worth ? -1e6 : flatlineLoss(state);
  const value = ask(q, NUMBERS, worth, loss, start);
  if (opts.line === false) return { worth: value, reaches: false, first: null, line: [], end: null, rig, plans: q.board.plans };
  const lined = ask(q, LINED, worth, loss, start);
  if (lined.v !== value && !(Number.isNaN(lined.v) && Number.isNaN(value))) throw new Error(`runner walk: the line pass (${lined.v}) differs from the search (${value})`);
  const parts = lined.end && !opts.worth ? endParts(state, q, options, outside, start.pool, lined.end) : undefined;
  return { worth: value, reaches: lined.end?.kind === 'breach', first: lined.line.length ? JSON.stringify(lined.line[0]) : null, line: lined.line, end: lined.end, rig, plans: q.board.plans, startClicks: q.clicks, ...(parts ? { parts } : {}) };
}

/**
 * The server-order bound (4.3 reader 1; M11: switchable, a learned value breaks a monotone bound): the servers asked in
 * order of the breach's worth, a server not asked once its breach plus the most the run could gain on the way is below
 * the best line found. Built and timed in W1; which callers read the order is W2's.
 */
export function bestRun(state: GameState, servers: string[], options: RunOptions = {}, bound = true): { server: string | null; worth: number; asked: number } {
  const ranked = servers.map(id => ({ id, top: serverValue(state, options.breachAs ?? id, options.extraAccesses ?? 0, options.memory, options.wary) })).sort((a, b) => b.top - a.top);
  // The most a run could gain on the way: the run-begin credits (Side Hustle's next payout, Knickknack's largest cost)
  const begins = ranked.length ? gatherRun(state, ranked[0].id, options) : null;
  const gain = begins && typeof begins !== 'string' ? begins.board.runBegins.reduce((n, b) => n + (b.credits ? b.credits.hosted + b.credits.place : 0) + (b.trashForCost && !b.trashForCost.used ? Math.max(0, ...b.trashForCost.costs) : 0), 0) : 0;
  const most = (gain > 0 ? creditCost({ ...state, runner: { ...state.runner, credits: state.runner.credits + gain } }, gain) : 0) + (options.successBonus ?? 0) + (options.successCredits ?? 0);
  let best: { server: string | null; worth: number } = { server: null, worth: -Infinity };
  let asked = 0;
  for (const s of ranked) {
    if (bound && s.top + most < best.worth) continue;
    const r = runLine(state, s.id, options, { line: false });
    asked++;
    if (r.worth > best.worth) best = { server: s.id, worth: r.worth };
  }
  return { ...best, asked };
}
