import { GameAction, GameState, SideCode, activePrompt, cardDef, createRng, findCardAnywhere, maxHandSize, nextInt } from '../core';
import { profileOf } from './cardProfiles';
import { ScoredAction } from './agent';
import { evalCalls, evaluate } from './evaluate';
import { walkWork } from './walk/traversal';
import { RunnerMemory, runClick } from './runs';
import { turnSeed } from './threatModel';
import { type Plan, frameChecks, plan, pricing, withPricing } from './pricing';
import { note, tally, unsunk } from './diagnostics';
import { noteSwallowed } from './stepCounts';
import { builtBoard } from './boards';
import { certainHandCards } from '../core/engine/helpers';
import { type ReplyBudget, type ReplyCall, type ReplyLine, type ReplyResult, STAGE0, STAGE0_WIDE_K, type Stage0Budget, corpKnownRdSlots, decisionBudget, guessHidden, guessRunnerView, runnerReply, sampledReply, stage0Opens, stage0Stats, teacherArm } from './runnerReply';
import { corpSeenGrip, plannerCandidates } from './oracle';
import { fingerprint, freezeAsked } from './valueModel';
import { arrivalHow, seenArrivals } from './prompts';
import { withKnownCards } from './handValues';
import { encodeLine, encodeSnapshot } from './teacherNet/encode';
import { snapshot } from './teacherNet/snapshot';
import { teacherNetScores } from './teacherNet/net';

/**
 * The whole-turn planner for Normal (Jeff's rule; plan.turnPlanner).
 * One action at a time can't price a hand or a click: the worth of a click
 * is what the rest of the turn does with it. So for each main-phase action,
 * the planner plays the AI's few best candidates through to the end of the
 * turn (the rest chosen by the rule-based AI, one step at a time) and picks
 * the candidate whose turn ends best. At the end of the turn the clicks are
 * gone and the hand is worth what each card will do on a later turn
 * (the cards-in-hand values of handValues.ts).
 *
 * It never peeks: a card drawn in a playout stays unseen (worth the deck
 * average), and a run is not played out (that would reveal R&D, HQ and
 * facedown cards). A run in a playout spends its click and adds the run's
 * expected worth (the Runner's runOutcome, its line's end board), once a playout.
 */

export const PLANNER = {
  /** Candidates played out to the end of the turn. */
  candidates: 4,
  /** Steps in one playout (a safety net: a turn has at most 4 clicks and a few free actions). */
  maxSteps: 12,
  /**
   * The work cap on one look-ahead decision, per side, in decisionWork's unit, a structural bound on runaways
   * (docs/ai-priced-quantities.md): the p99 over that side's look-ahead decisions counted by the meter, rounded up,
   * touching about 1% of them. The Corp's is the reply budget's `over` (Jeff's ruling; changes go through the Corp
   * coordinator). The Runner's (R-270) stops its playouts: a line stopped is not eligible (planTurn). It is 8,000, not
   * the rule's 6,000 (round 0 p99 5,663, lockstep of the whole pool): R-D's ruling, the smallest cap that keeps the
   * capped share of Runner main decisions under the kept Runner table at most 2% of the pool (0.68%) and 10% of any one
   * deck (Topan "They Are Huge With It" 9.01%; 11.24% at 6,000); about the round 0 p99.3 (runner-rework/r270/sizing.md).
   */
  workCap: { corp: 85000, runner: 8000 } as Record<SideCode, number>,
};

/**
 * Over `side`'s work cap (PLANNER.workCap): the one test of the cap, read by the Corp's reply budget (its `over`,
 * runnerReply.ts replyBudget, which may be built with another cap) and the Runner's playout stop (planTurn).
 */
export const overWorkCap = (side: SideCode, work: number, cap = PLANNER.workCap[side]): boolean => work >= cap;

/**
 * The work meter's unit, 10 x evaluate entries + walk questions + end-board worth computes / 3 (evaluate.ts evalCalls,
 * walk/traversal.ts walkWork). Round weights that rank decisions as their ms do, a guard's unit, not a fitted value. Counts, never ms, so a decision plays the
 * same on every machine.
 */
export const WORK_UNIT = { evaluate: 10, question: 1, worth: 1 / 3 };
// Counted in thirds of a unit (each weight a whole number of thirds), so a difference is exact whatever the counters'
// totals: a float sum with worth / 3 rounds by the totals, and the same work read differently after another game
const THIRDS = 3;
const IN_THIRDS = { evaluate: THIRDS * WORK_UNIT.evaluate, question: THIRDS * WORK_UNIT.question, worth: THIRDS * WORK_UNIT.worth };
const workNow = (): number => IN_THIRDS.evaluate * evalCalls.n + IN_THIRDS.question * walkWork.q + IN_THIRDS.worth * walkWork.w;
/**
 * The work meter of one look-ahead decision (the Corp's, and the Runner's since R-270): the work counted since it was opened, read as a difference of the
 * always-on counters (so a planner nested in the frame, plan.oracle.safestRemote's playout, adds to it and opens nothing).
 * The one reader of the counters; the reply budget reads it through replyRounds.
 */
export function decisionWork(): () => number {
  const from = workNow();
  return () => (workNow() - from) / THIRDS;
}

/**
 * How a playout continues after its first action. 'rule': the rule-based ranking's best each step. 'hold'
 * (spec-search S1, measurement only): the same, but no agenda is installed from HQ this turn. 'finish' (spec-search S1): an agenda
 * score (rule 7.1.1, 1.17.3a) and then an advance on an installed agenda (rules 1.18.1, 5.2.6a) are taken before
 * anything else the ranking allows, the rule ranking for the rest.
 */
export type LineMode = 'rule' | 'hold' | 'finish';

/** One continuation of a candidate: its value (null: the first action failed) and whether its line differs from the rule line. */
export interface SearchLine { mode: LineMode; value: number | null; distinct: boolean }

/** Spec-search S1: one Corp planner decision, the candidate the planner picked and every candidate's continuations. */
export interface SearchRow {
  /** 'installed': an agenda installed and unscored; 'hq': agenda(s) in HQ only; 'neither' */
  kind: 'installed' | 'hq' | 'neither';
  /** state.turnNumber (one a round: the Corp turn number) */
  turn: number;
  clicks: number;
  credits: number;
  /** The pick's value as the planner scored it, and the pick's index in `candidates` */
  chosen: number;
  pick: number;
  candidates: { type: string; agenda: boolean; lines: SearchLine[]; resample: number | null }[];
  /** Time of the decision as played (playouts and their replies), and the replies' share of it */
  ms: number;
  replyMs: number;
  /** Time of the measurement's extra lines (not part of play) */
  extraMs: number;
}

/** Time spent in the Runner reply (ms, process total): S1's time split. */
export const searchClock = { replyMs: 0 };

export interface PlannerAI {
  /** Main-phase actions, best first (the rule-based ranking). */
  rank(state: GameState): ScoredAction[];
  /** Any other decision in a playout (a prompt an operation raises). */
  answer(state: GameState): GameAction;
  /**
   * Reader 4: the run asked from `state`, its worth and the board the rest of the turn plays on (its end
   * put on `onto`: a run event's board after the card), each quantity priced once; null when the walk refuses (the run is
   * not played). Undefined for the Corp.
   */
  runOutcome?(state: GameState, serverId: string, sourceCode?: string, onto?: GameState): { worth: number; after: GameState } | null;
  /** The opponent's next turn played out from the end of this one, scored by `leaf` (plan.runnerReply, Corp): `call`'s samples (the budget's asks). */
  reply?(state: GameState, leaf: (state: GameState) => number, call?: ReplyCall): ReplyResult;
  /** The rest of this AI's last plan (one per agent, so a new game or a reloaded one starts without it). */
  memory?: PlanMemory;
  /** The cards the deciding Runner has accessed (runnerDecisionView keeps them as seen; ai-honest-runner-view). */
  known?: RunnerMemory;
  /**
   * The Corp's candidates the planner plays out, from the order (corp/candidates.ts plannerIntake,
   * passed in by corpAI.ts so that this file reads no Corp owner). Without it (the Runner): its ranking's first few.
   */
  intake?(open: ScoredAction[], k: number): { picked: ScoredAction[]; slots: Map<ScoredAction, 'agenda' | 'build' | 'support' | 'remote' | 'econ'> };
  /**
   * The Corp: a fresh Corp line for one playout (corp/core.ts playoutLine, passed in by
   * corpAI.ts): its own copy of the held two-turn line, the order read with it, and Q4/Q5 at each later main-phase step.
   */
  line?(): { rank(state: GameState): ScoredAction[]; first(state: GameState, action: GameAction): void; step(state: GameState, pick: GameAction | null): GameAction | null; held?(): ReplyCall['held'] };
}

