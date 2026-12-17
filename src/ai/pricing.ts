import type { GameState, SideCode } from '../core';
import type { Diagnostics } from './diagnostics';
import { planWith, sideOff, tuning } from './synergy';
import { compositeTable, hashValues, PLAY_TABLES, ROUND_0_TABLE, type Table } from './params';

/**
 * The pricing context: what a
 * position is worth depends on who is deciding, with which plan, and which
 * guards are up. All of that lives here, in one object, instead of in
 * module-level flags flipped around calls in seven files. Read it with
 * pricing() (or plan() for the switches); change it only with withPricing.
 *
 * The context is a chain of FRAMES. A frame is
 * never written: withPricing (and asSide, and handValues.ts inDecision for a decision's anchor and known hands) makes a
 * new frame from the current one and a patch, makes it current for its callback, and puts the old one back. The current
 * frame is the one module-level variable here. What a frame holds is values: its Sets are never changed in place (a
 * frame with another set is a new frame), the anchor object is never copied (its identity is a cache home, hold.ts).
 * What is not frozen and not part of any key: tuning.plan (tests and scripts flip its switches in place), the root
 * GameState, the diagnostics sink, and the anchor's deckValues (a cache the anchor holds, as the sink is one).
 *
 * Learned round 1 part 1 (part1-brief.md 2.2): every frame carries the TABLE of learnable settings it reads (P), chosen
 * by who prices: a side pricing its own outcomes in its own decision (frame side = rootSide) reads `active[side]`; a
 * side modelled inside the other side's decision reads `published[side]`; outside a decision the top frame's table
 * (round-0 in play; a throw in training). Part 7: play reads each side's shipped table (params.ts PLAY_TABLES), active =
 * published, through the same composites as training; with both sides at round 0 no frame is ever made for a table.
 */
export type Plan = typeof tuning.plan;

/** A decision's root (handValues.ts inDecision makes it; its identity is the hold caches' key, so it is never copied). */
export interface Anchor {
  /** The decision's board id and the Runner's credits as it started (iceValues.ts stopCredits). */
  readonly id: string;
  readonly credits: number;
  /** The decision's own board and side. */
  readonly root?: GameState;
  readonly side?: SideCode;
  /** valueModel positionSerial(root), read when the anchor is made: the root's number in the context key. */
  readonly serial?: number;
  /**
   * The deck cards priced on that board, by pricing context and side (handValues.ts rootDeckAverage): a cache the anchor
   * holds, outside every key, written in place (as the diagnostics sink is); made with the anchor.
   */
  readonly deckValues?: Map<string, Map<string, number>>;
}

