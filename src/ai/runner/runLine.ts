/**
 * The Runner's reading of the one traversal and its question. Read in play through the readers only,
 * runner/read.ts and runner/inRun.ts (tests/codeHealth.test.ts).
 *
 * The reading: the value of a way is the worth of the end board it reaches (runner/walkWorth.ts), the Runner's choice the
 * max, the Corp's the min; the pool carried in the state, a payment it cannot cover fails that way, Aircheck's lock makes
 * the pool readable and not spendable (1.2.2); rows 2, 3 and 5's cuts off (3b, 6 and 15 are shared rules), and every
 * Runner member at its Runner value (cut table: netrunner-ai/runner-rework/r-c1/w0/cut-table.md in project files). The
 * memo key adds the pool, the damage,
 * core damage and discards, `bounced`, the no-steal mark and the labels (row 16; the clicks are in the traversal's key
 * with `keysClicks`, the lock is a constant of the question). Each end board's worth is memoized per question.
 *
 * The question (`runLine`): one run on one server, from the Runner's view only (the dealt view it decides on): from the
 * run's start (Traversal.fromRunStart: the caller's clicks after the run's own; the fund, a run event's bonus) or
 * from where the run under way stands (fromIce, fromMovement). Never the turn walk, never retries. A
 * mid-resolution position is refused.
 *
 * The line: after the search, a second pass with the line kept (the traversal's `step` hook, off in the search),
 * which names each step of the best line and its end board; its value equals the search's (a test).
 */
import { GameState } from '../../core';
import { pendingAbilitySources } from '../../core/engine/triggers';
import { RunFlag, runFlagOf } from '../../core/engine/flags';
import type { RunOptions } from '../runs';
import { runFire } from '../accessPrices';
import { runOnce } from '../boards';
import { frameChecks, pricing } from '../pricing';
import { Traversal, WALK_BUDGET, WalkBudget, walkWork, workMark, type WalkGrain } from '../walk/traversal';
import type { BoardMark, LineStep, Reading, WalkPlan, WalkState, WalkStopper } from '../walk/traversal';
import { beginCard, gatherRun } from './walkView';
import type { Refusal, RunnerQuestion } from './walkView';
import { endParts, endWorth, flatlineLoss, labelPrice, lostCardPrice, outerIce, outsidePrice, type BreachMemo, type EndParts } from './walkWorth';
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
  // out here (the traversal folds the jack-out second) goes to the jack-out (the run ends the same, now, 6.9.4c),
  // unless the way on breaches: then the breach (a successful run, 6.9.5a, and its breach, 6.9.5b, cost nothing more)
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
      const text = m.effect.kind === 'iceStrengthThisRun' || m.effect.kind === 'runnerTrashesInstalled' || m.effect.kind === 'revealGrip' ? '' : m.effect.text;
      return { ...ws, labels: [...ws.labels, `${m.ice}#${m.sub}|${m.effect.kind}|${text}`].sort() };
    }
  }
};

/** The end board of a way that ended here (its kind, the state as the run ends). */
export const endBoard = (ws: RunnerWalkState, kind: EndBoard['kind'], short?: true): EndBoard => ({
  kind,
  pool: ws.pool,
  clicks: ws.clicks,
  fund: ws.fund,
  hosted: ws.hosted,
  stealth: ws.stealth,
  programs: ws.programs,
  grip: ws.grip,
  damage: ws.damage,
  core: ws.core,
  discard: ws.discard,
  tags: ws.tags,
  virus: ws.virus,
  power: ws.power,
  gone: ws.gone,
  ...(ws.gripAt !== undefined ? { gripAt: ws.gripAt } : {}),
  bounced: ws.bounced,
  noSteal: ws.noSteal,
  labels: ws.labels,
  corp: ws.corp,
  up: ws.up,
  ...(ws.stop ? { stop: ws.stop } : {}),
  ...(ws.lost ? { lost: ws.lost } : {}),
  ...(ws.reran ? { reran: ws.reran } : {}),
  ...(ws.dest !== undefined ? { dest: ws.dest } : {}),
  ...(short ? { short } : {}),
});