/** The rest of the last plan: followed while the game goes as the plan expected. */
export interface PlanMemory {
  line: Line;
  /** The support plays (playKey) the order marked at the decision that made the line (RD1 reads it); undefined before the first plan. */
  seen?: ReadonlySet<string>;
}

/** A play as RD1 tells support plays apart: its type and card (a target or server left out). */
const playKey = (a: GameAction) => `${a.type}:${(a as { cardInstanceId?: string }).cardInstanceId ?? ''}`;

export const plannerOn = (side: SideCode): boolean => !!plan().turnPlanner?.[side];

/**
 * The seed of the decision being planned (game, turn and clicks left: threatModel.ts turnSeed mixed with
 * the clicks), or null outside one. Every candidate of one decision is dealt from it, so they see the same deals; the
 * next decision of the turn gets a fresh one (a seed per turn would let one bad deal steer every decision of the turn).
 */
export const currentDecisionSeed = (): number | null => pricing().decisionSeed;


const clicksOf = (state: GameState, side: SideCode) => (side === 'corp' ? state.corp.clicks : state.runner.clicks);

/** A playout's main-phase actions after the first, each with the position it was chosen in. */
/**
 * `from` (measurement): 'rule' when the step is the rule continuation's own pick, 'line' when the Corp's held two-turn
 * line (Q4/Q5, corpLine.step) played another.
 */
export type Line = { key: string; action: GameAction; from?: 'rule' | 'line' }[];

/**
 * Stage 0 arm T (measurement, ai-tree-stage0): a candidate's other turn ending. `rule` is the candidate's rule line;
 * `at` is set to the step that varied (null: the line found no click with a choice of another kind, and is dropped).
 */
export interface Variant {
  rule: Line;
  at: number | null;
  done: boolean;
}

/** An action's kind for arm T: its type, and for an install its card type and server (a new remote is one kind). */
function actionKind(state: GameState, action: GameAction): string {
  if (action.type !== 'INSTALL_CARD') return action.type;
  const card = findCardAnywhere(state, action.cardInstanceId);
  return `${action.type}:${card ? cardDef(card).type_code : '?'}:${action.asNewRemote ? 'new' : (action.targetServerId ?? '?')}`;
}

/**
 * Arm T's step: at the variant line's main step `line.length` (the rule line's step of the same index, on the same
 * board until the line varies), the order's best open action of a kind other than the rule's pick; undefined to play
 * the rule's (no such action here, or the line already varied or left the rule line's boards). `allowed`: the rule
 * line's own test of an open action at this step (playLine), so a variant never plays a step the rule line excludes.
 */
function variantStep(now: GameState, side: SideCode, ranked: ScoredAction[], allowed: (r: ScoredAction) => boolean, line: Line, v: Variant): GameAction | undefined {
  if (v.done) return undefined;
  const rule = v.rule[line.length];
  if (!rule || rule.key !== positionKey(now, side)) {
    v.done = true;
    return undefined;
  }
  const kind = actionKind(now, rule.action);
  const alt = ranked.find(r => allowed(r) && actionKind(now, r.action) !== kind);
  if (!alt) return undefined;
  v.done = true;
  v.at = line.length;
  const t = alt.action.type;
  stage0Stats[t === 'INSTALL_CARD' ? 'variantInstall' : t === 'GAIN_CREDIT' ? 'variantCredit' : t === 'DRAW_CARD' ? 'variantDraw' : t === 'ADVANCE_CARD' ? 'variantAdvance' : t === 'PLAY_OPERATION_OR_EVENT' ? 'variantOperation' : 'variantOther']++;
  return alt.action;
}

/** A position as the planner tells them apart: the turn, clicks, credits and the cards in hand and play (exported for tests/positionKey.test.ts). */
export function positionKey(state: GameState, side: SideCode): string {
  const p = side === 'corp' ? state.corp : state.runner;
  const hand = side === 'corp' ? state.corp.hq : state.runner.grip;
  const board =
    side === 'corp'
      ? Object.values(state.corp.servers).map(s => s.id + ':' + [...s.ice, ...s.root].map(c => c.instanceId + (c.isRezzed ? 'r' : '') + (c.advancementCounters ?? 0)).join(','))
      : [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources].map(c => c.instanceId);
  const key = `${state.id}|${state.turnNumber}|${p.clicks}|${p.credits}|${hand.map(c => c.instanceId).join(',')}|${board.join(';')}|${state.corp.score}|${state.runner.score}`;
  if (side === 'corp') return key;
  // The Runner's plan is followed only from the position it planned, and a
  // run's worth now reads the tags, the rig's counters, the Corp's credits and the ice with its rez state (the walk's
  // inputs), so they are in the Runner's key; the Corp's key leaves them out
  const counters = [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources].map(c => Object.entries(c.tokens ?? {}).filter(([, n]) => n).map(([t, n]) => `${t}${n}`).join('.'));
  const ice = Object.values(state.corp.servers).map(s => s.id + ':' + s.ice.map(c => c.instanceId + (c.isRezzed ? 'r' : '')).join(','));
  return `${key}|${state.runner.tags}|${counters.join(';')}|${state.corp.credits}|${ice.join(';')}`;
}

/**
 * A replied line's end as its reply reads it (F275): the end board (object keys sorted; the log by its length, which the
 * psi bid reads; animation signals left out), the line's seen arrivals, its redeal set and its bonus.
 * The relabel: every `inst-N` in that text becomes its card's code and the count of that code's ids met before it in the
 * text (`30050#0`, `30050#1`); an id with no card in the state stays as it is. So two copies of one card swap freely:
 * Brân A on remote-3 with Brân B in HQ reads as Brân B on remote-3 with Brân A in HQ. Where a card sits is the text
 * itself, not its label, so two copies in DIFFERENT places (remote-3 v remote-4, rezzed v not, other counters) never
 * collapse. Two lines with one key reach the same board (one copy for the other, or the same plays in another order),
 * and replyRounds counts them as one line. Exported for tests/replyDupes.test.ts.
 */
export function endBoardKey(state: GameState, seen: readonly string[] | undefined, redeal: ReadonlySet<string> | undefined, bonus: number): string {
  const codeOf = new Map<string, string>();
  const json = JSON.stringify([{ ...state, log: state.log.length, signals: undefined }, seen ?? null, redeal ? [...redeal].sort() : null, bonus], (_k, v: unknown) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return v;
    const o = v as Record<string, unknown>;
    if (typeof o.instanceId === 'string' && typeof o.cardCode === 'string') codeOf.set(o.instanceId, o.cardCode);
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) sorted[k] = o[k];
    return sorted;
  });
  const label = new Map<string, string>();
  const copies = new Map<string, number>();
  return json.replace(/inst-\d+/g, id => {
    let l = label.get(id);
    if (l === undefined) {
      const code = codeOf.get(id);
      // An id with no card in the state stays as it is
      if (code === undefined) return id;
      const n = copies.get(code) ?? 0;
      copies.set(code, n + 1);
      l = `${code}#${n}`;
      label.set(id, l);
    }
    return l;
  });
}

/** Plans of AIs that keep none of their own (tests). */
const sharedPlan: Record<SideCode, PlanMemory> = { corp: { line: [] }, runner: { line: [] } };

/**
 * A click for 1 credit while a click takes more from a money card (Regolith Mining License, Telework Contract):
 * the same click for fewer credits. Read by the Corp's purgePass to name its money click (F136), and by the Runner's
 * planner (the order's pick and planTurn's intake) while the L-48 debt plan.runnerDebts.dominated is on (R-184),
 * so the planner does not pick the basic click just to steer the rest of the turn.
 */
export function dominated(state: GameState, action: GameAction, ranked: ScoredAction[]): boolean {
  if (action.type !== 'GAIN_CREDIT') return false;
  return ranked.some(r => {
    if (r.score === -Infinity || r.action.type !== 'USE_ABILITY' || r.action.abilityIndex !== 0) return false;
    const card = findCardAnywhere(state, r.action.cardInstanceId);
    const profile = card && profileOf(card.cardCode);
    return !!profile && profile.every === 'click' && profile.pay > 1 && (card.tokens.credit ?? 0) > 1;
  });
}