export interface Pricing {
  /** The side whose decision is being made (asSide), or null outside one. */
  readonly side: SideCode | null;
  /**
   * The side whose decision the outermost asSide makes (the decision being priced), or null outside one. Not in any key:
   * it acts only through `table`.
   */
  readonly rootSide: SideCode | null;
  /** The learnable settings this frame reads (P): the table's id is in every frame key (head). */
  readonly table: Table;
  /**
   * The roles' tables (Tables): the top frame's, set by setTables (training) and withParams (tests), carried down so
   * asSide and modelling pick `table` from them. Not in any key: it acts only through `table`.
   */
  readonly tables: Tables;
  /**
   * The deciding side's plan: tuning.plan with sideOff[side] off. Null
   * outside a decision: tuning.plan itself, as batch scripts and tests set
   * it (they reassign it and flip its switches in place).
   */
  readonly plan: Plan | null;
  /** The outermost decision's base plan, which a nested asSide builds on (the Corp's Runner reply plays the Runner with the Runner's own plan); null outside one. */
  readonly basePlan: Plan | null;
  /** The planner is playing a turn out: the hands stay as they were seen when the decision started. */
  readonly frozen: boolean;
  /** The cards in each side's hand the deciding AI has seen (noted as its decision starts, handValues.ts inDecision). */
  readonly known: Readonly<Record<SideCode, ReadonlySet<string> | null>>;
  /** The decision's root (see Anchor), or null outside a decision. */
  readonly anchor: Anchor | null;
  /**
   * The planner leaves being priced: each prices its side's hand card by card
   * (leafHandByCard). A list, not one side: a leaf can open a decision that has its own
   * planner (the Corp's leaf prices the Runner reply), and an outer leaf still holds inside it.
   */
  readonly leaves: readonly { side: SideCode; plan: Plan }[];
  /** The deck's average card is being worked out (handValues.ts drawWorth): no card plans, no rig pricing inside. */
  readonly averaging: boolean;
  /**
   * A deck card's played worth is being priced on the decision's root (handValues.ts priceAtRoot): what it asks for
   * is priced per board, not from the root's prices.
   */
  readonly pricingRootDeck: boolean;
  /** The tag clock is pricing the rig: tags at the flat rate inside (evaluate.ts tagLossPerTurn). */
  readonly pricingTagLoss: boolean;
  /** Ice is being priced against the rig: run odds are the flat guesses inside (effectValues.ts). */
  readonly pricingIce: boolean;
  /** A hold count is open (corp/hold.ts holdRunnerTurn): the rez budget inside keeps its stop order (iceValues.ts). */
  readonly countingHold: boolean;
  /** A card's plan is being priced (cardPlans.ts handPlanWorth): no plan inside a plan. */
  readonly planning: boolean;
  /** The planner's per-decision seed for its playouts (turnPlanner.ts), or null. */
  readonly decisionSeed: number | null;
  /** A breaker is priced by the rig it joins (handValues.ts playedWorth): breakers inside take the rule-based worth. */
  readonly pricingBreaker: boolean;
  /** plan.oracle.safestRemote (oracle.ts): the Runner's next turn is being played out for the oracle: no oracle inside. */
  readonly oracleRunning: boolean;
  /**
   * Stage 0 arm O (measurement, branch ai-tree-stage0): the imagined Runner's own decision inside a Corp reply sample,
   * by the sample's index, else null (imaginedDecision sets it). Read by turnPlanner.ts decisionSeedFor and runnerReply.ts
   * dealFor (the salt: its deals are not the real Runner's next ones). In no key: a value read under it is a top-level
   * Runner decision's on the same board, and the salted seed is the frame's decisionSeed (context key).
   */
  readonly imagined: number | null;
  /**
   * The diagnostics sink a measurement script or test installed (diagnostics.ts), or null in play. Written only through
   * diagnostics.ts; no decision reads it, and it is in no key.
   */
  readonly diagnostics: Diagnostics | null;
  /** How many withPricing scopes this frame is inside (0: a top-level frame, installTop's): read by installTop only. */
  readonly depth: number;
}

/**
 * Test-only checks on frames (on in the test runs, tests/setup.ts; off in play): with `on`, every frame made is frozen
 * (shallow: the frame, its known record, its leaves list and its anchor), and every Set it holds throws on a write
 * (Object.freeze does not stop Set.add). A frame is never written either way; this makes a write fail loudly.
 */
export const frameChecks = { on: false };

/** A Set that throws on every write once made (frameChecks), so a frame's set can't be changed in place. */
export function valueSet(ids: Iterable<string>): ReadonlySet<string> {
  const set = new Set(ids);
  return frameChecks.on ? sealed(set) : set;
}
const refuse = () => {
  throw new TypeError('a pricing frame is never written: make a new frame (withPricing)');
};
/** `set`, throwing on every write from now on (the top-level frame's empty set always: it is made before the checks go on). */
function sealed<S extends ReadonlySet<string> | null>(set: S): S {
  if (!set || Object.isFrozen(set)) return set;
  for (const name of ['add', 'delete', 'clear']) Object.defineProperty(set, name, { value: refuse });
  return Object.freeze(set);
}
function checked(f: Pricing): Pricing {
  sealed(f.known.corp);
  sealed(f.known.runner);
  Object.freeze(f.known);
  Object.freeze(f.leaves);
  if (f.anchor) Object.freeze(f.anchor);
  return Object.freeze(f);
}