/** The end board's memo key: every field the worth reads (the fund too, the purse prices it apart; the ice rezzed; the Corp's cards lost; the redirect's destination; a jack-out short of the unknown ice). */
export const endKey = (e: EndBoard): string =>
  `${e.kind}|${e.pool}|${e.clicks}|${e.fund}|${e.hosted}|${e.stealth}|${e.programs}|${e.grip}|${e.damage}|${e.core}|${e.discard}|${e.tags}|${e.virus}|${e.power}|${e.gone}|${e.bounced}|${e.noSteal ? 1 : 0}|${e.labels}|${e.corp}|${e.up}|${e.dest ?? ''}${e.short ? '|n' : ''}${e.gripAt ? `|i${e.gripAt}` : ''}${e.lost ? `|l${e.lost}` : ''}${e.stop ? `|s${e.stop}${e.reran ? `r${e.reran}` : ''}` : ''}`;

/** The memo key's tail of the marks: all of them, the damage, the no-steal mark and the labels each as they are. */
export const marksTail = (ws: RunnerWalkState): string => `|${ws.pool}|${ws.damage},${ws.core},${ws.discard}|${ws.bounced}|${ws.noSteal ? 1 : 0}|${ws.labels}`;

/** A whole number of 1/1024ths, well inside a double's integers: sums of such prices are exact in any order. */
const dyadic = (p: number): boolean => Math.abs(p) < 2 ** 30 && Number.isInteger(p * 1024);
class NotDyadic extends Error {}

/**
 * The tail for the owners' worth, the labels by their price total (walkWorth.ts endParts adds labelPrice over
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
 * `outer`: the ice outward of all the unknown ice (walkWorth.ts outerIce); a run made again prices none of it.
 * Exported for the tests (the comparable, rule 1; the members' Runner values).
 */
export function runnerReading<V>(A: Algebra<V>, q: Pick<RunnerQuestion, 'locked' | 'trashable' | 'board'>, worth: (e: EndBoard) => number, loss: number, ends = new Map<string, number>(), tail = marksTail, takePrice?: () => number[], grain?: WalkGrain, budget = WALK_BUDGET, outer?: Set<string>): Reading<V, RunnerWalkState> {
  const fail = A.of(-Infinity, null);
  const priced = (ws: RunnerWalkState, kind: EndBoard['kind'], after?: string): V => {
    const e = endBoard(ws, kind, (kind === 'jack' && !ws.reran && after !== undefined && outer?.has(after)) || undefined);
    const k = endKey(e);
    let v = ends.get(k);
    if (v === undefined) {
      // An end board worked out is the meter's worth count (walkWork.w); this memo is its basis, never charged back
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
    value: A.value,
    payPool: (ws, n, then) => (n <= 0 ? then(ws) : (q.locked && !ws.reran) || n > ws.pool ? fail : then({ ...ws, pool: ws.pool - n })),
    lose: (ws, n, then) => ((q.locked && !ws.reran) || n <= 0 ? then(ws) : then({ ...ws, pool: Math.max(0, ws.pool - n) })),
    gain: (ws, n, then) => (n > 0 ? then({ ...ws, pool: ws.pool + n }) : then(ws)),
    // "If the Runner has n credits or less" reads the credit pool (under the lock too: readable, not spendable)
    creditsAtMost: (ws, n, next, end) => (ws.pool <= n ? end() : next(ws)),
    corpRicher: (ws, next, end) => (ws.corp > ws.pool ? end() : next(ws)),
    breach: ws => priced(ws, 'breach'),
    end: (ws, kind, after) => priced(ws, kind, after),
    cutsEnding: false,
    keysClicks: true,
    keyTail: tail,
    leavesOut: false,
    trashable: q.trashable,
    ...(takePrice ? { takePrice } : {}),
    jackOut: true,
    orEndTakesEnd: false,
    noStealEnds: false,
    // Ansel 1.0's "cannot steal or trash Corp cards for the remainder of this run" ends with that run (CR 6.8.5,
    // 6.9.6d), so a rerun (a new run) may steal. The other marks stay: damage, discards, bounced cards and the Corp-side
    // labels are what the first run did, and the end board prices them once
    newRun: ws => (ws.noSteal ? { ...ws, noSteal: false } : ws),
    // The question's memo-entry budget (WALK_BUDGET), then the coarser grains; the last ('jack') has none
    ...(grain !== 'jack' ? { budget } : {}),
    ...(grain ? { grain } : {}),
    trashForCostBound: false,
    chance: (p, yes, no, ws) => A.chance(trashedOdd(p, q.board.rigOdd ?? [], ws), yes(), no()),
    odds: (p, yes, no) => A.chance(p, yes(), no()),
    mark: markOf,
    ...(A.step ? { step: A.step } : {}),
  };
}

/**
 * The chance the card Diviner's damage trashed has an odd printed cost. It came at random from the grip as it was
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
  /** The walk passed its budget (WALK_BUDGET), so a coarser one answered (WalkGrain). */
  coarse?: true;
  /** The best line's end board by its worth's parts (the line pass, the owners' worth): the playout's reading. */
  parts?: EndParts;
  /** The clicks the run had at its start (the question's): with the end board's, what the line spent. */
  startClicks?: number;
  /**
   * The credits on cards the run had at its start (the question's first state: `hosted`, on the cards that pay during
   * runs; `stealth`, on stealth cards; `programs`, on cards that pay only programs' costs): with the end board's,
   * what the line spent from cards.
   */
  startCards?: { hosted: number; stealth: number; programs: number };
  /** The question's Corp run stoppers (SearchTarget.stoppers), which the end board's `stop` names: the playout's after-board reads them. */
  stoppers?: WalkStopper[];
  /** The Corp's cards the line's encounter choices trashed (the end board's `lost`: ZATO's ice, Anvil's other card), by instance id: off the playout's after-board too. */
  lostCards?: string[];
}