/** Where a playout ended (the reply is sampled from it) and what it added on the way; installedAgenda: its continuation installed an agenda. */
/** What a playout hands on: its end board, bonus, and (F117 D1, the line frame) the seen arrivals the line holds at its end. */
type Ends = { state?: GameState; bonus?: number; installedAgenda?: boolean; seen?: string[]; held?: ReplyCall['held'] };
/** The line's leaf in the line frame (F117 D1): `seen` joined to the known hand, cut to the cards still in the hand it prices. */
const lineLeaf = (side: SideCode, seen: readonly string[] | undefined) => (s: GameState) => withKnownCards(side, inHand(s, side, seen ?? []), () => leafValue(s, side));
const inHand = (s: GameState, side: SideCode, ids: readonly string[]) => {
  if (!ids.length) return ids;
  const held = new Set((side === 'corp' ? s.corp.hq : s.runner.grip).map(c => c.instanceId));
  return ids.filter(id => held.has(id));
};

/** An agenda from HQ installed (rule 8.5.6: into a remote root). */
const agendaInstall = (state: GameState, action: GameAction): boolean =>
  action.type === 'INSTALL_CARD' && state.corp.hq.some(c => c.instanceId === action.cardInstanceId && cardDef(c).type_code === 'agenda');

/** An installed agenda's id, when `action` advances one (rules 1.18.1, 5.2.6a). */
const advancesAgenda = (state: GameState, action: GameAction): boolean => {
  if (action.type !== 'ADVANCE_CARD') return false;
  const card = findCardAnywhere(state, action.cardInstanceId);
  return !!card && cardDef(card).type_code === 'agenda';
};

/** The first action the 'finish' line takes, if any: a score, else an advance on an installed agenda, best-ranked first. */
function finishStep(state: GameState, ranked: ScoredAction[]): ScoredAction | undefined {
  const open = ranked.filter(r => r.score > -Infinity);
  return open.find(r => r.action.type === 'SCORE_AGENDA') ?? open.find(r => advancesAgenda(state, r.action));
}

/**
 * Plays `side`'s turn on from `state` after `first`, and returns how good the end of the turn is. `mode` (LineMode):
 * how the continuation picks its actions ('hold': it installs no agenda from HQ this turn). The reply, if any, is one
 * call with its default samples (planTurn's own lines take theirs from the decision's budget instead, replyRounds).
 */
export function playout(start: GameState, side: SideCode, first: GameAction, ai: PlannerAI, line: Line = [], ends?: Ends, mode: LineMode = 'rule'): number {
  const played = playLine(start, side, first, ai, line, ends, mode);
  if (!played) return -Infinity;
  const { state, bonus, leaf } = played;
  if (ai.reply && !state.winner) {
    const t = performance.now();
    const replied = ai.reply(state, leaf).mean;
    searchClock.replyMs += performance.now() - t;
    return replied + bonus;
  }
  return leaf(state) + bonus;
}

/** A line played to the end of the turn, before its reply: its end, what it added on the way and its leaf; null when its first action failed. */
type Played = { state: GameState; bonus: number; leaf: (state: GameState) => number } | null;

/**
 * playout's line: `side`'s turn played on from `start` after `first`, up to (not including) the reply. `stop`: the
 * decision's work cap (the Runner's, R-270), asked after every step: once true the line stops and is null, as a line whose
 * first action failed (not eligible), so a pick is never read off a line cut short.
 */
function playLine(start: GameState, side: SideCode, first: GameAction, ai: PlannerAI, line: Line, ends: Ends | undefined, mode: LineMode, stop?: () => boolean, variant?: Variant): Played {
  const hold = mode === 'hold';
  // A1: the Corp's own held line for this playout, on the rule line only ('hold' and 'finish' are S1's measurement as it was)
  const corpLine = side === 'corp' && mode === 'rule' ? ai.line?.() : undefined;
  let bonus = 0;
  let ran = false;
  // R-179: a second run begun on the line (`again`: a run event's play, or its server prompt's answer) is not
  // played; the line goes back to the board before the row that led to it (`pick`: board, ranking, seen arrivals), drops
  // that row (`skip`) and takes the next row of the board's ranking (`back`)
  let again = false;
  let pick: { board: GameState; ranked: ScoredAction[]; action: GameAction; seen: string[] } | undefined;
  let skip: { board: GameState; ranked: ScoredAction[]; dropped: Set<GameAction> } | undefined;
  /** The position before the last main-phase action, and the card it used: where a run event's run is priced from. */
  let mainBefore = start;
  let mainCard: string | undefined;
  const cardOf = (state: GameState, action: GameAction) => ('cardInstanceId' in action && action.cardInstanceId ? findCardAnywhere(state, action.cardInstanceId)?.cardCode : undefined);
  /**
   * A run a card starts (Tailgate, Kompromat, Clean Getaway, Red Team) is priced like a plain run, with the card's
   * riders, instead of ending the playout at the run's start with the card's cost paid and nothing for the run.
   */
  const runStarted = (after: GameState): GameState | null => {
    if (ran && ai.runOutcome && after.activeRun) again = true;
    if (ran || !ai.runOutcome || !after.activeRun) return null;
    ran = true;
    // The line's worth charges the run's own click, as a plain run's (below); the card's cost (its clicks, Eru's tag) is on
    // the board the play left (R-190/R-189: no card option charges a click), so the one
    // click is given back, the play's other clicks are the board's
    const out = ai.runOutcome(mainBefore, after.activeRun.server, mainCard, after);
    if (out === null) return null;
    bonus += out.worth + runClick(mainBefore);
    return out.after;
  };
  const step = (state: GameState, action: GameAction): GameState | null => {
    if (action.type === 'INITIATE_RUN') {
      // Not played out: the run's click spent, its expected worth (net of its credits) added
      if (ran || !ai.runOutcome) return null;
      ran = true;
      const out = ai.runOutcome(state, action.targetServerId);
      if (out === null) return null;
      bonus += out.worth + runClick(state); // the run's own click is the plan's; the line's later clicks are in both (S8)
      return out.after;
    }
    if (!activePrompt(state)) {
      mainBefore = state;
      mainCard = cardOf(state, action);
    }
    try {
      const after = builtBoard(state, action);
      if (side === 'runner' && !state.activeRun && after.activeRun) return runStarted(after);
      return after;
    } catch (e) {
      noteSwallowed(e, 'planner step');
      return null;
    }
  };
  // F117, the line frame: the seen arrivals the line holds (named by a search of the side's own deck, known at the
  // decision's root, or from a public or own-known zone), cut to the cards still in the hand after each step; the line's
  // prompt answers and its leaf are priced with them known, never its rankings (the line frame stays off the
  // rankings). A look inside the playout makes nothing seen (the same card in every deal only)
  let seen: string[] = [];
  const how = arrivalHow(start, side, false);
  const advance = (state: GameState, action: GameAction): GameState | null => {
    const next = step(state, action);
    if (next) seen = inHand(next, side, [...new Set([...seen, ...seenArrivals(state, action, next, side, how)])]) as string[];
    return next;
  };
  const back = (): GameState | null => {
    if (!again || !pick) return null;
    again = false;
    if (skip?.board !== pick.board) skip = { board: pick.board, ranked: pick.ranked, dropped: new Set() };
    skip.dropped.add(pick.action);
    seen = pick.seen;
    return pick.board;
  };
  corpLine?.first(start, first);
  const opened = advance(start, first);
  if (!opened) return null;
  let state: GameState = opened;
  for (let i = 0; i < PLANNER.maxSteps && !state.winner; i++) {
    if (stop?.()) return null;
    if (state.activePlayer !== side || state.activeRun) break;
    if (activePrompt(state)) {
      let answer: GameAction | undefined;
      const asked = state;
      try {
        answer = withKnownCards(side, seen, () => ai.answer(asked));
      } catch (e) {
        noteSwallowed(e, 'planner answer');
        break;
      }
      if (!answer) break;
      const next = advance(state, answer) || back();
      if (!next) break;
      state = next;
      continue;
    }
    // Out of clicks, the turn can still score an agenda the last click finished: scoring costs no click (rule 7.1.1)
    const outOfClicks = clicksOf(state, side) <= 0;
    if (outOfClicks && !(side === 'corp')) break;
    const now = state;
    const dropped = skip?.board === now ? skip : undefined;
    const ranked = dropped ? dropped.ranked : corpLine ? corpLine.rank(now) : ai.rank(now);
    // A3 (the dominated credit click): the Runner's order only, while the L-48 debt plan.runnerDebts.dominated is on (R-184)
    const allowed = (r: ScoredAction) => r.score > -Infinity && r.action.type !== 'END_TURN' && (!outOfClicks || r.action.type === 'SCORE_AGENDA') && !(ran && r.action.type === 'INITIATE_RUN') && !dropped?.dropped.has(r.action) && !(side === 'runner' && plan().runnerDebts.dominated && dominated(now, r.action, ranked)) && !(hold && agendaInstall(now, r.action));
    const ruled = ranked.find(allowed);
    const finish = mode === 'finish' && side === 'corp' ? finishStep(now, ranked) : undefined;
    const best = finish && (!outOfClicks || finish.action.type === 'SCORE_AGENDA') ? finish : ruled;
    // Stage 0 arm T: a variant line's first later click with a choice of another kind plays that choice, a new step
    // the held line only catches up with (as a first action); every other click is the rule's
    const alt = variant && !outOfClicks ? variantStep(now, side, ranked, allowed, line, variant) : undefined;
    if (alt) corpLine?.first(now, alt);
    // A1: with clicks left, Q4/Q5 on the order's pick (a score first; the line's step, or the pick as picked)
    const played = alt ?? (corpLine && !outOfClicks ? corpLine.step(now, best?.action ?? null) : best?.action);
    if (!played) break;
    if (ends && agendaInstall(now, played)) ends.installedAgenda = true;
    if (!ran) line.push({ key: positionKey(state, side), action: played, from: played === best?.action ? 'rule' : 'line' }); // after a run the position can't be foreseen
    pick = { board: now, ranked, action: played, seen };
    const next = advance(state, played) || back();
    if (!next) break;
    state = next;
  }
  if (stop?.()) return null;
  if (!state.winner) {
    const at = state;
    state = withKnownCards(side, seen, () => discardStep(at, side, ai));
    seen = inHand(state, side, seen) as string[];
  }
  const leaf = lineLeaf(side, seen);
  if (ends) {
    ends.state = state;
    ends.bonus = bonus;
    ends.seen = seen;
    ends.held = corpLine?.held?.() ?? null;
  }
  return { state, bonus, leaf };
}