/**
 * The tables the process plays with, by role (part1-brief.md 2.2). In play (the site, the worker, tests, ordinary
 * batches) each side's active and published table is its shipped one (params.ts PLAY_TABLES, part 7) and `none` is
 * round-0. Set only by setTables (training) and withParams (tests: one table for every role).
 *   active    a side pricing its own outcomes in its own decision
 *   published a side modelled inside the other side's decision (the reply, the rez model, prompt answers)
 *   none      the top frame's: read outside any decision (round-0 in play; NO_TABLE in training, which throws)
 */
export interface Tables {
  readonly active: Readonly<Record<SideCode, Table>>;
  readonly published: Readonly<Record<SideCode, Table>>;
  readonly none: Table;
  /** The table a frame reads, by frame side then root side (params.ts compositeTable, review R2): tableFor's answer. */
  readonly read: Readonly<Record<SideCode, Readonly<Record<SideCode, Table>>>>;
}
/** One table for every role and `none` (withParams: tests and fitting scripts). */
const oneTable = (table: Table): Tables => ({
  active: { corp: table, runner: table },
  published: { corp: table, runner: table },
  none: table,
  read: { corp: { corp: table, runner: table }, runner: { corp: table, runner: table } },
});
/**
 * Play's tables (part 7): each side's shipped table in both its roles, `none` round-0 (a side-null read, as before
 * part 7). Active = published, so a frame's composite does not depend on the root: one per frame side, made once here.
 * With both sides at round 0 the composites are round-0 itself.
 */
function playTables(sides: Readonly<Record<SideCode, Table>>): Tables {
  const roles = { active: { ...sides }, published: { ...sides } };
  const corp = compositeTable('corp', 'corp', roles);
  const runner = compositeTable('runner', 'runner', roles);
  return { ...roles, none: ROUND_0_TABLE, read: { corp: { corp, runner: corp }, runner: { corp: runner, runner } } };
}
const PLAY = playTables(PLAY_TABLES);
/** Read outside every decision in training: a throw (part1-brief.md 2.2: a side-null read has no table to read). */
export const NO_TABLE: Table = Object.freeze({
  id: 'none',
  values: new Proxy([] as number[], {
    get(_t, key) {
      throw new Error(`a learnable setting read outside a decision in training (key ${String(key)}): price it inside asSide`);
    },
  }),
});
/** The current frame: the one module-level variable of the context. */
let current: Pricing = {
  side: null,
  rootSide: null,
  table: ROUND_0_TABLE,
  tables: PLAY,
  plan: null,
  basePlan: null,
  frozen: false,
  known: { corp: null, runner: null },
  anchor: null,
  leaves: [],
  averaging: false,
  pricingRootDeck: false,
  pricingTagLoss: false,
  pricingIce: false,
  countingHold: false,
  planning: false,
  decisionSeed: null,
  pricingBreaker: false,
  oracleRunning: false,
  imagined: null,
  diagnostics: null,
  depth: 0,
};

/** The current frame (read only: a frame is never written). */
export const pricing = (): Pricing => current;

/** A learnable setting's value in the current frame's table: `P(K.handCore)` (params.ts). The one read of a table. */
export const P = (k: number): number => current.table.values[k];

/** The roles' tables in force (read only): the current frame's. */
export const tablesInForce = (): Tables => current.tables;

/**
 * The table a frame of `side` reads inside a decision of `rootSide` (null: outside every decision, the top frame's): per entry
 * from the frame side's role, or its owner's for a one-sided entry (params.ts compositeTable, review R2).
 */
const tableFor = (side: SideCode, rootSide: SideCode | null, t: Tables = current.tables): Table => (rootSide === null ? t.none : t.read[side][rootSide]);

/**
 * The tables both sides read in the current frame's decision (each side's as tableFor gives it), for a cache whose value
 * plays both sides (oracle.ts playedOut: a Runner turn played out with a Corp answering it).
 */
export function rolesKey(): string {
  const root = current.rootSide;
  return `${root ?? '-'}:${tableFor('corp', root).id}:${tableFor('runner', root).id}`;
}

/**
 * Root frames made (asSide with no decision around it): `agent` by the agents' own entries (corpAI, runnerAI), `other`
 * by anything else (a harness's own pricing: lossLog's opening audit, alarms). A training game must make no `other`
 * (part1-brief.md 2.4, lean record): its tables would be filled from the harness's frames.
 */