export interface LineOptions {
  /** The line pass: on by default; off, only the worth (the search alone). */
  line?: boolean;
  /** Replaces the end-board worth and the outside price (the poison test: the walk without the owners). */
  worth?: (e: EndBoard) => number;
  /** The memo entries the walk may make before it is asked at a coarser grain (WalkGrain); WALK_BUDGET by default. */
  budget?: number;
  /** Grip cards the asked board lost by chance before the walk (reader 3, promptOutcome.ts walkDamage): priced with the line's damage (damageMark). */
  lost?: number;
}

/**
 * The question's start state: the gathered first state, the pool (less what is kept back for unknown ice), no marks but
 * the run under way's own "cannot steal or trash" (the engine's RunFlag.cannotStealOrTrash: Trebuchet's trace, row 19's
 * noSteal mark from the start).
 */
function startOf(state: GameState, server: string, q: RunnerQuestion, outside: Outside): RunnerWalkState {
  // "Reaches" is judged on the pool less the credits kept back for the unknown ice ahead; none under the lock
  const pool = q.locked ? q.pool : Math.max(0, q.pool - outside.credits);
  const run = state.activeRun;
  const noSteal = !!run && run.server === server && runFlagOf(run, RunFlag.cannotStealOrTrash) > 0;
  return { ...q.first, pool, damage: 0, core: 0, discard: 0, bounced: [], noSteal, labels: [] };
}

function ask<V>(q: RunnerQuestion, A: Algebra<V>, worth: (e: EndBoard) => number, loss: number, start: RunnerWalkState, ends: Map<string, number>, tail?: (ws: RunnerWalkState) => string, takePrice?: () => number[], grain?: WalkGrain, budget?: number, outer?: Set<string>): V {
  const walk = new Traversal<V, RunnerWalkState>(runnerReading(A, q, worth, loss, ends, tail, takePrice, grain, budget, outer), q.board, [q.target]);
  const e = q.entry;
  return e.kind === 'start' || e.kind === 'begin' ? walk.fromRunStart(start) : e.kind === 'movement' ? walk.fromMovement(start, e.pos, e.after) : e.kind === 'server' ? walk.fromServer(start) : e.kind === 'redirect' ? walk.fromRedirect(start) : walk.fromIce(start, e.pos);
}

/**
 * The Runner's question to the walk: one run on `server` from the Runner's view `state` (its dealt view), with the run's
 * options (RunOptions, the run card's facts). The best line's worth, whether it breaches, the line and its end board.
 */