/**
 * The Runner reply of the decision's lines, as its budget allots it. A line is added as soon as it is
 * played, and the budget is asked straight away (`open`: more lines may come), so one round plays each line's
 * samples right after its playout; once every line is in, the budget is asked again until
 * it is done. Each ask sees every added line's samples so far (the bonus left out); an ask of 0 samples is not played,
 * and a call that plays nothing ends that drain. A line the budget gave none keeps n 0. Exported for
 * tests/replyBudget.test.ts.
 */
export function replyRounds(ai: PlannerAI, budget: ReplyBudget, meter: () => number = () => 0) {
  const lines: { state: GameState; leaf: (state: GameState) => number; redeal?: ReadonlySet<string>; held?: ReplyCall['held'] }[] = [];
  const acc: ReplyLine[] = [];
  // Stage 0 arms O and D: the arm's own samples (asks marked `arm`), kept apart from phase 1's
  const arm: ReplyLine[] = [];
  const byKey = new Map<string, number>();
  let spent = 0;
  // The budget's cap, asked before each ask and (as the reply's stop) after every step of a sample; once
  // over, it stays over
  let capped = false;
  const stop = () => capped || (capped = !!budget.over?.(meter()));
  const drain = (open: boolean) => {
    for (;;) {
      if (stop()) return;
      const asks = budget.next(acc, spent, open, meter(), arm);
      if (!asks) return;
      let played = 0;
      for (const { line, from, count, arm: isArm } of asks) {
        if (count <= 0) continue;
        if (stop()) break;
        const t = performance.now();
        const r = ai.reply!(lines[line].state, lines[line].leaf, { range: { from, count }, redeal: lines[line].redeal, stop, ...(isArm && { arm: true, held: lines[line].held }) });
        searchClock.replyMs += performance.now() - t;
        const a = (isArm ? arm : acc)[line];
        for (const v of r.values) a.sum += v;
        a.values.push(...r.values);
        // The finished samples only (a stopped one has no value)
        a.n += r.values.length;
        a.work += r.work;
        played += r.values.length;
      }
      if (!played) return;
      spent += played;
    }
  };
  return {
    /**
     * Adds a played line (its index is its order of adding) with its bonus, and plays what the budget asks now. `key`
     * (F275, endBoardKey): a line whose key an earlier line has is that line: its index is returned, nothing is added or
     * played, so the budget's lines (phase 1's and the stage 0 arm's alike) are distinct end boards and its extras never
     * go to one board twice. `held` (stage 0 arm D) is read for play only under STAGE0.handHeld, so it is not in the key.
     */
    add(state: GameState, leaf: (state: GameState) => number, redeal?: ReadonlySet<string>, bonus = 0, key?: string, held?: ReplyCall['held']): number {
      const same = key === undefined ? undefined : byKey.get(key);
      if (same !== undefined) return same;
      if (key !== undefined) byKey.set(key, lines.length);
      lines.push({ state, leaf, redeal, held });
      let kept: number | undefined;
      const read = () => (kept ??= leaf(state));
      acc.push({ sum: 0, n: 0, values: [], work: 0, bonus, leaf: read });
      arm.push({ sum: 0, n: 0, values: [], work: 0, bonus, leaf: read });
      drain(true);
      return lines.length - 1;
    },
    /** Every line is in: plays the budget's remaining rounds, and returns each line's samples. */
    close(): ReplyLine[] {
      drain(false);
      return budget.scored ? budget.scored(acc, arm) : acc;
    },
    /** Phase 1's samples (today's one-turn reply) by line, whatever close() scored on (the teacher logger reads both). */
    firstPass(): readonly ReplyLine[] {
      return acc;
    },
    /** Plays the budget's rounds as at close, but more lines may still be added (stage 0 arm W, after phase 1). */
    settle(): void {
      drain(false);
    },
    /** The budget's cap stopped the decision (no further line is played; planTurn scores the lines it has as capped). */
    get capped(): boolean {
      return capped;
    },
  };
}

/**
 * A playout that has spent its clicks over its maximum
 * hand size plays the discard step before it is scored, so a line that draws past the limit is not scored with the
 * extra cards still in hand. The engine plays it (END_TURN, then the discard prompt answered by the AI's own discard
 * choice: rules 5.6.3a for the Corp, 5.7.2a for the Runner); the leaf takes the hand and the discard pile from it and
 * keeps the rest of the end-of-action-phase position, because the engine hands the turn over once the window after
 * discarding (5.6.3b, 5.7.2b) closes, and every candidate must be scored at the same point of the turn.
 * Under the limit, or with clicks left, the end state is left as it is.
 */
export function discardStep(state: GameState, side: SideCode, ai: PlannerAI): GameState {
  if (state.activePlayer !== side || state.activeRun || activePrompt(state) || state.turnStep || clicksOf(state, side) > 0) return state;
  const hand = side === 'corp' ? state.corp.hq.length : state.runner.grip.length;
  if (hand <= Math.max(0, maxHandSize(state, side))) return state;
  try {
    let next = builtBoard(state, { type: 'END_TURN', player: side } as GameAction);
    for (let i = 0; i < 8 && !next.winner; i++) {
      const prompt = activePrompt(next);
      if (!prompt || prompt.kind !== 'discard' || prompt.side !== side) break;
      next = builtBoard(next, ai.answer(next));
    }
    if (next.winner) return next;
    return side === 'corp'
      ? { ...state, corp: { ...state.corp, hq: next.corp.hq, archives: next.corp.archives } }
      : { ...state, runner: { ...state.runner, grip: next.runner.grip, heap: next.runner.heap } };
  } catch (e) {
    noteSwallowed(e, 'planner discard');
    return state;
  }
}


/** The end of the turn: hand by what each card will do later, clicks as the model prices them. */
function leafValue(state: GameState, side: SideCode): number {
  return withPricing({ leaves: [...pricing().leaves, { side, plan: plan() }] }, () => evaluate(state, side));
}

/**
 * The planner's pick among the rule-based AI's best candidates (`ranked`,
 * best first): the one whose turn ends best. Falls back to the favourite.
 */
/** Whether a playout from `start` ended with a card in `side`'s hand that was in its deck (R&D, the stack) at the start (S6 measurement). */
function drewFromDeck(side: SideCode, start: GameState, end: GameState | undefined): boolean {
  if (!end) return false;
  const deck = new Set((side === 'corp' ? start.corp.rd : start.runner.stack).map(c => c.instanceId));
  return (side === 'corp' ? end.corp.hq : end.runner.grip).some(c => deck.has(c.instanceId));
}

/** plan.hiddenDraws: the guessHidden (Corp) or guessRunnerView (Runner) deal the planner's own playouts start from (the replies use deals 0 ..). */
export const HIDDEN_DRAW_SAMPLE = 4096;

/** The seed a decision of `side` at `state` deals its guesses from (plannerSeed: the game, turn and clicks left). */
export function decisionSeedFor(state: GameState, side: SideCode): number {
  return (imaginedSalt(turnSeed(state)) ^ Math.imul(clicksOf(state, side) + 1, 0x85ebca6b)) >>> 0;
}