export const rootFrames = { agent: 0, other: 0 };

/**
 * Sets the process's tables for training (scripts/corp-losses.ts): `none` is NO_TABLE (a side-null read throws). Only at
 * the top level, outside every scope: a frame made under the old tables would outlive the change. `null` puts play's tables back.
 */
export function setTables(next: { active: Record<SideCode, Table>; published: Record<SideCode, Table> } | null): void {
  if (current.depth !== 0 || current.side !== null) throw new Error('setTables inside a pricing scope');
  const read = (frame: SideCode) => (next ? { corp: compositeTable(frame, 'corp', next), runner: compositeTable(frame, 'runner', next) } : null);
  const corp = read('corp');
  const runner = read('runner');
  const tables: Tables = next && corp && runner ? { active: { ...next.active }, published: { ...next.published }, none: NO_TABLE, read: { corp, runner } } : PLAY;
  current = framed(current, { tables, table: tables.none }, 0);
}

/**
 * Runs `fn` in PLAY mode with `table` for every role, the top frame's included (tests and fitting scripts: red team M9),
 * or with one table per side as play ships them (part 7: `{ corp, runner }`, active = published, side-null reads
 * round-0), then puts the tables back. Only at the top level.
 */
export function withParams<T>(table: Table | Readonly<Record<SideCode, Table>>, fn: () => T): T {
  if (current.depth !== 0 || current.side !== null) throw new Error('withParams inside a pricing scope');
  const was = current;
  const tables = 'values' in table ? oneTable(table) : playTables(table);
  current = framed(current, { tables, table: tables.none }, 0);
  try {
    return fn();
  } finally {
    current = framed(current, { tables: was.tables, table: was.table }, 0);
  }
}

/** Training mode is on (setTables with tables): `none` is NO_TABLE. The harness's lean record reads it (lossLog.ts). */
export const inTraining = (): boolean => current.tables.none === NO_TABLE;

/**
 * A harness's own read of a price outside every decision (lossLog's steal fields, alarms' open-target cost), in an
 * explicit round-0 play frame (part1-brief.md 2.4, lean record): never a side-null read of a training table, and not
 * counted in rootFrames (it is named, and keyed by round-0's id, so it fills no trained table's cache). Where every role
 * already reads round-0 it opens no frame. Only at the top level.
 */
export function roundZeroRead<T>(fn: () => T): T {
  // No frame only when every role already reads round-0 (play before part 7); with the shipped per-side tables a frame
  // inside fn would read their composites (part 7 review R1), so it gets the explicit round-0 frame
  if (allRoundZero(current)) return fn();
  const other = rootFrames.other;
  try {
    return withParams(ROUND_0_TABLE, fn);
  } finally {
    rootFrames.other = other;
  }
}

/** Every table `frame` can read is round-0's: its own, `none`, and each role's and composite's per side. */
function allRoundZero(frame: Pricing): boolean {
  const t = frame.tables;
  const sides = (r: Readonly<Record<SideCode, Table>>) => r.corp === ROUND_0_TABLE && r.runner === ROUND_0_TABLE;
  return frame.table === ROUND_0_TABLE && t.none === ROUND_0_TABLE && sides(t.active) && sides(t.published) && sides(t.read.corp) && sides(t.read.runner);
}

/** The plan in force: the deciding side's, or tuning.plan outside a decision. Every switch read goes through here. */
export const plan = (): Plan => current.plan ?? tuning.plan;

/** `was` with `patch` laid over it, as a new frame at `depth`; `was` itself when the patch changes nothing. */
function framed(was: Pricing, patch: Partial<Pricing>, depth: number): Pricing {
  let same = true;
  for (const key in patch) {
    if (!Object.is((was as unknown as Record<string, unknown>)[key], (patch as Record<string, unknown>)[key])) {
      same = false;
      break;
    }
  }
  if (same) return was;
  const f: Pricing = { ...was, ...patch, depth };
  return frameChecks.on ? checked(f) : f;
}