export function runLine(state: GameState, server: string, options: RunOptions = {}, opts: LineOptions = {}): Asked {
  // Window of Opportunity, planning: a rezzed ice is derezzed as the run begins, so the walk is asked once per
  // candidate with that ice derezzed (known to the Runner, 1.12.5: priced outside as a known unrezzed ice, today's
  // policy, V8), and with none; the best of them. In the run the derez is its prompt's (reader 3); at a run-begin prompt
  // ahead of it (Knickknack's trash queued first, 6.9.1c) it is still to come, so it is read as planned, once
  if (options.derezOne && (!state.activeRun || derezToCome(state))) {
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

/** A run-begin prompt open (walkView beginCard) with a prompt of the run's source card queued behind it: Window's derez. */
function derezToCome(state: GameState): boolean {
  const ids = new Set(state.activeRun?.runEffects.map(r => r.instanceId));
  // Queued: a question open, or an ability parked behind the begin prompt (rules 9.2.8d)
  return !!beginCard(state) && pendingAbilitySources(state).some(id => ids.has(id));
}

/**
 * The servers whose walk passed its budget in a Runner decision, by the decision's anchor, with the grain that answered:
 * the decision's later questions of the same server, ice and installed programs start at that grain, so a full walk that
 * would most likely be thrown away again is not made. A question small enough for the full walk (fewer clicks or credits
 * left, say) then gets the coarser one's lower bound (WalkGrain) in its place. A changed rig or ice is asked in full. The Corp's decisions keep
 * nothing here: every question of theirs starts with the full walk.
 */
const overBudget = new WeakMap<object, Map<string, WalkGrain>>();
/** The grains kept for this decision (overBudget), or null outside a Runner decision; made when first asked for. */
function grainsKept(): Map<string, WalkGrain> | null {
  const { anchor, rootSide } = pricing();
  if (!anchor || rootSide !== 'runner') return null;
  let kept = overBudget.get(anchor);
  if (!kept) overBudget.set(anchor, (kept = new Map()));
  return kept;
}

/** One run question, remembered for the decision (boards.ts runOnce); a caller's own worth is a function, in no key, so it is asked each time. */
function askRun(state: GameState, server: string, options: RunOptions, opts: LineOptions): Asked {
  if (opts.worth) return walkRun(state, server, options, opts);
  const { memory, ...card } = options;
  const question = `${server}|${JSON.stringify([card, memory ? [...memory] : 0, opts.line === false, opts.budget, opts.lost])}`;
  return runOnce(state, question, () => `${[...(grainsKept() ?? [])]}`, () => walkRun(state, server, options, opts));
}

function walkRun(state: GameState, server: string, options: RunOptions, opts: LineOptions): Asked {
  const q = gatherRun(state, server, options);
  if (typeof q === 'string') return { worth: -Infinity, reaches: false, first: null, line: [], end: null, rig: [], plans: {}, refused: q };
  const rig = q.rig.map(c => c.instanceId);
  const own = opts.worth;
  const outside = own ? { credits: 0, lost: 0, waste: 0, unknown: [], share: 1 } : outsidePrice(state, q, options);
  const outer = outside.unknown.length > 0 ? outerIce(state, q, outside) : undefined;
  const start = startOf(state, server, q, outside);
  // One question's memos: the end boards' worths, shared by the search and the line pass,
  // and the breach's worth by the fields it reads (walkWorth.ts endParts, BreachMemo). Each is a number of the question's
  // constants and its key's fields only, so a memo hit is the same number
  const ends = new Map<string, number>();
  const breaches: BreachMemo = new Map();
  const worth = own ?? ((e: EndBoard) => endWorth(state, q, options, outside, start.pool, e, opts.lost, breaches));
  const loss = own ? -1e6 : flatlineLoss(state);
  // The memo key's marks: the owners' with the labels by their total (C), a caller's own worth all of them. C's tail
  // throws at a label priced off the dyadic grid: then the question is walked with them all
  let tail = own ? marksTail : labelTotal(state);
  // A declared approximation: the Corp's trash takes walk the free cards by their loss
  // price as the owners' end board prices them (a free card holds no counters when taken); a caller's own worth walks all
  let prices: number[] | undefined;
  const takePrice = !own ? () => (prices ??= q.rig.map(c => lostCardPrice(state, c, 0, 0))) : undefined;
  // The grain the question is walked at, kept for its later passes (the line pass, the frame checks'
  // search) as `tail` is: a walk over WALK_BUDGET is answered again without the install from the grip, then with no rerun after a stop, and one over it again by
  // the jack-out line; each a lower bound on the worth, counted (runFire), never a refusal. A server that already passed
  // it in this decision starts at the grain that answered then (overBudget)
  const grains = own ? null : grainsKept();
  const big = grains ? `${server}|${q.target.ice.map(i => i.id)}|${state.runner.rig.programs.map(c => c.instanceId)}` : '';
  let grain = grains?.get(big);
  if (grain) runFire(grain === 'jack' ? 'walkJack' : 'walkCoarse');
  const keyed = <V>(A: Algebra<V>): V => {
    if (tail === marksTail) return ask(q, A, worth, loss, start, ends, tail, takePrice, grain, opts.budget, outer);
    try {
      return ask(q, A, worth, loss, start, ends, tail, takePrice, grain, opts.budget, outer);
    } catch (e) {
      if (!(e instanceof NotDyadic)) throw e;
      tail = marksTail;
      return ask(q, A, worth, loss, start, ends, tail, takePrice, grain, opts.budget, outer);
    }
  };
  const walked = <V>(A: Algebra<V>): V => {
    for (;;) {
      try {
        return keyed(A);
      } catch (e) {
        if (!(e instanceof WalkBudget) || grain === 'jack') throw e;
        grain = !grain && q.board.fromGrip ? 'noGrip' : !grain || grain === 'noGrip' ? 'noRerun' : 'jack';
        grains?.set(big, grain);
        runFire(grain === 'jack' ? 'walkJack' : 'walkCoarse');
      }
    }
  };
  if (opts.line === false) {
    const value = walked(NUMBERS);
    return { worth: value, reaches: false, first: null, line: [], end: null, rig, plans: q.board.plans, ...(grain ? { coarse: true as const } : {}) };
  }
  // The line pass's value is the search's (the same folds, ties aside), so the search is not walked again beside it; with
  // the frame checks on (tests, the fuzzer) it is, and the two must agree. The check walk is not play's work: it is taken
  // off the work meter (marked before, set back after), so a question counts the same with the checks on or off
  const lined = walked(LINED);
  const value = lined.v;
  if (frameChecks.on) {
    const from = workMark();
    const searched = walked(NUMBERS);
    Object.assign(walkWork, from);
    if (searched !== value && !(Number.isNaN(searched) && Number.isNaN(value))) throw new Error(`runner walk: the line pass (${value}) differs from the search (${searched})`);
  }
  // The line's end is one of the walk's ends, so its breach is in the question's memo (`breaches`, the same key and
  // constants: the same number). With the frame checks on, the parts are priced again with no memo and must agree
  const parts = lined.end && !own ? endParts(state, q, options, outside, start.pool, lined.end, opts.lost, breaches) : undefined;
  if (frameChecks.on && parts && lined.end) {
    const plain = endParts(state, q, options, outside, start.pool, lined.end, opts.lost);
    if (!Object.is(plain.breach, parts.breach) || !Object.is(plain.win, parts.win)) throw new Error(`runner walk: the line's end breach from the memo (${parts.breach}, ${parts.win}) differs from a fresh price (${plain.breach}, ${plain.win})`);
  }
  // The line is this run's; a rerun after a stopper's end is a new run, asked again on its
  // own board, so its steps are cut (a translator finds steps by ice: the rerun's answer must never be this run's)
  const cut = lined.line.findIndex(x => x.kind === 'rerun');
  const line = cut < 0 ? lined.line : lined.line.slice(0, cut);
  if (lined.end?.reran) runFire('rerun');
  const lostCards = (lined.end?.lost ?? []).flatMap(l => {
    const ice = q.target.ice.find(i => l.startsWith(`${i.id}:`));
    return (l.endsWith(':z') ? ice?.id : ice?.anvilCard) ?? [];
  });
  return { worth: value, reaches: lined.end?.kind === 'breach', first: line.length ? JSON.stringify(line[0]) : null, line, end: lined.end, rig, plans: q.board.plans, startClicks: q.clicks, startCards: { hosted: q.first.hosted, stealth: q.first.stealth, programs: q.first.programs }, ...(grain ? { coarse: true as const } : {}), ...(parts ? { parts } : {}), ...(q.target.stoppers ? { stoppers: q.target.stoppers } : {}), ...(lostCards.length ? { lostCards } : {}) };
}