/** Stage 0 arm O: `seed` salted by the imagined Runner's sample index (pricing imagined), so its deals are its own; unchanged outside one. */
export const imaginedSalt = (seed: number): number => {
  const k = pricing().imagined;
  return k === null ? seed : (seed ^ Math.imul(k + 1, 0xc2b2ae35) ^ 0x27d4eb2f) >>> 0;
};

/**
 * The Runner's own view of `state` for this decision (plan.hiddenDraws; rule 10.2.2a): the same deal its planner's
 * playouts start from, so the rule ranking that picks the planner's candidates scores a draw on the same guessed stack
 * and reads the same guess of the Corp's hidden cards (runnerReply.ts guessRunnerView; ai-honest-runner-view). Kept per
 * real state while what it deals from is the same (as corpDecisionView), so the ranking, the prompt
 * answers and the planner's root are one object. `memory`: the cards the deciding Runner has accessed (they keep their
 * identity). Off (hiddenDraws): the state itself.
 */
export function runnerDecisionView(state: GameState, memory?: RunnerMemory): GameState {
  if (!plan().hiddenDraws) return freezeAsked(state); // read only once asked, as the view it returns (R-115)
  const seed = decisionSeedFor(freezeAsked(state), 'runner');
  // The deal reads the map for installed cards only, and the hidden zones by the marks (runnerUnknownSlots)
  const roots = new Set(Object.values(state.corp.servers).flatMap(v => v.root.map(c => c.instanceId)));
  const known = memory ? [...memory].filter(([id]) => roots.has(id)).map(([id, code]) => `${id}:${code}`).join(',') : '';
  // Kept per state object (read only once asked, R-115) while what is not in it is the same (L-41): the seed, the plan, the memory's root cards (runnerAI remember edits the memory in place); with frameChecks on (tests, fuzzer) the board it deals from too
  const cards = (list: { instanceId: string; cardCode: string }[]) => list.map(c => `${c.instanceId}:${c.cardCode}`).join(',');
  const board = () => `${fingerprint(state)}|${cards(state.corp.hq)}|${cards(state.corp.rd)}|${cards(state.corp.archives.faceDown)}|${Object.values(state.corp.servers).map(v => `${cards(v.ice)}/${cards(v.root)}`).join(';')}|${cards(state.runner.stack)}|${JSON.stringify([state.corp.knownToRunner, state.corp.rdKnownToRunner, state.corp.archKnownToRunner, state.corp.rootUpgradesKnownToRunner])}|${JSON.stringify(plan())}`;
  const sig = `${seed}|${known}|${planText()}${frameChecks.on ? `|${board()}` : ''}`;
  const kept = runnerViews.get(state);
  if (kept?.sig === sig) return kept.view;
  const view = freezeAsked(withPricing({ decisionSeed: seed }, () => guessRunnerView(state, HIDDEN_DRAW_SAMPLE, memory)));
  runnerViews.set(state, { sig, view });
  return view;
}
const runnerViews = new WeakMap<GameState, { sig: string; view: GameState }>();
const planTexts = new WeakMap<Plan, string>(); // a plan's JSON once per plan object (C2: in play a plan is replaced, never edited; tests flip switches in place, so the frameChecks part adds a fresh one)
const planText = (p: Plan = plan()): string => planTexts.get(p) ?? (planTexts.set(p, JSON.stringify(p)).get(p) as string);

/**
 * The deciding Corp's own view of `state` for this decision (plan.hiddenDraws; rule 10.2.2a; Jeff's rule: the Normal Corp does not
 * see its own draws): the guessHidden deal with the decision's seed, so R&D's order (outside the places the Corp
 * knows, corpKnownRdSlots: the cards it put there or looked at since the last shuffle), the Runner's unseen grip (with the stack) and the rng are a guess. The same object is the root
 * its planner's playouts start from (planTurn), and every question of the deciding Corp's decision reads it (corpAI.ts
 * decide and chooseRez, corp/core.ts corpDecide; ai-honest-corp-decision): kept per real state while what it deals from
 * is the same. Off (hiddenDraws): the state itself.
 *
 * A view is marked and is its own view, so a question handed the view does not deal
 * again. The cards the active prompt names (promptNamedIds: an R&D card it shows, a Runner card it reveals) stay where
 * they really are: the Corp is looking at them. The breach's queue of R&D cards still to access names R&D
 * cards by id; it is read by position (the top cards; the Corp sees how many, not which), so in the view it names the
 * view's cards at the same places. The seed is the same within a click: the deal changes only when the
 * cards it deals from change.
 */
export function corpDecisionView(state: GameState): GameState {
  if (!plan().hiddenDraws || corpViewSet.has(state)) return freezeAsked(state); // read only once asked, as the view it returns (R-115)
  const seed = decisionSeedFor(freezeAsked(state), 'corp');
  // Kept per state object (read only once asked, R-115) while the seed and the plan are the same (L-41); with frameChecks on (tests, fuzzer) the board it deals from too
  const ids = (cards: { instanceId: string }[]) => cards.map(c => c.instanceId).join(',');
  // Both memories of R&D: the deal keeps the Corp's places and re-points the Runner's
  const board = () => `${fingerprint(state)}|${ids(state.corp.hq)}|${ids(state.corp.rd)}|${ids(state.runner.grip)}|${ids(state.runner.stack)}|${[...promptNamedIds(state)].join(',')}|${(state.activeRun?.accessQueue ?? []).join(',')}|${(state.corp.rdKnownToCorp ?? []).map(e => `${e.id}@${e.at}`).join(',')}/${JSON.stringify(state.corp.rdKnownToRunner ?? [])}|${JSON.stringify(plan())}`;
  const sig = `${seed}|${planText()}${frameChecks.on ? `|${board()}` : ''}`;
  const kept = corpViews.get(state);
  if (kept?.sig === sig) return kept.view;
  const dealt = withPricing({ decisionSeed: seed }, () => guessHidden(state, HIDDEN_DRAW_SAMPLE));
  const view = freezeAsked(keepNamed(state, dealt, promptNamedIds(state)));
  corpViewSet.add(view);
  corpViews.set(state, { sig, view });
  return view;
}
const corpViews = new WeakMap<GameState, { sig: string; view: GameState }>();
const corpViewSet = new WeakSet<GameState>();

/** The instance ids of R&D, grip and stack cards the active prompt names (its candidates, options, source and data). */
export function promptNamedIds(state: GameState): Set<string> {
  const prompt = activePrompt(state);
  const out = new Set<string>();
  if (!prompt) return out;
  const words: string[] = [];
  if (prompt.kind === 'effect_cards') words.push(...prompt.candidateIds);
  if (prompt.kind === 'effect_choice' || prompt.kind === 'access_order') words.push(...prompt.options.map(o => o.id.replace(/^root:/, '')));
  if (prompt.kind === 'access_trash') words.push(prompt.cardInstanceId);
  if (prompt.kind === 'effect_choice' || prompt.kind === 'effect_cards') {
    words.push(prompt.source.instanceId);
    for (const v of Object.values(prompt.source.data ?? {})) {
      if (typeof v === 'string') words.push(v);
      else if (Array.isArray(v)) words.push(...v);
    }
  }
  const hidden = new Set([...state.corp.rd, ...state.runner.grip, ...state.runner.stack].map(c => c.instanceId));
  for (const w of words) if (hidden.has(w)) out.add(w);
  return out;
}

/** Whether `view` holds every card the active prompt names where `state` has it: R&D and the stack at the same place, the grip in the grip. */
export function promptCardsInPlace(state: GameState, view: GameState): boolean {
  if (view === state) return true;
  const at = (cards: { instanceId: string }[], id: string) => cards.findIndex(c => c.instanceId === id);
  for (const id of promptNamedIds(state)) {
    const rd = at(state.corp.rd, id);
    if (rd >= 0 && view.corp.rd[rd]?.instanceId !== id) return false;
    const stack = at(state.runner.stack, id);
    if (stack >= 0 && view.runner.stack[stack]?.instanceId !== id) return false;
    if (at(state.runner.grip, id) >= 0 && at(view.runner.grip, id) < 0) return false;
  }
  return true;
}