/** Runs `fn` in a new frame: the current one with the fields in `patch` set. The old frame is current again afterwards (thrown or not). */
export function withPricing<T>(patch: Partial<Pricing>, fn: () => T): T {
  const was = current;
  const next = framed(was, patch, was.depth + 1);
  // A patch that changes nothing makes no frame (diagnostics.ts unsunk outside a sink, an asSide of the side deciding)
  if (next === was) return fn();
  current = next;
  try {
    return fn();
  } finally {
    // A table is never written (red team M3): under the checks, a frame that switched tables finds it as it was made
    if (frameChecks.on && next.table !== was.table) checkTable(next.table);
    current = was;
  }
}

/** Throws if a table's values no longer hash to its id (a write in place: params.ts makeTable makes a new table). */
function checkTable(t: Table): void {
  if (t === NO_TABLE) return;
  if (!t.id.endsWith(`.${hashValues(t.values)}`)) throw new TypeError(`table ${t.id} was written in place: make a new table (params.ts makeTable)`);
}

/**
 * A top-level frame for the rest of the run (a measurement script's setup: diagnostics.ts installDiagnostics). Throws
 * inside a withPricing scope: a frame set there would outlive its scope.
 */
export function installTop(patch: Partial<Pricing>): void {
  if (current.depth !== 0) throw new Error('installTop inside a pricing scope: use withPricing');
  current = framed(current, patch, 0);
}

/**
 * Runs `fn` as `side`'s decision: side set and its plan (tuning.plan with
 * sideOff[side] off). Nested calls build on the outermost decision's base
 * plan (the frame's basePlan), so the Corp's Runner reply plays the Runner with the Runner's own plan.
 */
export function asSide<T>(side: SideCode, fn: () => T): T {
  const rootSide = current.rootSide ?? side;
  const table = tableFor(side, rootSide);
  if (current.side === side) return current.table === table ? fn() : withPricing({ table }, fn);
  if (current.rootSide === null) rootFrames.other++;
  const base = current.basePlan ?? plan();
  return withPricing({ side, plan: sideOff[side].length ? planWith(base, sideOff[side]) : base, basePlan: base, rootSide, table }, fn);
}

/**
 * Stage 0 arm O (measurement, ai-tree-stage0): `fn` as the imagined Runner's decision `k` inside a Corp reply sample, in a
 * top-level decision's frame: no side, root, plan, leaves, decision seed or known hands, every pricing flag off, the
 * top frame's table, so the agent's own entry (agentDecision) opens it as a Runner-rooted decision (its own table,
 * plan, anchor, R-270 meter) and nothing of the Corp's frozen look-ahead frame reaches it. Kept: the tables, the
 * diagnostics sink and the anchor (inDecision makes the Runner's own; a null one would restart the outer decision's
 * board count, boards.ts boardsTop).
 */
export function imaginedDecision<T>(k: number, fn: () => T): T {
  return withPricing(
    {
      side: null,
      rootSide: null,
      table: current.tables.none,
      plan: null,
      basePlan: null,
      frozen: false,
      known: NO_KNOWN,
      leaves: [],
      averaging: false,
      pricingRootDeck: false,
      pricingTagLoss: false,
      pricingIce: false,
      countingHold: false,
      planning: false,
      decisionSeed: null,
      pricingBreaker: false,
      oracleRunning: false,
      imagined: k,
    },
    fn,
  );
}
const NO_KNOWN = { corp: null, runner: null };

/** An agent's own decision (corpAI, runnerAI entries): asSide, counted as the agent's root frame when it is one. */
export function agentDecision<T>(side: SideCode, fn: () => T): T {
  if (current.rootSide === null && current.side !== side) {
    rootFrames.agent++;
    rootFrames.other--; // asSide counts it as other
  }
  return asSide(side, fn);
}

/**
 * `side`'s choice modelled inside the current decision (red team S1): a table-only frame, reading `side`'s table as the
 * decision's root sees it (tableFor: `published[side]` when `side` is not the root's, `active[side]` when it is, a
 * one-sided entry from its owner's role) and changing
 * nothing else (side, plan, keys other than the table's id). prompts.ts answerPrompt applies it to every answer (the
 * Runner answering the Corp's prompt in a Runner decision, Wildcat Strike; the Corp's incomeLine answering the Runner's).
 * Outside a decision it makes no frame. In play it makes one only when the two sides' shipped tables differ.
 */