/** `dealt` with the named cards put back where `state` has them (each swapped with the card the deal put there) and the breach queue read by position. */
function keepNamed(state: GameState, dealt: GameState, named: Set<string>): GameState {
  const queue = state.activeRun?.accessQueue ?? [];
  const rdAt = new Map(state.corp.rd.map((c, i) => [c.instanceId, i]));
  if (!named.size && !queue.some(id => rdAt.has(id))) return dealt;
  const rd = [...dealt.corp.rd];
  const grip = [...dealt.runner.grip];
  const stack = [...dealt.runner.stack];
  const find = (id: string): [typeof rd, number] | null => {
    for (const zone of [rd, grip, stack]) {
      const i = zone.findIndex(c => c.instanceId === id);
      if (i >= 0) return [zone, i];
    }
    return null;
  };
  const seen = corpSeenGrip(state, 'reply');
  for (const id of named) {
    const from = find(id);
    if (!from) continue;
    const [zone, j] = from;
    const r = rdAt.get(id);
    const s = state.runner.stack.findIndex(c => c.instanceId === id);
    const target: [typeof rd, number] | null = r !== undefined ? [rd, r] : s >= 0 ? [stack, s] : null;
    if (target) {
      const [tz, i] = target;
      if (tz === zone && i === j) continue;
      [tz[i], zone[j]] = [zone[j], tz[i]];
      continue;
    }
    // Really in the grip: the grip is a set, so a card dealt to the stack trades places with an unseen, unnamed grip card
    if (zone === grip) continue;
    const swap = grip.findIndex(c => !named.has(c.instanceId) && !seen.has(c.instanceId));
    if (swap >= 0) [grip[swap], zone[j]] = [zone[j], grip[swap]];
  }
  const run = state.activeRun && queue.some(id => rdAt.has(id)) ? { ...state.activeRun, accessQueue: queue.map(id => (rdAt.has(id) ? rd[rdAt.get(id)!].instanceId : id)) } : dealt.activeRun;
  return { ...dealt, activeRun: run, corp: { ...dealt.corp, rd }, runner: { ...dealt.runner, grip, stack } };
}

export function planTurn(state: GameState, side: SideCode, ranked: ScoredAction[], ai: PlannerAI): GameAction | null {
  // Still on the last plan: its next step, if the rule-based AI still rates it
  const key = positionKey(state, side);
  const memory = ai.memory ?? sharedPlan[side];
  const next = memory.line[0];
  // Build 1 (plan.supportSlot; RD1): a remembered step is decided afresh where the order marks a support play (`effect`,
  // corp/candidates.ts supportPlay) that was none at the decision that made the plan (a score, an install or a draw since
  // made it one: Neurospike after a score, Flood after an install, an op drawn mid-turn). The fresh pick replaces the
  // step only when it is a support play; otherwise the remembered step and the rest of its line stand, and the play
  // counts as seen
  const effect = (r: ScoredAction) => !!(r as { effect?: boolean }).effect;
  const isSupport = (a: GameAction) => ranked.some(r => effect(r) && sameAction(r.action, a));
  const following = !!next && next.key === key && ranked.some(r => r.score > -Infinity && sameAction(r.action, next.action));
  const seen = memory.seen;
  const supportNow = () => new Set(ranked.filter(effect).map(r => playKey(r.action)));
  const enabled = side === 'corp' && plan().supportSlot && following && !!seen && ranked.some(r => effect(r) && !seen.has(playKey(r.action)));
  const kept = enabled ? memory.line.slice(1) : null;
  if (enabled) tally('planner', 'supportEnabled');
  if (following && !enabled) {
    memory.line.shift();
    note(d => d.onMemoryStep?.(next.from ?? 'rule', ranked.some(r => (r as { support?: boolean }).support)));
    return next.action;
  }
  memory.line = [];
  // The look-ahead opens the work meter here (after the plan-memory step): the Corp's with a reply, and the Runner's (R-270)
  // at a Runner-rooted decision only (a Runner planner nested in a Corp decision, plan.oracle.safestRemote's playout,
  // adds to the Corp's meter and opens nothing)
  const meter = (side === 'corp' && ai.reply) || (side === 'runner' && pricing().rootSide === 'runner') ? decisionWork() : null;
  // The Runner's cap, asked before each candidate and after every step of its playout; once over, it stays over. The
  // Corp's is its reply budget's `over` (replyRounds)
  let runnerCapped = false;
  const runnerStop = side === 'runner' && meter ? () => runnerCapped || (runnerCapped = overWorkCap('runner', meter())) : undefined;
  // A3 on the Runner's side only, while the L-48 debt plan.runnerDebts.dominated is on (R-184); the Corp's look-ahead tries its basic credit click too
  const open = ranked.filter(r => r.score > -Infinity && r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN' && !(side === 'runner' && plan().runnerDebts.dominated && dominated(state, r.action, ranked)));
  // The Corp: the first K of the order under the two caps, with the two candidates always in
  // K (best agenda, best build pair, the support play filed behind, the scoring remote's ice) in its last places (corp/candidates.ts plannerIntake); the Runner: its first K
  const intake = side === 'corp' && ai.intake ? ai.intake(open, plannerCandidates(side, PLANNER.candidates)) : null;
  let candidates = intake ? intake.picked : open.slice(0, plannerCandidates(side, PLANNER.candidates));
  if (candidates.length <= 1 || clicksOf(state, side) <= 0) return null;
  tally('planner', 'decisions');
  for (const slot of intake?.slots.values() ?? []) {
    if (slot === 'econ') stage0Stats.econSlot++;
    else tally('planner', slot === 'agenda' ? 'agendaSlot' : slot === 'build' ? 'buildSlot' : slot === 'remote' ? 'remoteSlot' : 'supportSlot');
  }
  // The hands stay as seen when the decision started (frozen); one seed for every playout of this decision
  const decisionSeed = decisionSeedFor(state, side);
  const started = performance.now();
  const replyBefore = searchClock.replyMs;
  return withPricing({ frozen: true, decisionSeed }, () => {
    // plan.hiddenDraws (Jeff's rule for the Runner's side): each side's candidates are played from its own
    // guess of what it can't see, dealt once for the decision, so a line that draws draws a guess, not the real top of
    // R&D or the stack (rule 10.2.2a)
    const root = side === 'corp' ? corpDecisionView(state) : runnerDecisionView(state, ai.known);
    // The reply's samples come from the decision's budget, built here, in the decision's frame
    // plan.supportPickable: the support slot's line joins topBudget's k (its index, added as it is played)
    const pinned = new Set<number>();
    const budget = ai.reply ? decisionBudget(pinned) : null;
    const rounds = budget && replyRounds(ai, budget, meter ?? undefined);
    const scored: { action: GameAction; value: number; line: Line; ends: Ends; reply?: ReplyLine; redeal?: ReadonlySet<string> }[] = [];
    const toReply: { at: number; index: number; state: GameState; leaf: (state: GameState) => number; bonus: number }[] = [];
    const playOut = (c: ScoredAction, variant?: Variant) => {
      const line: Line = [];
      const ends: Ends = {};
      const played = playLine(root, side, c.action, ai, line, ends, 'rule', runnerStop, variant);
      // Arm T: a variant that found no click to vary is not a line
      if (variant && variant.at === null) return false;
      // A line the reply scores is valued once the budget is done; any other now (a failed first action: -Infinity)
      const redeal = played && rounds && !played.state.winner ? redealOf(root, played.state, ends.seen) : undefined;
      if (played && rounds && !played.state.winner) {
        // F275: a line that reaches an earlier line's end board is that line (one budget line, the same samples)
        const index = rounds.add(played.state, played.leaf, redeal, played.bonus, endBoardKey(played.state, ends.seen, redeal, played.bonus), ends.held);
        toReply.push({ at: scored.length, index, ...played });
        if (plan().supportPickable && intake?.slots.get(c) === 'support') pinned.add(index);
      }
      const value = !played ? -Infinity : rounds && !played.state.winner ? NaN : played.leaf(played.state) + played.bonus;
      scored.push({ action: c.action, value, line, ends, redeal });
      return true;
    };
    // Once the cap has stopped the decision, the candidates left are not played out
    for (const c of candidates) {
      if (rounds?.capped || runnerStop?.()) break;
      playOut(c);
    }
    // Stage 0 arms W and T (measurement, ai-tree-stage0): once phase 1 (today's look-ahead) is done, more lines open and
    // phase 2 levels them all. W: the Corp's intake at STAGE0_WIDE_K, the lines today's did not hold (a greedy prefix:
    // it holds today's). T: one other turn ending for each first move whose line went to the reply (variantStep)
    if (rounds && intake && stage0Opens(budget) && !rounds.capped) {
      budget.hold = true;
      rounds.settle();
      budget.hold = false;
      const before = candidates.length;
      if (STAGE0.arm === 'W') {
        const held = new Set(candidates.map(c => JSON.stringify(c.action)));
        const wide = rounds.capped ? [] : ai.intake!(open, STAGE0_WIDE_K).picked.filter(c => !held.has(JSON.stringify(c.action)));
        for (const c of wide) {
          if (rounds.capped) break;
          candidates = [...candidates, c];
          playOut(c);
        }
      } else {
        const firsts = toReply.map(r => ({ c: candidates[r.at], rule: scored[r.at].line }));
        for (const { c, rule } of firsts) {
          if (rounds.capped) break;
          stage0Stats.variantTried++;
          if (playOut(c, { rule, at: null, done: false })) candidates = [...candidates, c];
        }
      }
      if (candidates.length > before) {
        stage0Stats.opened += candidates.length - before;
        stage0Stats.openedDecisions++;
      }
    }
    const replied = rounds ? rounds.close() : [];
    const capped = !!rounds?.capped || runnerCapped;
    // The replied lines the pick may come from (ReplyBudget.pickable; null: all); a line that needed no reply always may
    const pickable = budget?.pickable?.(replied) ?? null;
    const outOfPick = new Set(pickable ? toReply.filter(r => !pickable.includes(r.index)).map(r => r.at) : []);
    // On a capped decision the pickable lines that needed a reply are compared on the samples every one of
    // them finished (their common deals), and one with none is not eligible; a line that needed no reply keeps its leaf
    const common = capped ? toReply.reduce((m, r) => (replied[r.index].n && !outOfPick.has(r.at) ? Math.min(m, replied[r.index].n) : m), Infinity) : Infinity;
    for (const r of toReply) {
      const got = replied[r.index];
      if (capped) scored[r.at].value = got.n ? got.values.slice(0, common).reduce((a, v) => a + v, 0) / Math.min(got.n, common) + r.bonus : -Infinity;
      // A line the budget gave no sample by design is scored by its leaf, as a line with no reply (ReplyBudget)
      else scored[r.at].value = (got.n ? got.sum / got.n : r.leaf(r.state)) + r.bonus;
      scored[r.at].reply = got;
    }
    let best: { action: GameAction; value: number; line: Line } | null = null;
    const values = scored.map(x => x.value);
    for (let at = 0; at < scored.length; at++) {
      const x = scored[at];
      if (!outOfPick.has(at) && (!best || x.value > best.value)) best = { action: x.action, value: x.value, line: x.line };
    }
    // Teacher net N1 (plan.teacherNet, measurement, branch ai-teacher-net): when today's pick is a replied pickable line,
    // the replied pickable lines are re-ranked by the net copied from the DP16 teacher (teacherNet/net.ts), on the
    // inputs the teacher logger wrote: the Corp-view end board with the line's redealt draws as guesses, the line's
    // actions, its one-turn reply mean (bonus left out) and sample count. A line with no reply (a win, a line the budget
    // gave no sample) and a capped decision keep today's pick
    if (side === 'corp' && rounds && !capped && best && plan().teacherNet) {
      const netLines = toReply.filter(r => !outOfPick.has(r.at) && replied[r.index].n && !r.state.winner);
      if (netLines.length >= 2 && netLines.some(r => scored[r.at].action === best!.action)) {
        const scores = teacherNetScores(
          netLines.map(r => ({
            x: [...encodeSnapshot(snapshot(r.state, [...(scored[r.at].redeal ?? [])])), ...encodeLine([scored[r.at].action, ...scored[r.at].line.map(l => l.action)])],
            one: replied[r.index].sum / replied[r.index].n,
            oneN: replied[r.index].n,
          })),
        );
        let top = 0;
        for (let i = 1; i < scores.length; i++) if (scores[i] > scores[top]) top = i;
        const x = scored[netLines[top].at];
        if (x.action !== best.action) tally('planner', 'teacherNetMoved');
        tally('planner', 'teacherNetAsked');
        best = { action: x.action, value: x.value, line: x.line };
      }
    }
    // Measurement (build 1): the support slot's line valued above the pick but left out of the pickable lines (topBudget:
    // its one sample was not among the top k first samples)
    const supportAt = intake ? scored.findIndex(x => [...intake.slots].some(([c, slot]) => slot === 'support' && c.action === x.action)) : -1;
    if (supportAt >= 0 && outOfPick.has(supportAt) && best && scored[supportAt].value > best.value) tally('planner', 'supportOutOfPick');
    note(d => {
      d.onCandidates?.(side, values, candidates.map(c => c.action));
      if (d.onDraws) d.onDraws(state, scored.filter(x => drewFromDeck(side, root, x.ends.state)).length, scored.length, best?.action ?? null);
    });
    // The decision's work, read before the audit (measurement, uncapped: its replies get no stop) so its work is left out
    const work = meter ? meter() : 0;
    if (capped) tally('planner', side === 'corp' ? 'capped' : 'runnerCapped');
    note(d => {
      if (meter) d.onWork?.(work, capped, side, performance.now() - started);
    });
    note(d => {
      if (side === 'corp' && d.onSearch) auditSearch(d.onSearch, state, side, candidates, scored, best, ai, performance.now() - started, searchClock.replyMs - replyBefore);
    });
    // The teacher data logger (stage 2, branch ai-tree-teacher): after the pick, outside the decision's meter
    note(d => {
      if (side === 'corp' && d.onTeacherDecision && rounds && teacherArm()) {
        const first = rounds.firstPass();
        const lines = scored.map((x, at) => {
          const r = toReply.find(t => t.at === at);
          return { candidate: candidates[at], x, end: r?.state ?? x.ends.state ?? null, bonus: r?.bonus ?? 0, one: r ? first[r.index] : undefined, outOfPick: outOfPick.has(at) };
        });
        const deep = !!budget && 'armUsed' in budget && (budget as Stage0Budget).armUsed();
        d.onTeacherDecision(teacherRecord(state, root, side, ai, open, candidates, intake?.slots, lines, best, decisionSeed, capped, deep));
      }
    });
    // RD1: a fresh pick that is not a support play leaves the remembered line as it was
    if (kept && next && (!best || best.value === -Infinity || !isSupport(best.action))) {
      memory.line = kept;
      memory.seen = new Set([...(seen ?? []), ...supportNow()]);
      note(d => d.onMemoryStep?.(next.from ?? 'rule', true));
      return next.action;
    }
    if (kept) tally('planner', 'supportEnabledTaken');
    if (!best || best.value === -Infinity) return null;
    const slot = intake ? [...intake.slots].find(([c]) => c.action === best!.action)?.[1] : undefined;
    if (slot === 'econ') stage0Stats.econSlotWins++;
    else if (slot) tally('planner', slot === 'agenda' ? 'agendaSlotWins' : slot === 'build' ? 'buildSlotWins' : slot === 'remote' ? 'remoteSlotWins' : 'supportSlotWins');
    // A capped decision's pick is played, but its line is not kept, so a pick on fewer samples never drives the turn
    if (!capped) {
      memory.line = best.line;
      memory.seen = supportNow();
    }
    return best.action;
  });
}

/**
 * F138: the cards a Corp line drew that the Corp can't know, which each reply
 * sample deals again with R&D (runnerReply.ts guessHidden): the root's R&D cards now in the end's HQ, less the line's seen
 * arrivals (fetched by name: the Corp chose them), less the root's Corp-known R&D cards (corpKnownRdSlots, read on the
 * root's places), less the HQ cards the Runner surely knows (certainHandCards: by code and count, so a drawn copy of a code
 * the Runner saw in HQ stays: named limit). A drawn card the line discarded
 * or installed keeps its identity (named limit). The Corp's own view (corpDecisionView) gets none, by construction.
 */
function redealOf(root: GameState, end: GameState, seen: readonly string[] | undefined): ReadonlySet<string> | undefined {
  if (end === root || !end.corp.hq.length) return undefined;
  const known = new Set([...corpKnownRdSlots(root)].map(i => root.corp.rd[i].instanceId));
  const rd = new Set(root.corp.rd.map(c => c.instanceId).filter(id => !known.has(id)));
  const out = new Set(seen ?? []);
  for (const c of certainHandCards(end, 'corp')) out.add(c.instanceId);
  const ids = end.corp.hq.map(c => c.instanceId).filter(id => rd.has(id) && !out.has(id));
  return ids.length ? new Set(ids) : undefined;
}

/** One line of a teacher record (TeacherDecision): a candidate the decision played, or an off-shortlist negative. */
export interface TeacherLine {
  first: GameAction;
  line: GameAction[];
  /** The intake slot that brought the candidate in (agenda, build, support, remote, econ), or null; null for a negative. */
  slot: string | null;
  negative: boolean;
  /** The line's end board (the Corp's view: its dealt guess of what it can't see), or null when the first action failed. */
  end: GameState | null;
  /** Cards the line drew that the samples deal again (F138 redealOf): guesses on `end`, not cards the Corp knows. */
  redeal: string[];
  /** The line's own worth outside the reply (playLine's run worth), added once to every mean below (0 on a line with no reply: its `value` holds it). */
  bonus: number;
  /** Phase 1's samples (today's one-turn reply): mean without the bonus, count. Null for a negative or an unreplied line. */
  one: { mean: number; n: number } | null;
  /** The teacher's samples (two turns deep, deals 0 .. n - 1): mean without the bonus, count, values. Null when none. */
  teacher: { mean: number; n: number; values: number[] } | null;
  /** The value the pick was made on (NaN for a negative, never pickable). */
  value: number;
  pickable: boolean;
  picked: boolean;
}

/** A Corp look-ahead decision under the teacher arm (diagnostics onTeacherDecision): every line and the negatives. */
export interface TeacherDecision {
  /** The decision's own board, as the deciding Corp sees it (corpDecisionView). */
  root: GameState;
  turn: number;
  clicks: number;
  decisionSeed: number;
  mult: number;
  arm: string;
  /** The work cap stopped the decision (its pick is on fewer samples; the line is not kept). */
  capped: boolean;
  /** The lines were scored on the teacher's samples (false: the cap left a line without one, phase 1's pick stood). */
  deep: boolean;
  lines: TeacherLine[];
  /** The negatives' own ms (outside the decision's meter). */
  negativeMs: number;
}

type TeacherLineIn = { candidate: ScoredAction; x: { action: GameAction; value: number; line: Line; ends: Ends; reply?: ReplyLine; redeal?: ReadonlySet<string> }; end: GameState | null; bonus: number; one?: ReplyLine; outOfPick: boolean };

/**
 * The teacher logger's record of one decision (measurement, branch ai-tree-teacher; read only by a script through the
 * diagnostics sink): every candidate line with its end board, phase 1's and the teacher's samples, and
 * STAGE0.negatives off-shortlist moves (open actions the intake did not take, picked by a seeded draw from the
 * decision's seed), each played out on the rule line and scored on the first STAGE0.r0 teacher deals. The negatives run
 * with no sink (their tallies and sample hooks are not counted), stage 0's tallies restored, and never join the pick.
 */
function teacherRecord(
  state: GameState,
  root: GameState,
  side: SideCode,
  ai: PlannerAI,
  open: ScoredAction[],
  candidates: ScoredAction[],
  slots: ReadonlyMap<ScoredAction, string> | undefined,
  lines: TeacherLineIn[],
  best: { action: GameAction } | null,
  decisionSeed: number,
  capped: boolean,
  deep: boolean,
): TeacherDecision {
  const meanOf = (l: ReplyLine | undefined) => (l && l.n ? { mean: l.sum / l.n, n: l.n } : null);
  const out: TeacherLine[] = lines.map(({ candidate, x, end, bonus, one, outOfPick }) => ({
    first: x.action,
    line: x.line.map(l => l.action),
    slot: slots?.get(candidate) ?? null,
    negative: false,
    end,
    redeal: [...(x.redeal ?? [])],
    bonus,
    one: meanOf(one),
    teacher: deep && x.reply?.n ? { mean: x.reply.sum / x.reply.n, n: x.reply.n, values: [...x.reply.values] } : null,
    value: x.value,
    pickable: !outOfPick,
    picked: !!best && sameAction(best.action, x.action),
  }));
  const t = performance.now();
  const held = new Set(candidates.map(c => JSON.stringify(c.action)));
  const pool = open.filter(r => !held.has(JSON.stringify(r.action)));
  const rng = createRng(decisionSeed ^ 0x7eac4e12);
  const picks: ScoredAction[] = [];
  while (picks.length < STAGE0.negatives && pool.length) picks.push(pool.splice(nextInt(rng, pool.length), 1)[0]);
  const stats = { ...stage0Stats };
  try {
    unsunk(() => {
      for (const c of picks) {
        const line: Line = [];
        const ends: Ends = {};
        const played = playLine(root, side, c.action, ai, line, ends, 'rule');
        const again = played && !played.state.winner ? redealOf(root, played.state, ends.seen) : undefined;
        const r = played && !played.state.winner && ai.reply ? ai.reply(played.state, played.leaf, { range: { from: 0, count: STAGE0.r0 }, redeal: again, arm: true, held: ends.held }) : null;
        out.push({
          first: c.action,
          line: line.map(l => l.action),
          slot: null,
          negative: true,
          end: played?.state ?? null,
          redeal: [...(again ?? [])],
          bonus: played?.bonus ?? 0,
          one: null,
          teacher: r && r.values.length ? { mean: r.mean, n: r.values.length, values: r.values } : null,
          value: NaN,
          pickable: false,
          picked: false,
        });
      }
    });
  } finally {
    Object.assign(stage0Stats, stats);
  }
  return { root, turn: state.turnNumber, clicks: state.corp.clicks, decisionSeed, mult: STAGE0.mult, arm: STAGE0.arm, capped, deep, lines: out, negativeMs: performance.now() - t };
}

/**
 * auditSearch's noise probe (measurement, not play): the samples its re-sample of the rule line plays. Fixed at 2, so the
 * diagnostic does not move with the budget.
 */
const NOISE_PROBE = 2;

/** The Corp's agenda situation at a decision (spec-search S1 kinds). */
function agendaKind(state: GameState): SearchRow['kind'] {
  const installed = Object.values(state.corp.servers).some(s => s.root.some(c => cardDef(c).type_code === 'agenda'));
  if (installed) return 'installed';
  return state.corp.hq.some(c => cardDef(c).type_code === 'agenda') ? 'hq' : 'neither';
}

const lineKey = (first: GameAction, line: Line) => JSON.stringify([first, ...line.map(l => l.action)]);

/**
 * Spec-search S1 (measurement only, the diagnostics' onSearch): every candidate of a Corp decision also played on the hold
 * and the finish-first lines, after the pick is made, so play is unchanged (the pick, its line and the plan memory come
 * from the shipped search). The rule line is the one already played.
 */
function auditSearch(
  audit: (row: SearchRow) => void,
  state: GameState,
  side: SideCode,
  candidates: ScoredAction[],
  scored: { action: GameAction; value: number; line: Line; ends: Ends; reply?: ReplyLine; redeal?: ReadonlySet<string> }[],
  best: { action: GameAction; value: number } | null,
  ai: PlannerAI,
  ms: number,
  replyMs: number
): void {
  const t = performance.now();
  const num = (v: number) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);
  const rows = candidates.map((c, i) => {
    const agenda = (() => {
      const id = 'cardInstanceId' in c.action ? c.action.cardInstanceId : undefined;
      const card = id ? findCardAnywhere(state, id) : undefined;
      return !!card && cardDef(card).type_code === 'agenda';
    })();
    const ruleValue = scored[i]?.value ?? -Infinity;
    const ruleLine = scored[i]?.line ?? [];
    const ruleEnds: Ends = scored[i]?.ends ?? {};
    // The noise floor: the same rule line scored on NOISE_PROBE fresh reply deals, the ones after the samples the budget
    // gave it. An alternative line that "beats" the pick no more often than this re-sample does is the max of noise, not a better line.
    let resample: number | null = null;
    if (ai.reply && sampledReply() && Number.isFinite(ruleValue) && ruleEnds.state && !ruleEnds.state.winner) {
      const from = scored[i]?.reply?.n ?? 0;
      resample = num(runnerReply(ruleEnds.state, lineLeaf(side, ruleEnds.seen), { from, count: NOISE_PROBE }, scored[i]?.redeal) + (ruleEnds.bonus ?? 0));
    }
    const ruleKey = lineKey(c.action, ruleLine);
    const lines: SearchLine[] = [{ mode: 'rule', value: num(ruleValue), distinct: false }];
    for (const mode of ['hold', 'finish'] as const) {
      const l: Line = [];
      const v = playout(state, side, c.action, ai, l, {}, mode);
      lines.push({ mode, value: num(v), distinct: lineKey(c.action, l) !== ruleKey });
    }
    return { type: c.action.type, agenda, lines, resample };
  });
  const pick = best ? candidates.findIndex(c => c.action === best.action) : -1;
  audit({
    kind: agendaKind(state),
    turn: state.turnNumber,
    clicks: clicksOf(state, side),
    credits: state.corp.credits,
    chosen: num(best?.value ?? -Infinity) ?? -1e9,
    pick,
    candidates: rows,
    ms: Math.round(ms),
    replyMs: Math.round(replyMs),
    extraMs: Math.round(performance.now() - t),
  });
}

const sameAction = (a: GameAction, b: GameAction): boolean => JSON.stringify(a) === JSON.stringify(b);