export function modelling<T>(side: SideCode, fn: () => T): T {
  const rootSide = current.rootSide;
  if (rootSide === null) return fn();
  const table = tableFor(side, rootSide);
  return current.table === table ? fn() : withPricing({ table }, fn);
}

/**
 * A planner leaf prices `side`'s hand card by card here (handValues.ts handByCard). It holds on the plan the leaf
 * is priced with and, when that is the base plan (no sideOff for the side), on every plan built from the base inside it.
 */
export function leafHandByCard(side: SideCode): boolean {
  const c = current;
  if (c.leaves.length === 0) return false;
  const now = plan();
  return c.leaves.some(l => l.side === side && (l.plan === now || l.plan === c.basePlan));
}

/** The side whose decision is being made (asSide), or null outside one. */
export const actingSide = (): SideCode | null => current.side;

/**
 * Whether the frame is the Runner's decision. The Runner is frozen and keeps the reads it had when the
 * Corp's support-build switches were folded: the Corp's own pieces it read off (sideOff.runner then: hqExposure,
 * assetRootOpen, iceCounters, archivesFound, hqSlotDensity, orderPriced) stay off in its frames, and build 2's shared
 * reads it read on (the iced asset risk, its root-card place) stay on in its frames only. The one place for that split;
 * the Runner's re-decision when it is unfrozen removes it.
 */
export const runnerFrame = (): boolean => current.side === 'runner';

/**
 * The frame's value-relevant fields as strings, for caches: the one owner of "the part of the context a value reads".
 * Worked out once per frame (a frame is never written) and kept in a WeakMap, not on
 * the frame.
 *   pricing  the side, its plan (named by its side: the switches themselves are the same for every position in a run),
 *            the leaves and the guards: valueModel memo and clickWorth's map
 *   deck     pricing less the breaker guard, for the deck averages (handValues.ts): worked out under averaging, it is
 *            never read
 *   context  the fields a value can read that `pricing` leaves out, for the value maps keyed by the position itself (F3:
 *            handValues.ts drawWorth and clickWorth): frozen, both sides' known hands, the anchor (its root by
 *            valueModel positionSerial, the anchor's serial), the decision seed
 * tests/valueB1Keys.test.ts pins that a frame differing in any field has other keys, or the field is on its not-read list.
 */
export interface FrameKeys {
  readonly pricing: string;
  readonly deck: string;
  readonly context: string;
}
const keysOf = new WeakMap<Pricing, FrameKeys>();
export function frameKeys(): FrameKeys {
  const c = current;
  let k = keysOf.get(c);
  if (!k) keysOf.set(c, (k = buildKeys(c)));
  return k;
}
function buildKeys(c: Pricing): FrameKeys {
  // c is the current frame (frameKeys): leafHandByCard reads it
  const planSide = c.side && sideOff[c.side].length ? c.side : '';
  const head = [
    c.table.id,
    planSide,
    c.side ?? '',
    leafHandByCard('corp') ? 'lc' : '',
    leafHandByCard('runner') ? 'lr' : '',
    c.averaging ? 'a' : '',
    c.pricingRootDeck ? 'd' : '',
    c.pricingTagLoss ? 't' : '',
    c.pricingIce ? 'i' : '',
    c.countingHold ? 'k' : '',
    c.planning ? 'c' : '',
    c.oracleRunning ? 'o' : '',
  ].join(':');
  const pricingKey = `${head}:${c.pricingBreaker && !c.averaging ? 'b' : ''}`;
  const hand = (s: ReadonlySet<string> | null) => (s ? [...s].join(',') : '-');
  const a = c.anchor;
  if (a?.root && a.serial === undefined) throw new Error('an anchor with a root is made by handValues.ts anchorAt (its serial)');
  const root = a?.root ? `o${a.serial}` : '';
  const context = `${c.frozen ? 'f' : ''}|${hand(c.known.corp)}|${hand(c.known.runner)}|${a ? `${a.id}:${a.credits}:${a.side ?? ''}:${root}` : ''}|${c.decisionSeed ?? ''}`;
  return { pricing: pricingKey, deck: `${head}:`, context };
}
