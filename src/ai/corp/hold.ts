import { CardInstance, GameState, activePrompt, cardDef, getCardScript, rezCostOf, availableCredits } from '../../core';
import { rezCost, sameNameUniques, RunFlag, runFlag, runFlagOf, stealthCredits, threatLevel, TurnFlag, turnFlag } from '../../core/engine/cardEffects';
import { breakBlocker, iceScript, iceStrength, iceSubroutines, iceSubtypes } from '../../core/engine/ice';
import { iceHushed } from '../../core/engine/lostAbilities';
import { bioroidBreakClicks, bypassModes, rezzableAside, runFirstIceUses } from '../iceCosts';
import { loweringSpent } from '../iceTrash';
import { gripUse, keptCards, keptUses, type KeptUse } from '../keptInstall';
import { breakPlans, breakRoom, lowerView } from '../breakPlans';
import { approachFacts, asRezzed, selfBreakCredits, clickBreaks, iceFacts, plannedSubroutines, runnerTurnToBegin, subroutineFacts, SWAP_LABEL } from '../subroutineCosts';
import { CARDS, programRunCreditsOf, runnerTurnStartCountersOf } from '../cards';
import type { HoldFacts, TollFacts } from '../cards/types';
import type { SubFacts } from '../subroutineCosts';
import { rezSetCost, rezSetPricer } from '../rezPayment';
import { counters } from '../../core/engine/cardEffects';
import { pricing, withPricing } from '../pricing';
import { corpDrawRoom, memo } from '../valueModel';
import { TurnFrom, counterCredits, hosted, nextTurn, runnerEarnings } from '../nextTurnMoney';
import { FAIL, Traversal, WALK_BUDGET, WalkBudget, chargeWork, hqScan, lends, lose, searchIce, searchTarget, workMark, workSince, type WalkDraws, type WalkWork } from '../walk/traversal';
import { registerGathering } from '../walk/gathering';
import { linkValue } from '../../core/scripts/effects';
import { additionalRunCost, runnerCannotTrash } from '../../core/engine/actions/run';
import { activeCards } from '../../core/engine/triggers';
import { serverApproachTolls } from '../walk/tolls';
import { serverStoppers } from '../walk/stoppers';
import { isCentral, runCreditKind, type RunCreditKind } from '../walk/runCredits';
import { rigHostsOf } from '../walk/hosts';
import type { BypassCard, Lender, LineStep, Reading, RigFacts, RunBegin, SearchIce, SearchTarget, WalkBoard, WalkIce, WalkPlan, WalkState, WalkStopper, WalkTarget } from '../walk/traversal';
// The walk's state and search types, its lender rule and searchTarget live in src/ai/walk/traversal.ts; re-exported for
// this module's readers (tests/holdWalkReference.test.ts, the scripts that import corp/hold by name)
export { lends, searchTarget };
export type { BypassCard, LineStep, RigFacts, RunBegin, SearchIce, SearchTarget, WalkBoard, WalkIce, WalkPlan, WalkState, WalkTarget };

/**
 * Owner: does a server hold (registry row "what holds a server"). The design rulings cited by number in this file
 * ("ruling N"): netrunner-ai/stage-d/item1-hold-count/ in project files (walk-rulings.md, the follow-ups' design answers).
 *
 * One function, serverHold, answers for the horizons the Corp counts today:
 *  - 'runnerTurn': can the Runner get in on its next turn, against the cheapest set of ice the Corp can afford to rez
 *    (holdCost's count);
 *  - 'restOfTurn' (F1): the same walk from a different start, the rest of the Runner's turn under way
 *    once its run is over (TurnFrom: the clicks it has left, the credits it is left with, no turn-start money or
 *    counters again, its first draw of the turn taken if it was): what rez money keeps for the rest of this turn;
 *  - 'thisRun': can the Runner get through the rest of the run under way with its credits now (stopCost's count).
 * The Corp rezzes ice as it is approached (rules 3.4.3a, 6.4.3, 6.9.2b); unrezzed ice is passed (6.9.2c); a bypassed
 * ice's subroutines never resolve (6.5.8a-b). Capability from public facts, not our Runner AI's choice; no Runner grip
 * and no deck order is read (10.2.2a).
 *
 * Both horizons are answered by one walk of the Runner's turn (below: "The walk"), from the same facts;
 * they differ in the Runner's budget, where the walk starts, and how many runs it may make. `margin` and `entries` are
 * read as sort keys.
 */

export interface HoldOptions {
  /**
   * 'runnerTurn' (the Runner's next turn, runnerBudget), 'thisRun' (the run under way, the Runner's credits now) or
   * 'restOfTurn' (the rest of the Runner's turn under way once its run is over, runnerBudget of restOfTurn).
   */
  when: 'runnerTurn' | 'thisRun' | 'restOfTurn';
  /** The credits the Corp may spend on rezzes ('thisRun' defaults to its credits now). */
  corpCredits?: number;
  /**
   * 'runnerTurn', 'thisRun': the server's own root defences count (withDefences: an approach toll or a run stopper in its
   * root, one the Corp can still rez too). Asked by iceFit.ts runnerTurnHold and by the rez step of a run (rezTiming.ts
   * rezForRun); the rez money and score-now counts read the ice and the rezzed tolls.
   */
  rootDefences?: boolean;
  /** 'restOfTurn': the Runner's credits once the run under way is over (default its credits now). */
  runnerCredits?: number;
  /** 'thisRun': the approached ice's position (default the run's icePosition); the ice from it inward is counted. */
  from?: number;
  /** 'thisRun': ice that must be rezzed (the approached ice, priced at its rez cost; stopCost's `ice`). */
  mustRez?: string[];
  /** 'thisRun': whether the unrezzed ice further in may be rezzed too (stopCost's `further`; default true). */
  further?: boolean;
}

export interface Hold {
  /**
   * Some affordable rez set keeps the Runner out ('runnerTurn': over its whole turn, a run that fails followed by another;
   * 'thisRun': the run under way).
   */
  holds: boolean;
  /** The cheapest holding rez set (instance ids of the ice to rez, with `rootDefences` the root cards too), or null when none holds. */
  rez: string[] | null;
  /** Its rez spend; Infinity when none holds. */
  rezCost: number;
  /**
   * The Runner's credit need for a single run ('runnerTurn': one run, its clicks split between earning and the run)
   * against the holding set, or against the affordable set that asks the most (on
   * this one-run need) when none holds. A second run after a failed one can get in where this need is above the budget:
   * then `holds` is false and `margin` above 0.
   */
  need: number;
  /** The most the Runner can bring: runnerBudget ('runnerTurn', 'restOfTurn' from its start) or its credits now ('thisRun'). */
  budget: number;
  /** need - budget: above 0 when it holds; above 0 with `holds` false where only a run after a failed one gets in. */
  margin: number;
  /**
   * How many runs on the server one Runner turn gets in on ('runnerTurn': the run sequence of sequenceTo against
   * the set that asks the most, each run walked with the board the runs before it left, failed runs between them
   * allowed; at least 1 when it does not hold; 'thisRun': 1 or 0). 0 when it holds.
   */
  entries: number;
}

/** A lazy Hold's `entries` walked no further than a limit (entriesUpTo reads it); none where `entries` is not walked lazily. */
const bounded = new WeakMap<Hold, (limit: number) => number>();
/**
 * min(h.entries, limit), with the run sequence walked no further than `limit` runs: a value below `limit` is the exact
 * `entries`, `limit` means at least that many. For a reader that only compares (iceCount: `now.entries < was.entries`),
 * so the proof that one run more fails is not walked where the comparison does not need it (the slow-boards trace:
 * a third run's proof was 77% of a 137-229 s Corp decision).
 */
export const entriesUpTo = (h: Hold, limit: number): number => bounded.get(h)?.(limit) ?? Math.min(h.entries, limit);

/** Sensitivity knob for the stage 0 report: extra credits granted to the Runner's run (an economy event from the grip it may hold). */
export const CHECK = { runnerExtra: 0 };

/**
 * The Runner's budget for one run on its next turn, from public facts: its credits, and what its installed cards and
 * every click but the run's make (nextTurnMoney.ts runnerMoney: card entries, never the grip; 5.2.7a), so a loaded Telework Contract counts.
 */
export const runnerBudget = (s: GameState, from: TurnFrom = nextTurn(s)): number => from.credits + runnerEarnings(s, from)[Math.max(0, from.clicks - 1)] + CHECK.runnerExtra;

/** Where the walk starts for the rest of the Runner's turn under way (TurnFrom, nextTurnMoney.ts). */
export const restOfTurn = (s: GameState, credits = s.runner.credits): TurnFrom => ({ rest: true, clicks: Math.max(0, s.runner.clicks), credits });


/** Does the server hold, and by how much (see the file comment)? */
export function serverHold(state: GameState, server: string, opts: HoldOptions): Hold {
  // A Corp below its line's floor has nothing more to rez, not less than nothing;
  // its callers' corpCredits go below 0 there, which would read every holding
  // rez, even none, as unaffordable
  if (opts.corpCredits !== undefined && opts.corpCredits < 0) opts = { ...opts, corpCredits: 0 };
  if (opts.when === 'thisRun') return opts.rootDefences ? defendedRun(state, server, opts) : walkThisRun(state, server, opts);
  if (opts.when === 'restOfTurn') {
    const board = afterRun(state);
    return counted(() => walkRunnerTurn(board, server, opts.corpCredits ?? state.corp.credits, restOfTurn(board, opts.runnerCredits)));
  }
  const credits = opts.corpCredits ?? state.corp.credits;
  return counted(() => (opts.rootDefences ? defendedTurn : walkRunnerTurn)(nextTurnBoard(state), server, credits));
}

/** A root card that ends a run on its own server (CardAI.stopper `thisServer`: Anoetic Void). */
export const stopsHere = (card: CardInstance): boolean => {
  const f = CARDS[card.cardCode]?.stopper;
  return f?.effect.kind === 'endRun' && f.where === 'thisServer';
};

/** An upgrade or asset in the root of `server` that can keep the Runner out: a run stopper there, or an approach toll. */
const defends = (card: CardInstance): boolean => stopsHere(card) || !!approachFacts(card);

/**
 * The most the Corp could still pay for the root defences of `server` (its own question: rezzed or not), `but` one card:
 * the rez costs of the unrezzed ones and the credits a stopper's use takes (Anoetic Void's 2). 0 with none to pay for.
 */
export const rootDefenceCost = (state: GameState, server: string, but: CardInstance): number =>
  (state.corp.servers[server]?.root ?? []).filter(c => defends(c) && c.instanceId !== but.instanceId).reduce((n, c) => {
    const use = stopsHere(c) ? CARDS[c.cardCode]?.stopper?.cost : undefined;
    return n + (c.isRezzed ? 0 : rezCost(state, c)) + (use?.kind === 'creditsAndHq' ? use.credits : 0);
  }, 0);

/**
 * A count (`plain`, by the ice) with the server's root defences: its approach tolls (Manegarm Skunkworks) and its run
 * stopper (Anoetic Void), the unrezzed ones as the Corp could rez them (6.9.4e, before both act at the approach, 6.9.4g).
 * The Corp's own question: it knows its unrezzed cards. Each set of them the Corp can pay for is marked rezzed on a copy
 * of the board and the ice sets are asked (`ask`) with what is left of its money; the cheapest set that holds, root and
 * ice together, is the answer, else the count without them. A walk over its budget (WALK_BUDGET) ends the asking with the
 * best answer so far, so no server is called held for a walk given up. A set holds one active copy of a unique card
 * (10.1.1: a second trashes the first).
 */
function withDefences(state: GameState, server: string, corpCredits: number, plain: Hold, ask: (board: GameState, corpCredits: number) => Hold): Hold {
  const root = state.corp.servers[server]?.root ?? [];
  const unrezzed = root.filter(c => !c.isRezzed && defends(c));
  if (!unrezzed.length && !root.some(c => c.isRezzed && stopsHere(c))) return plain;
  let best = plain;
  // Copies of one card are one choice: the root's unrezzed defences by card, one of each
  const cards = unrezzed.filter((c, i) => unrezzed.findIndex(o => o.cardCode === c.cardCode) === i && !sameNameUniques(state, c).some(o => root.includes(o)));
  for (const set of subsets(cards)) {
    const cost = set.length ? rezSetCost(state, set, corpCredits).pool : 0;
    if (cost > corpCredits || (best.holds && cost >= best.rezCost)) continue;
    const up = set.map(c => c.instanceId);
    let h: Hold;
    try {
      h = ask(set.length ? withRootRezzed(state, server, up) : state, corpCredits - cost);
    } catch (e) {
      if (e instanceof WalkBudget) return best;
      throw e;
    }
    if (h.holds && (!best.holds || h.rezCost + cost < best.rezCost)) best = { ...h, rez: [...(h.rez ?? []), ...up], rezCost: h.rezCost + cost };
  }
  return best;
}

/** A copy of the board with these root cards of `server` marked rezzed (nothing paid, nothing triggered). */
export function withRootRezzed(state: GameState, server: string, ids: string[]): GameState {
  const sv = state.corp.servers[server];
  return { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [server]: { ...sv, root: sv.root.map(c => (ids.includes(c.instanceId) ? { ...c, isRezzed: true } : c)) } } } };
}

/** walkRunnerTurn with the server's root defences. */
const defendedTurn = (state: GameState, server: string, corpCredits: number): Hold =>
  withDefences(state, server, corpCredits, walkRunnerTurn(state, server, corpCredits), (board, credits) => walkRunnerTurn(board, server, credits, undefined, true));

/** walkThisRun with the server's root defences. */
const defendedRun = (state: GameState, server: string, opts: HoldOptions): Hold =>
  withDefences(state, server, opts.corpCredits ?? state.corp.credits, walkThisRun(state, server, { ...opts, rootDefences: false }), (board, corpCredits) => walkThisRun(board, server, { ...opts, corpCredits }));

/** Every subset of `list`, the empty one first. */
const subsets = <T>(list: T[]): T[][] => list.reduce<T[][]>((all, x) => [...all, ...all.map(s => [...s, x])], [[]]);

/**
 * The run stopper in the root of `server` (walk/stoppers.ts, the one collector), for withDefences' walks (`thisRun`: the
 * run under way). One at most: the walk gives the Runner one rerun after a stopper's end (Traversal `reopen`), so a second stopper would read as a lock.
 * Its worth lost is no part of the Corp's count of credits.
 */
function rootStopper(state: GameState, server: string, thisRun = false): WalkStopper[] {
  const mine = new Set(state.corp.servers[server]?.root.filter(stopsHere).map(c => c.instanceId));
  return serverStoppers(state, server, thisRun, card => CARDS[card.cardCode]?.stopper, () => 0, () => 0, true).filter(s => mine.has(s.id)).slice(0, 1);
}

/**
 * The board of the Runner's next turn (a turn that has not begun): the run under way over (afterRun: its rez cost
 * increase, boosts, flags and gained subroutines end with it, 6.8.5, 6.9.6d)
 * and the Runner cards' "once per turn" uses unused: the turn's flags reset as a turn passes, and the
 * engine names a card's once-per-turn use `once:<instance id>` or `once:<instance id>:<n>`, so the flags of that name on
 * the Runner's installed cards and identity are left out. The other flags stay: the Corp's that this turn's end reads
 * (Lightning Laboratory's, turnEndDerezPicks) and the rest. Once per board, on valueModel's memo.
 */
export function nextTurnBoard(state: GameState): GameState {
  const board = afterRun(state);
  return memo(board, 'nextTurnBoard', () => {
    const r = board.runner;
    const mine = new Set([...r.rig.programs, ...r.rig.hardware, ...r.rig.resources, ...(r.identity ? [r.identity] : [])].map(c => c.instanceId));
    const used = Object.keys(board.turnFlags).filter(k => mine.has(/^once:(.+?)(?::\d+)?$/.exec(k)?.[1] ?? ''));
    if (!used.length) return board;
    const turnFlags = { ...board.turnFlags };
    for (const k of used) delete turnFlags[k];
    return { ...board, turnFlags };
  });
}

/**
 * The board of the rest of the turn: the run under way over (its once-per-run uses and run flags gone, 6.8.5, 6.9.6d:
 * the run's rez cost increase among them, which rezCost adds to every ice), once per board on valueModel's memo (dropped
 * when the board is changed in place), so the memos keyed on it (turnIce, the break plans) serve every ask at one rez
 * window.
 */
export function afterRun(state: GameState): GameState {
  return state.activeRun ? memo(state, 'afterRun', () => ({ ...state, activeRun: null })) : state;
}

/** Counted with countingHold up: the rez budget its prices reach does not ask this count again (deal 2138's hang). */
const counted = <T>(f: () => T): T => (pricing().countingHold ? f() : withPricing({ countingHold: true }, f));

/** A copy-free view with this one ice standing in for its unrezzed self (iceCreditNeed reads the board for strength). */
function withIce(state: GameState, ice: CardInstance): GameState {
  const server = Object.values(state.corp.servers).find(v => v.ice.some(c => c.instanceId === ice.instanceId));
  if (!server) return state;
  return { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [server.id]: { ...server, ice: server.ice.map(c => (c.instanceId === ice.instanceId ? ice : c)) } } } };
}

const withServerIce = (state: GameState, id: string, ice: CardInstance[]): GameState => ({ ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [id]: { ...state.corp.servers[id], ice } } } });

// =====================================================================================================================
// The walk: the count as a model of the Runner's turn
// =====================================================================================================================
//
// With a rez set S, the Runner's turn is walked from public facts (10.2.2): for 'runnerTurn' from the board at its turn
// start (5.7.1: Botulus and Tranquilizer counters placed, Tranquilizer's and Lycian's derez), its clicks split between
// earning (runnerEarnings), the run and the clicks the run spends; for 'thisRun' from the run under way. The run meets
// the ice outermost first (6.9.2): unrezzed ice outside S is passed (6.9.2c), ice of S is rezzed as it is approached
// (6.4.3) and its rez-time facts apply (Flyswatter's purge); as an encounter begins the Runner may bypass it (6.5.8a-b: a
// bypass use is an option of the search with its true spends; S-Dobrado's first encounter is the run's rule).
// At each rezzed ice the Runner chooses which subroutines to break and how (a break plan from breakPlans, Botulus's
// counters, the ice's own click or credit ability), and the rest resolve in printed order against the state the walk
// carries (9.8.7b). Clicks, counters, grip cards and once-a-run uses are shared along the run (1.16.1: a cost is paid in
// full). The walk carries facts, never worths (ruling 5): it reads subroutineFacts, the card entries' holdFacts and
// breakPlans' credits and spends, and calls no price.
//
// The failed run. On the Runner's turn a run that ends before its
// breach (6.1.4) is not the end of the turn: the turn goes on from the state the run left and the target may be run
// again while clicks remain (the truth of `holds` is the whole turn: Ping's tag cleared before a second run,
// Thunderbolt's gained subroutine gone with its run). The Runner may let a run end on purpose (an ending subroutine left
// unbroken, an ending toll taken). What stays: the ice the Corp rezzed (their rez-time facts not repeated), the Corp's
// credits and lasting choices (Lycian's subtypes), an ice that trashed itself, the Runner's tags, grip, stack, counters,
// trashed cards and hosted credits. What ends with the run (6.8.5, 6.9.6d): the bad publicity fund (10.6.3b, 6.9.6b),
// Mayfly, Pressure Spike's use, the subroutine a rez gave for the run (Thunderbolt; 9.8.3e is where it sits). It is
// asked behind a gate (passes): only of a rez set a single run does not get through, so `need` and `margin` stay the
// single run's. Not counted (each errs as said):
//  - "X or end the run" is taken as the end (ruling 6; 1.14.5: the Corp chooses), so a stronger X (Ballista's program
//    trash, not modelled) is missed: toward "does not hold" (registry debt);
//  - the rez set is fixed and each ice of it is rezzed on the first run that approaches it with the Corp able to pay;
//    the Corp may decline a rez on the first run and make it on the second (6.4.3): toward "does not hold";
//  - Tatu-Bola's swap after it is passed (the Corp 4 richer, an unknown ice met on the next run): toward "does not hold";
//  - over several servers, a failed run on one server made only to drain the Corp for another is not walked (the Corp
//    may decline that rez; the fixed set cannot say so): a retry is on the same target, before the next one.
//
// The pool is not carried: each node works out the least credits in the Runner's pool that get it through from there
// (every effect on the pool is monotone: a payment adds, a condition sets a floor, a loss of n adds n above 0). So one
// pass answers the least the Runner must bring, for every click split, with no search over the credits.

/** The board the walk starts from: the rig, its counters, and the ice derezzed by then. */
export interface WalkStart {
  rig: CardInstance[];
  index: Map<string, number>;
  virus: number[];
  power: number[];
  derezzed: Set<string>;
  /** 'runnerTurn': the Runner's next turn (a run under way is not part of it). */
  runnerTurn: boolean;
  /** A turn's start (5.7.1) comes first: its counters placed, Lycian derezzed; false for the rest of a turn under way. */
  fresh: boolean;
  /** The ice the turn's end derezzes by the Corp's pick (turnEndDerezPicks; a fresh start only). */
  picked: string[];
  /**
   * The server whose first encounter this turn has its subroutines resolve as "Do 1 net damage" (HoldFacts
   * firstEncounterSwap: Tsakhia "Bankhar" Gantulga's chosen server, not yet met), from the board on a turn under way
   * or a run; a fresh start's choice is not made yet, so a caller that assumes one sets it (the Corp's question).
   */
  swap?: string;
}

/** Every way of taking `k` of `list`, in list order. */
const choose = <T>(list: T[], k: number): T[][] =>
  k === 0 ? [[]] : list.flatMap((x, i) => choose(list.slice(i + 1), k - 1).map(rest => [x, ...rest]));

/**
 * The ice the end of the Runner's turn derezzes by its next turn (HoldFacts.turnEndDerez, Lightning Laboratory), as the
 * ways it can go: with `count` or fewer rezzed on the server it was used on, all of them (one way); with more, the Corp
 * picks `count` of them (the engine asks the Corp; its AI's answer is a valuation pick the count cannot read), and each
 * pick is a way (ruling 8 (a): a server holds only if it holds for every pick). Only the
 * servers in `servers` are asked (no other server's walk reads that ice); [[]] when there is nothing to derez.
 */
export function turnEndDerezPicks(state: GameState, servers?: string[]): string[][] {
  let picks: string[][] = [[]];
  const ids = Object.keys(state.corp.servers);
  for (const a of state.corp.scoreArea) {
    const f = CARDS[a.cardCode]?.holdFacts?.turnEndDerez;
    const at = f ? turnFlag(state, `${f.flag}:${a.instanceId}`) : 0;
    const id = at > 0 ? ids[at - 1] : undefined;
    if (!f || id === undefined || (servers && !servers.includes(id))) continue;
    const up = (state.corp.servers[id]?.ice ?? []).filter(c => c.isRezzed).map(c => c.instanceId);
    const ways = up.length <= f.count ? [up] : choose(up, f.count);
    picks = picks.flatMap(p => ways.map(w => [...p, ...w]));
  }
  return picks;
}

/**
 * The walk's start: the run under way (`runnerTurn` false), the Runner's next turn, or (`fresh` false) the rest of this
 * turn. A next turn's start has the ice of `picked` derezzed (one way of turnEndDerezPicks; by default its first).
 */
export function walkStart(state: GameState, runnerTurn: boolean, fresh = runnerTurn, picked?: string[]): WalkStart {
  const rig = [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources];
  const index = new Map(rig.map((c, i) => [c.instanceId, i]));
  const virus = rig.map(c => counters(c, 'virus'));
  // A copy-breaker's faceup hosted copies ride in its power slot (BreakerFacts.breakByHostedCopy: Matryoshka holds
  // no power counters); a turn's start turns every copy faceup (its "when your turn begins", rules 5.7.1d)
  const copies = (c: CardInstance) => (c.hostedCards ?? []).filter(h => h.cardCode === c.cardCode && (runnerTurn && fresh ? true : !h.tokens?.facedown)).length;
  const power = rig.map(c => (CARDS[c.cardCode]?.runFacts?.breaker?.breakByHostedCopy ? copies(c) : counters(c, 'power')));
  const derezzed = new Set<string>();
  if (runnerTurn && fresh) {
    // When a turn ends, Lycian Multi-Munition derezzes itself: by the Runner's next turn it is unrezzed
    for (const sv of Object.values(state.corp.servers)) for (const c of sv.ice) if (c.isRezzed && iceFacts(state, c)?.turnEndDerezSelf) derezzed.add(c.instanceId);
    // 5.7.1d: the Runner's turn begins: Botulus and Tranquilizer place a counter, then Tranquilizer derezzes its host at 3
    rig.forEach((c, i) => {
      const t = CARDS[c.cardCode]?.holdFacts?.runnerTurnStart;
      if (!t) return;
      virus[i] += runnerTurnStartCountersOf(c.cardCode, 'virus');
      power[i] += runnerTurnStartCountersOf(c.cardCode, 'power');
      if (t.derezHostAt !== undefined && c.hostedOnId && virus[i] >= t.derezHostAt) derezzed.add(c.hostedOnId);
    });
  }
  // When the Runner's turn ends, Lightning Laboratory derezzes the ice of the Corp's pick: by its next turn it is unrezzed
  const pick = runnerTurn && fresh ? (picked ?? turnEndDerezPicks(state)[0]) : [];
  for (const id of pick) derezzed.add(id);
  const swap = runnerTurn && fresh ? undefined : swapPending(state, rig);
  return { rig, index, virus, power, derezzed, runnerTurn, fresh: runnerTurn && fresh, picked: pick, ...(swap ? { swap } : {}) };
}

/** The server a rig card's first-encounter swap still waits for this turn (WalkStart.swap), or undefined. */
function swapPending(state: GameState, rig: CardInstance[]): string | undefined {
  for (const c of rig) {
    const server = CARDS[c.cardCode]?.holdFacts?.firstEncounterSwap?.(state, c);
    if (server) return server;
  }
  return undefined;
}

/** The server's ice as the walk meets it, innermost first; inS and bypassed are set per rez set. */
export function walkIce(state: GameState, start: WalkStart, ice: CardInstance[]): WalkIce[] {
  // The subroutines broken on the encounter under way are this run's: a 'runnerTurn' question is about the
  // Runner's next turn, where every encounter is new (6.9.3)
  const encounter = start.runnerTurn ? undefined : state.activeRun?.encounter;
  // The Corp's identity: what ice of some subtypes gains when it is rezzed during a run (Thunderbolt Armaments)
  const anyIce = CARDS[state.corp.identity?.cardCode]?.holdFacts?.rezDuringRun?.anyIce;
  // The run under way locks the Runner's pool (Aircheck), for this run only
  const locked = !start.runnerTurn && runFlag(state, RunFlag.poolLocked) > 0;
  const breakCards = start.rig.flatMap((r, i) => (CARDS[r.cardCode]?.runFacts?.cardBreaks ? [i] : []));
  const trashers = start.rig.some(r => CARDS[r.cardCode]?.runFacts?.trashIce);
  return ice.map(c => {
    const rezzed = c.isRezzed && !start.derezzed.has(c.instanceId);
    // The Hush gate: a hushed ice's own abilities (its entry facts, its click break, its own break price) are none
    const facts = iceFacts(state, c);
    const choices = rezzed ? undefined : facts?.rezChoosesSubtypes;
    // An ice whose subtypes the Corp chooses at its rez is met without an earlier choice (the derez clears it)
    const up = choices ? { ...asRezzed(state, c), chosenSubtypes: undefined } : asRezzed(state, c);
    const view = withIce(state, up);
    const hostedHere = (f: (x: CardInstance) => boolean) => start.rig.flatMap((r, i) => (r.hostedOnId === c.instanceId && f(r) ? [i] : []));
    const bypassers = hostedHere(r => !!CARDS[r.cardCode]?.holdFacts?.hostBypass).map(i => {
      const b = CARDS[start.rig[i].cardCode].holdFacts!.hostBypass!;
      return { idx: i, per: b.creditsPerSubroutine, unless: b.unlessSubtype, program: cardDef(start.rig[i]).type_code === 'program' };
    });
    // A turn ahead meets every ice in an encounter of its own (6.9.3): the encounter under way's switches are not read
    const subs = plannedSubroutines(start.runnerTurn ? outsideEncounter(view) : view, up).map(sub => subroutineFacts(sub.label));
    const bioroid = clickBreaks(state, c);
    // The ice's break limit on a non-breaker's breaks this run (a turn's run is not the run under way); the break cards
    // (RunFacts.cardBreaks) asked each with itself, as the engine asks (a Corp card's lock on Runner cards, Trieste Model
    // Bioroids; a card stopped for the run, Hafrún)
    const roomView = start.runnerTurn && view.activeRun ? { ...view, activeRun: null } : view;
    const room = breakRoom(roomView, up, null);
    const stopped = breakCards.filter(i => breakRoom(roomView, up, start.rig[i]) === 0);
    const choice = encounterChoiceOf(state, c, facts);
    const trash = trashers && !runnerCannotTrash(up) ? trashStrength(roomView, up) : undefined;
    return {
      card: up,
      id: c.instanceId,
      rezzed,
      rezCost: rezCostOf(state, c),
      ...(rezzed || rezzableAside(state, c) ? {} : { unrezzable: true as const }),
      inS: false,
      subs,
      types: iceSubtypes(up, state),
      ...(room < Infinity ? { room } : {}),
      ...(stopped.length ? { stopped } : {}),
      botulus: hostedHere(r => !!CARDS[r.cardCode]?.holdFacts?.breaksHostSubroutine),
      bypassers,
      selfCredits: selfBreakCredits(state, c),
      bioroid,
      breakClicks: bioroid ? Array.from({ length: subs.length + 2 }, (_, y) => bioroidBreakClicks(up, y)) : [],
      anyBreaker: !iceScript(c)?.fracterOnly || !breakBlocker(state, c, null),
      rezFacts: facts?.rezDuringRun,
      // Mestnichestvo's loss needs a hosted advancement counter to remove (TollFacts.whileAdvanced)
      encounterFacts: facts?.encounter?.whileAdvanced && !(c.advancementCounters > 0) ? undefined : facts?.encounter,
      ...(facts?.pass ? { passFacts: facts.pass } : {}),
      ...choice,
      ...(trash ? { trash } : {}),
      ...(trash || choice.encounterChoice?.resolve ? { hosts: hostedHere(() => true) } : {}),
      noSpendFrom: facts?.resolvingNoSpend?.threatAtLeast,
      granters: hostedHere(r => !!getCardScript(r.cardCode)?.grantsIceSubtypes?.length),
      broken: encounter?.iceId === c.instanceId ? [...encounter.broken] : undefined,
      resolving: encounter?.iceId === c.instanceId && encounter.resolvingIndex !== null ? true : undefined,
      begun: encounter?.iceId === c.instanceId && (!encounter.onEncounterPending || encounter.resolvingIndex !== null) ? true : undefined,
      // AP and destroyer are printed subtypes only (iceSubtypes reads barrier, code gate and sentry, the ones a card grants)
      rezGains: anyIce && !iceHushed(state, c) && (cardDef(c).keywords ?? '').toLowerCase().split(/\s*-\s*/).some(k => anyIce.subtypes.includes(k)) ? subroutineFacts(anyIce.gains) : undefined,
      liability: !!facts?.rezBadPublicityOrTag,
      // Saci's credits go to the pool, which a run that locks it cannot spend from (Aircheck: "you cannot lose or spend
      // credits from your credit pool"; the "cannot" wins, 1.2.2): under the lock they pay nothing
      rezPays: locked ? [] : hostedHere(r => !!CARDS[r.cardCode]?.holdFacts?.hostRezPays).map(i => [i, CARDS[start.rig[i].cardCode].holdFacts!.hostRezPays!] as [number, number]),
      choices,
    };
  });
}

/**
 * The Corp's choice as the Runner encounters `ice` (WalkIce.encounterChoice): its own (`facts`, already empty
 * on a hushed ice: Anvil's, while the Corp has another installed card to trash) and a rezzed root card's of its server
 * that the ice gains (ZATO City Grid's; a hushed ice cannot gain it).
 */
function encounterChoiceOf(state: GameState, ice: CardInstance, facts: HoldFacts | undefined): Pick<WalkIce, 'encounterChoice'> {
  const sv = Object.values(state.corp.servers).find(v => v.ice.some(c => c.instanceId === ice.instanceId));
  const resolve = !!sv && !iceHushed(state, ice) && sv.root.some(c => c.isRezzed && CARDS[c.cardCode]?.holdFacts?.serverIceEncounter?.resolve);
  const unbreakable = !!facts?.encounterChoice?.unbreakable && Object.values(state.corp.servers).some(v => [...v.ice, ...v.root].some(c => c.instanceId !== ice.instanceId));
  return resolve || unbreakable ? { encounterChoice: { ...(resolve ? { resolve: true as const } : {}), ...(unbreakable ? { unbreakable: true as const } : {}) } } : {};
}

/**
 * A server's ice as met (walkIce), once per board, server and kind of start: serverHold's question and the run sequence's
 * ask it of the same boards (the 14:39Z ruling: gathered once; a turn's start or the rest of a turn (startKind), and the
 * key names the start's kind so a 'thisRun' start is never served the turn's ice). On valueModel's memo, so it is
 * dropped when the board is changed in place.
 */
function turnIce(state: GameState, start: WalkStart, server: string): WalkIce[] {
  const ice = state.corp.servers[server]?.ice ?? [];
  // A turn's-end pick of this server's ice (turnEndDerezPicks) is a different start for it
  const picked = start.picked.length ? ice.filter(c => start.picked.includes(c.instanceId)).map(c => c.instanceId) : [];
  return memo(state, `turnIce:${startKind(start)}:${server}${picked.length ? `:${picked}` : ''}`, () => walkIce(state, start, ice));
}


/** A start's kind in a memo key: 0 the run under way, 1 the next turn, 2 the rest of this turn. */
const startKind = (start: WalkStart): number => (!start.runnerTurn ? 0 : start.fresh ? 1 : 2);

/** The board with the encounter under way left out (its boosts and broken subroutines; the run's own kept), for reads of other ice. */
const outsideEncounter = (state: GameState): GameState => (state.activeRun?.encounter ? { ...state, activeRun: { ...state.activeRun, encounter: null } } : state);

/** The board with the hosted subtype-giving cards at rig indexes `off` taken off (for the ice's subtypes and plans). */
function without(state: GameState, start: WalkStart, off: number[]): GameState {
  if (!off.length) return state;
  const ids = new Set(off.map(i => start.rig[i].instanceId));
  return { ...state, runner: { ...state.runner, rig: { ...state.runner.rig, programs: state.runner.rig.programs.filter(c => !ids.has(c.instanceId)) } } };
}

/** The walk's board for `targets` (WalkBoard): everything the search reads, from the board. */
export function walkBoard(state: GameState, start: WalkStart, targets: WalkTarget[]): WalkBoard {
  // Each ice's break plans, by the number of subroutines, worked out once per board (time condition: not once per rez
  // set), on valueModel's memo (dropped when the board is changed in place, keyed by the pricing context);
  // by the walk's kind too, as its start reads the rig
  const cache = memo(state, `walkPlans:${startKind(start)}`, () => new Map<string, WalkPlan[]>());
  const plans: Record<string, WalkPlan[]> = {};
  const types: Record<string, string[]> = {};
  const ices = new Map(targets.flatMap(t => t.ice.map(i => [i.id, i] as const)));
  // The encounter's boosts last that encounter (3.9.5b): an ice other than the encountered one is met in an encounter of
  // its own, so its plans are worked out without this one (as iceCreditsAhead), the run's own boosts kept (runBoosts).
  // The encountered ice is a fact of the state and of the start's kind, which the memo key names
  const encountered = start.runnerTurn ? undefined : state.activeRun?.encounter?.iceId;
  const outside = outsideEncounter(state);
  for (const ice of ices.values()) {
    const n = ice.subs.length + (ice.rezGains ? 1 : 0);
    for (let mask = 0; mask < 1 << ice.granters.length; mask++) {
      const off = ice.granters.filter((_, k) => mask & (1 << k));
      const board = without(ice.id === encountered ? state : outside, start, off);
      for (const k of ['', ...(ice.choices ?? []).map((_, i) => String(i))]) {
        const card = k === '' ? ice.card : { ...ice.card, chosenSubtypes: ice.choices![Number(k)] };
        if (off.length || k !== '') types[`${ice.id}|${off}|${k}`] = iceSubtypes(card, board);
        for (let z = 1; z <= n; z++) {
          const key = `${ice.id}|${z}|${off}|${k}`;
          let list = cache.get(key);
          if (!list) cache.set(key, (list = planFor(board, start, card, z)));
          plans[key] = list;
        }
      }
    }
  }
  const borrows = [...ices.values()].some(i => i.subs.some(f => f.does.some(e => e.kind === 'borrow')));
  const rigHosts = rigHostsOf(start.rig);
  // Shred's first end on the run under way (the engine's RunFlag.shredArmed,
  // public), for both readings; X, the cards in the attacked server's root
  const run = start.runnerTurn ? undefined : state.activeRun;
  const shred = run && runFlagOf(run, RunFlag.shredArmed) > 0 ? { firstEnd: { x: state.corp.servers[run.server]?.root.length ?? 0 } } : {};
  const link = linkValue(state);
  return {
    badPublicity: state.corp.badPublicity,
    threat: threatLevel(state),
    hq: state.corp.hq.length,
    rd: corpDrawRoom(state),
    tags: state.runner.tags,
    grip: state.runner.grip.length,
    rig: start.rig.map(c => {
      const keywords = cardDef(c).keywords ?? '';
      return { trojan: /\btrojan\b/i.test(keywords), purgeTrash: !!CARDS[c.cardCode]?.holdFacts?.trashedOnPurge, counted: !!CARDS[c.cardCode]?.holdFacts?.breaksHostSubroutine || CARDS[c.cardCode]?.runFacts?.cardBreaks?.pay === 'counter' || /icebreaker/i.test(keywords) };
    }),
    ...breakCardsOf(start),
    ...keptOf(state, start, targets),
    ...fromGripOf(state, start, targets),
    ...iceTrashersOf(state, start),
    ...fullBreakGainsOf(start),
    lenders: borrows ? lenders(state, targets, start.derezzed) : [],
    plans,
    types,
    bypasses: bypassCards(state, start),
    ...firstIceOf(state, start),
    ...turnStartOf(state, start),
    ...swapOf(state, start),
    firstDraw: [...start.rig, state.runner.identity].reduce((n, c) => Math.max(n, (c && getCardScript(c.cardCode)?.modifiers?.firstBasicDraw) || 1), 1),
    runBegins: runBegins(state, start),
    // Rules 1.13.13: a rig card taken from the rig takes the cards installed on it, for both readings
    ...(rigHosts ? { rigHosts } : {}),
    ...shred,
    // Lucky Charm: the Runner may prevent a Corp card ending the run (WalkBoard.firstEnd.prevent), where Shred's is not armed
    ...(shred.firstEnd ? {} : preventerOf(state, start)),
    // The Runner's link, for a trace subroutine (WalkBoard.link)
    ...(link ? { link } : {}),
    // The additional cost to run each target (Cold Site Server, Reduced Service: the engine's additionalRunCost)
    ...runCostsOf(state, targets),
    // Argus Crackdown: damage on each successful run on a server protected by ice
    ...successDamageOf(state),
  };
}

/** The damage on each successful run, by server (WalkBoard.successDamage): the active Corp cards' successRunDamage on each server protected by ice. */
function successDamageOf(state: GameState): Pick<WalkBoard, 'successDamage'> {
  const facts = [state.corp.lockdown, state.corp.identity].flatMap(c => (c && CARDS[c.cardCode]?.successRunDamage ? [CARDS[c.cardCode]!.successRunDamage!] : []));
  if (!facts.length) return {};
  const n = facts.reduce((x, f) => x + f.n, 0);
  const out: Record<string, { n: number; type: 'net' | 'meat' | 'core' }> = {};
  for (const [id, sv] of Object.entries(state.corp.servers)) if (sv.ice.length) out[id] = { n, type: facts[0].type };
  return { successDamage: out };
}

/** A rig card that may prevent a Corp card ending the run now (the engine's preventsEndRun: Lucky Charm), by rig index. */
function preventerOf(state: GameState, start: WalkStart): Pick<WalkBoard, 'firstEnd'> {
  const idx = start.rig.findIndex(c => getCardScript(c.cardCode)?.preventsEndRun?.(state, c));
  return idx >= 0 ? { firstEnd: { x: 0, prevent: idx } } : {};
}

/** The additional cost to run each target server (6.9.1a; WalkBoard.runCosts), the servers with one only. */
function runCostsOf(state: GameState, targets: WalkTarget[]): Pick<WalkBoard, 'runCosts'> {
  // One scan first: most boards hold no card with an additional run cost (the engine's modifiers.runCost)
  if (!activeCards(state).some(c => getCardScript(c.cardCode)?.modifiers?.runCost)) return {};
  const costs: Record<string, { clicks: number; credits: number }> = {};
  for (const t of targets) {
    const cost = additionalRunCost(state, t.server);
    if (cost.clicks || cost.credits) costs[t.server] = cost;
  }
  return Object.keys(costs).length ? { runCosts: costs } : {};
}

/** The rig's break cards (WalkBoard.breakCards: RunFacts.cardBreaks), by rig index; a chosen-ice card without a chosen ice is none. */
function breakCardsOf(start: WalkStart): Pick<WalkBoard, 'breakCards'> {
  const breakCards = start.rig.flatMap((c, idx) => {
    const f = CARDS[c.cardCode]?.runFacts?.cardBreaks;
    if (!f || (f.chosenIce && !c.chosenCardId)) return [];
    return [{ idx, per: f.per, pay: f.pay, ...(f.afterFirst ? { afterFirst: true as const } : {}), ...(f.chosenIce ? { ice: c.chosenCardId } : {}) }];
  });
  return breakCards.length ? { breakCards } : {};
}

/** The break plans of `ice` with a program installed at it (KeptUse), as the walk spends any plan's: its credits, and the counters of the rig's cards; none where no subroutine is left to break. */
const passOf = (start: WalkStart, ice: CardInstance, use: KeptUse): { plans?: WalkPlan[] } => (use.left ? { plans: planFor(use.board, start, ice, use.left, use.program.instanceId) } : {});

/** The rig's kept search cards with the rezzed ice of the targets each opens (WalkBoard.kept). */
function keptOf(state: GameState, start: WalkStart, targets: WalkTarget[]): Pick<WalkBoard, 'kept'> {
  const kept = keptCards(state).flatMap(card => {
    const idx = start.index.get(card.instanceId);
    if (idx === undefined) return [];
    const ice = targets.flatMap(t => t.ice.flatMap(i => {
      const uses = i.rezzed ? keptUses(state, i.card, card) : [];
      return uses.length ? [[i.id, uses.map(use => ({ credits: use.fetch, ...passOf(start, i.card, use), program: use.program.cardCode, ...(use.trash ? { trash: start.index.get(use.trash.instanceId) } : {}) }))] as const] : [];
    }));
    return ice.length ? [{ idx, ice: Object.fromEntries(ice) }] : [];
  });
  return kept.length ? { kept } : {};
}

/** The rezzed ice of the targets a program of the grip opens in the run (WalkBoard.fromGrip). */
function fromGripOf(state: GameState, start: WalkStart, targets: WalkTarget[]): Pick<WalkBoard, 'fromGrip'> {
  const ice = targets.flatMap(t => t.ice.flatMap(i => {
    const use = i.rezzed ? gripUse(state, i.card) : undefined;
    return use ? [[i.id, { credits: use.fetch, ...passOf(start, i.card, use), program: use.program.cardCode, worth: use.worth, ...(use.ifIn ? { ifIn: use.ifIn } : {}), ...(use.again ? { again: use.again } : {}), ...(use.trash ? { trash: start.index.get(use.trash.instanceId) } : {}) }] as const] : [];
  }));
  return ice.length ? { fromGrip: Object.fromEntries(ice) } : {};
}

/** The strength an ice trasher meets `ice` at (WalkIce.trash), and with its server's other ice gone where that differs. */
function trashStrength(state: GameState, ice: CardInstance): NonNullable<WalkIce['trash']> {
  const strength = iceStrength(state, ice);
  const at = Object.entries(state.corp.servers).find(([, sv]) => sv.ice.some(i => i.instanceId === ice.instanceId));
  if (!at || at[1].ice.length < 2) return { strength };
  const alone = iceStrength({ ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [at[0]]: { ...at[1], ice: [ice] } } } }, ice);
  return alone === strength ? { strength } : { strength, alone };
}

/** The rig's ice trashers and what lowers an ice for them (WalkBoard.iceTrashers), by rig index; none without a trasher. */
function iceTrashersOf(state: GameState, start: WalkStart): Pick<WalkBoard, 'iceTrashers'> {
  const rig = start.rig.map((card, idx) => ({ card, idx, facts: CARDS[card.cardCode]?.runFacts }));
  const crews = rig.flatMap(({ card, idx, facts }) => {
    if (!facts?.trashIce) return [];
    return [{ idx, ...facts.trashIce, lower: facts.lowerForTrash?.strength ?? 0, spent: loweringSpent(state, card) }];
  });
  if (!crews.length) return {};
  return {
    iceTrashers: {
      crews,
      charms: rig.flatMap(({ idx, facts }) => (facts?.lowerForTrash?.pay === 'removed' ? [{ idx, lower: facts.lowerForTrash.strength }] : [])),
      counters: rig.flatMap(({ idx, facts }) => (facts?.lowerPerCounter ? [idx] : [])),
    },
  };
}

/** The rig's cards that gain a power counter by a full break (WalkBoard.fullBreakGains: Curupira, Lobisomem), by rig index. */
function fullBreakGainsOf(start: WalkStart): Pick<WalkBoard, 'fullBreakGains'> {
  const gains = start.rig.flatMap((c, idx) => {
    const f = CARDS[c.cardCode]?.runFacts?.fullBreakGains;
    return f ? [{ idx, ...(f.fits?.subtype ? { subtype: f.fits.subtype } : {}) }] : [];
  });
  return gains.length ? { fullBreakGains: gains } : {};
}

/** The rig's bypass cards (WalkBoard.bypasses): bypassModes on the board, by rig index. */
function bypassCards(state: GameState, start: WalkStart): BypassCard[] {
  const out: BypassCard[] = [];
  for (const m of bypassModes(state, [])) {
    const idx = start.index.get(m.id)!;
    let card = out[out.length - 1];
    if (!card || card.idx !== idx) out.push((card = { idx, modes: [] }));
    card.modes.push({ met: m.met, counter: m.cost.counter, once: m.cost.once?.per, free: m.free, spent: !!(m.cost.trashed || m.cost.removed) });
  }
  return out;
}

/** The ice of WalkStart.swap's server and the subroutine each of its subroutines resolves as (WalkBoard.swapFirst). */
function swapOf(state: GameState, start: WalkStart): Pick<WalkBoard, 'swapFirst'> {
  const ice = start.swap ? (state.corp.servers[start.swap]?.ice ?? []) : [];
  return ice.length ? { swapFirst: { ice: ice.map(c => c.instanceId), sub: subroutineFacts(SWAP_LABEL) } } : {};
}

/** The run under way's first-ice uses (WalkBoard.firstIce), 'thisRun' only; the count keyed up to one past the last use's. */
function firstIceOf(state: GameState, start: WalkStart): Pick<WalkBoard, 'firstIce'> {
  // Alarm Clock's use outlives the card (a delayed conditional ability, rules 9.6.13, 9.10.1): no rig index to drop it by
  const uses = start.runnerTurn ? [] : runFirstIceUses(state);
  return uses.length ? { firstIce: { uses, cap: Math.max(...uses.map(u => u.at)) + 1 } } : {};
}

/**
 * The run a rig card begins as the Runner's turn begins (WalkBoard.turnStart; HoldFacts
 * turnStartRun), its first-ice uses runFirstIceUses' (the one owner) on a run that card began. Only on a fresh start
 * asked before 5.7.1d: the Corp's turn, or the window before the Runner's turn formally
 * begins (5.7.1b, `runner_turn_start`); after it the run was declined or is the run under way. One run.
 */
function turnStartOf(state: GameState, start: WalkStart): Pick<WalkBoard, 'turnStart'> {
  if (!start.runnerTurn || !start.fresh) return {};
  if (!runnerTurnToBegin(state)) return {};
  const card = start.rig.find(c => CARDS[c.cardCode]?.holdFacts?.turnStartRun);
  if (!card) return {};
  const server = CARDS[card.cardCode].holdFacts!.turnStartRun!.server;
  if (!state.corp.servers[server]) return {};
  const uses = runFirstIceUses(state, { eventCode: null, runEffects: [card] });
  return { turnStart: { server, uses, cap: uses.length ? Math.max(...uses.map(u => u.at)) + 1 : 0 } };
}

/**
 * The rig's cards that act as a run begins (WalkBoard.runBegins), from the board: Side Hustle's credits as they stand;
 * Knickknack's first run of the turn over from the rest of a turn where a run has begun this turn ("The first time each
 * turn a run begins" counts the turn's runs, in play or not, so a Knickknack installed after a run gets none this turn:
 * rules 9.3.2b, 9.6.5b and the example under 10.11.5; the engine's firstEachTurn count).
 */
function runBegins(state: GameState, start: WalkStart): RunBegin[] {
  const begun = start.runnerTurn && !start.fresh && state.runsThisTurn.length > 0;
  return start.rig.flatMap((c, idx) => {
    const f = CARDS[c.cardCode]?.holdFacts;
    if (!f?.runBeginCredits && !f?.firstRunTrashForCost) return [];
    const out: RunBegin = { idx };
    if (f.runBeginCredits) out.credits = { hosted: hosted(c), ...f.runBeginCredits };
    if (f.firstRunTrashForCost) {
      out.trashForCost = { draw: f.firstRunTrashForCost.draw, costs: start.rig.map(r => cardDef(r).cost ?? 0), used: begun };
    }
    return [out];
  });
}

/**
 * breakPlans for `z` of the ice's subroutines, as the walk spends them (rig indexes). A plan's discards are bounded by
 * the cards the Runner can come to hold this turn, the grip and the stack (PlanView): the walk draws before a run and
 * checks the grip as it spends (Walk.usable). `fetched`: a program installed on the way (passOf), no card of the walk's rig:
 * its breaker index is -1 and the counters it comes with are its own, not those of a copy in the rig.
 */
function planFor(board: GameState, start: WalkStart, card: CardInstance, z: number, fetched?: string): WalkPlan[] {
  // The lowering cards' counters at the walk's start (Leech), spent by the walk as it goes (Walk.usable)
  const lowers = lowerView(start.rig, (_, i) => start.virus[i]);
  // The copy-breakers' faceup copies at the walk's start (walkStart's power slot), and a turn's run is not the
  // run under way (its break limits are that run's)
  const copies = new Map(start.rig.flatMap((c, i) => (CARDS[c.cardCode]?.runFacts?.breaker?.breakByHostedCopy ? [[c.instanceId, start.power[i]] as const] : [])));
  const view = { gripCards: board.runner.grip.length + board.runner.stack.length, lowers, ...(copies.size ? { copies } : {}), ...(start.runnerTurn ? { nextRun: true as const } : {}) };
  return breakPlans(withIce(board, card), card, z, view).flatMap(({ plan: p, spends }) => {
    const own = p.breaker.instanceId === fetched;
    const breaker = own ? -1 : start.index.get(p.breaker.instanceId);
    if (breaker === undefined) return [];
    const c = spends.counters?.cardId === fetched ? undefined : spends.counters;
    const idx = c ? start.index.get(c.cardId) : undefined;
    return [{
      breaker,
      credits: p.credits,
      stealth: spends.stealthCredits ?? 0,
      counter: c && idx !== undefined ? { idx, kind: c.kind, n: c.n } : undefined,
      ...(spends.lowers ? { lower: { idxs: spends.lowers.cards.flatMap(id => start.index.get(id) ?? []), n: spends.lowers.n } } : {}),
      grip: spends.gripCards ?? 0,
      mayfly: !own && !!spends.trashesBreaker,
      spike: !!spends.oncePerRun,
    }];
  });
}

/** The Corp's reading: the least pool that gets the Runner through. */
const corpReading: Reading<number> = {
  fail: FAIL,
  flatline: FAIL,
  runner: (a, b) => Math.min(a, b),
  corp: (a, b) => Math.max(a, b),
  payPool: (ws, n, then) => then(ws) + n,
  lose: (ws, n, then) => lose(then(ws), n),
  gain: (ws, n, then) => Math.max(0, then(ws) - n),
  // A condition on the pool: the run goes on with a pool over the bound, or ends with one at most it (the ended way only
  // where the rest of the turn needs no more than that); the end is walked first
  creditsAtMost: (ws, n, next, end) => {
    const ended = end();
    return Math.min(Math.max(next(ws), n + 1), ended <= n ? ended : FAIL);
  },
  corpRicher: (ws, next, end) => {
    const ended = end();
    return Math.min(Math.max(next(ws), ws.corp), ended < ws.corp ? ended : FAIL);
  },
  breach: () => 0,
  end: () => FAIL,
  cutsEnding: true,
  keysClicks: false,
  keyTail: () => '',
  // The rows whose other branch is the Runner's: the Corp's reading leaves them out
  leavesOut: true,
  jackOut: false,
  orEndTakesEnd: true,
  noStealEnds: true,
  trashForCostBound: true,
  chance: (_p, _yes, no) => no(),
  // Reading.floor: no value is below 0. breach is 0 and fail, flatline and end are FAIL (+Infinity); gain keeps
  // max(0, ..); creditsAtMost and corpRicher take a min of a max over values already >= 0 (n + 1 and ws.corp >= 0);
  // payPool adds n >= 0 (a run's extra cost, 2 for a tag, pay()'s remainder) and lose adds n >= 0 (parsed counts,
  // tolls, and `later`, earn[e] - earn[0], with runnerEarnings nondecreasing in clicks); chance reads `no` alone. Pinned
  // by tests/helpers/corpFloor.ts over the hold walk tests' boards.
  floor: 0,
};

/** The Corp's reading where a stopper can end the run: the rerun after it reads the clicks left, so the memo keys carry them, and makes the walk large enough to need a budget. */
const stopperReading: Reading<number> = { ...corpReading, keysClicks: true, budget: WALK_BUDGET };
/** The same for the run under way alone: a run after the stopper's end is another run. */
const oneRunReading: Reading<number> = { ...stopperReading, grain: 'noRerun' };

/** The walk (exported with its parts for tests/holdWalkReference.test.ts, the brute-force reference): the traversal under the Corp's reading. */
export class Walk extends Traversal<number> {
  constructor(board: WalkBoard, targets: SearchTarget[], memo?: Map<string, number>, retries?: boolean, draws?: WalkDraws, rerun = true) {
    super(!targets.some(t => t.stoppers?.length) ? corpReading : rerun ? stopperReading : oneRunReading, board, targets, memo, retries, draws);
  }
}

/** Every ice a borrow may lend from, in board order: the walked ice as met, the rest as the board has it at the walk's start. */
function lenders(state: GameState, targets: WalkTarget[], derezzed: Set<string>): Lender[] {
  const walked = new Map(targets.flatMap(t => t.ice.map(x => [x.id, x] as const)));
  return lenderViews(state, walked, derezzed).flatMap(v => (walked.has(v.id) ? [v.walked!] : v.unwalked ? [v.unwalked] : []));
}

/**
 * Each ice of the board as a lender both ways, in board order: as met when `walked` holds it, and as the board has it at
 * the walk's start (rezzed ice only, less the ice the start derezzes, WalkStart.derezzed: Lycian derezzes itself "when a
 * turn ends", the Corp's (5.6.3d) or the Runner's (5.7.2d), and Tranquilizer's host).
 * Known gap: Lightning Laboratory's pick is read on the asked servers only (turnEndDerezPicks), so a lender on another
 * server it derezzes still lends.
 */
function lenderViews(state: GameState, walked: Map<string, WalkIce>, derezzed: Set<string>): { id: string; walked?: Lender; unwalked?: Lender }[] {
  // A borrowing subroutine (Mycoweb's own) lends nothing, read from its facts (subroutineFacts' borrow), not its text
  const facts = (c: CardInstance) => iceSubroutines(state, c).map(sub => subroutineFacts(sub.label)).filter(f => !f.does.some(e => e.kind === 'borrow'));
  const out: { id: string; walked?: Lender; unwalked?: Lender }[] = [];
  for (const sv of Object.values(state.corp.servers)) {
    for (const c of sv.ice) {
      const w = walked.get(c.instanceId);
      out.push({
        id: c.instanceId,
        walked: w ? { id: c.instanceId, rezzed: w.rezzed, types: w.types, facts: facts(w.card) } : undefined,
        unwalked: c.isRezzed && !derezzed.has(c.instanceId) ? { id: c.instanceId, rezzed: true, types: iceSubtypes(c, state), facts: facts(c) } : undefined,
      });
    }
  }
  return out;
}

/**
 * The run-time credits on the Runner's cards, split with no overlap (each credit counted once):
 * `stealth`, the credits on stealth cards, which pay a plan's stealth part (Corsair) and, during a run, any other cost
 * too; `hosted`, the credits on the other cards that pay during runs, any cost but a stealth part. On the Runner's turn,
 * the rig's (runStealthCredits' stealth cards; Methuselah, Touchstone); during the run under way, the engine's: its run payers
 * (availableCredits less the pool it counts, none with the pool locked, and the fund; Trick Shot's and Aircheck's
 * hosted credits too) and its stealth credits. `programs`: the credits on cards that pay only programs' costs
 * (Trickster Taka, Mantle; rules 1.10.4b), in neither of the others. Read by the turn's first state and the run under way alike.
 */
function runCredits(state: GameState, start: WalkStart, servers?: string[]): { hosted: number; stealth: number; programs: number } {
  const run = state.activeRun;
  // Cezve's credits count where a run of the turn is on a central server (all of them, whichever run spends them: an
  // over-count for a turn that runs a remote and a central, a declared approximation)
  const central = run && !start.runnerTurn ? isCentral(run.server) : !servers || servers.some(isCentral);
  const kindOf = (c: CardInstance) => runCreditKind(c, central, programRunCreditsOf(c.cardCode));
  if (run && !start.runnerTurn) {
    const stealth = stealthCredits(state);
    const pool = runFlagOf(run, RunFlag.poolLocked) > 0 ? 0 : state.runner.credits;
    // The credits that pay only programs' costs (runCreditKind's `programs`, as the engine's paysFor lets them pay
    // a program now: Taka during a run, Mantle) are their own sum; the engine's general and stealth sums hold none of them
    const programs = start.rig.filter(c => kindOf(c) === 'programs' && getCardScript(c.cardCode)?.paysFor?.(state, c, { kind: 'program', card: c })).reduce((n, c) => n + counters(c, 'credit'), 0);
    return { hosted: availableCredits(state, 'runner') - pool - run.bonusCredits - (run.badPublicityCredits ?? 0) - stealth, stealth, programs };
  }
  const sum = (kind: RunCreditKind) => start.rig.filter(c => kindOf(c) === kind).reduce((n, c) => n + counters(c, 'credit'), 0);
  return { hosted: sum('hosted'), stealth: sum('stealth'), programs: sum('programs') };
}

/** The rig indexes the run under way trashes as it ends (trashAtRunEnd: Mayfly used, "When this run ends, trash this program"): a later use costs no second trash. */
const runMayfly = (state: GameState, start: WalkStart): number[] =>
  state.activeRun && !start.runnerTurn ? start.rig.flatMap((c, i) => (state.activeRun!.trashAtRunEnd.includes(c.instanceId) ? [i] : [])) : [];

/**
 * The walk's first state on the Runner's turn: `clicks` for the turn, the rest from the board at its start. From the rest
 * of a turn (a start not `fresh`), the turn's first basic draw is taken if it was (5.2.7c; WalkBoard.firstDraw).
 */
export function firstState(state: GameState, start: WalkStart, clicks: number, corp: number, servers?: string[]): WalkState {
  return {
    clicks,
    tags: state.runner.tags,
    grip: state.runner.grip.length,
    stack: state.runner.stack.length,
    drew: start.runnerTurn && !start.fresh && turnFlag(state, TurnFlag.basicDraws) > 0,
    chose: [],
    corp,
    fund: 0,
    ...runCredits(state, start, servers),
    virus: start.virus,
    power: start.power,
    gone: [],
    up: [],
    spike: false,
    mayfly: runMayfly(state, start),
    bp: 0,
    trashed: [],
    moved: false,
    runs: 0,
    used: [],
    usedRun: [],
    enc: 0,
    ...(start.swap ? { swap: true as const } : {}),
  };
}

/** What one turn's search reads besides its targets: the gathered board, the clicks and what they earn, the first state. */
interface TurnInput {
  board: WalkBoard;
  /** runnerEarnings: what the Runner earns with k clicks. */
  earn: number[];
  maxClicks: number;
  /** The first state, its clicks set per split. */
  first: WalkState;
}

/** The turn's input from the board (gathering: the only part of a question that reads `state`). */
function turnInput(state: GameState, start: WalkStart, targets: WalkTarget[], corp: number, from: TurnFrom = nextTurn(state)): TurnInput {
  return { board: walkBoard(state, start, targets), earn: runnerEarnings(state, from), maxClicks: from.clicks, first: firstState(state, start, from.clicks, corp, targets.map(t => t.server)) };
}

/**
 * The Corp's HQ size as a walk of `targets` reads it, so that boards differing in HQ size alone ask the same
 * question: the size, no more than the largest threshold a reader asks (walk/traversal.ts hqScan names the readers and
 * the changers; tests/f241HqKey.test.ts and tests/r290CorpHqDraw.test.ts pin each), plus, where HQ can shrink before a
 * later read (Anemone's, Boto's, a stopper's or Shred's trash), the most cards that can leave it, so that a
 * board at or above the key reads every threshold alike on every line. Piranhas' threshold is the grip and the stack + 1
 * (the walk raises the grip only by draws from the stack: the Corp's reading bounces no card to the grip). The runs are
 * the Runner's clicks for the turn (`clicks`: each run takes one) and the turn-start run. A Corp draw only grows HQ, so it needs no more.
 */
export function hqAsRead(board: WalkBoard, targets: (WalkTarget | SearchTarget)[], first: WalkState, lent: SubFacts[], clicks: number): number {
  const scan = hqScan(board, targets, lent, Math.max(1, clicks + (board.turnStart ? 1 : 0)));
  const most = Math.max(scan.fixed, scan.grip ? first.grip + first.stack + 1 : 0);
  return Math.min(board.hq, most + (scan.useful ? scan.drops : 0));
}

/**
 * The least the Runner must bring for one turn through `targets`, in the budget's units (over the whole turn: a run that
 * ends may be followed by another): over every split of its clicks, the pool the walk needs plus what the
 * clicks it doesn't earn with would have earned (runnerEarnings).
 */
function turnNeed(input: TurnInput, targets: SearchTarget[], memo?: Map<string, number>, retries = false): number {
  return walkNeed(input, new Walk(input.board, targets, memo, retries), targets.length);
}

/**
 * The memos of one question's walks, one per kind: the single-run walk and the retry
 * walk never share a key, as a single run's value with FAIL at a run's end is not the turn's.
 */
interface WalkMemos {
  one: Map<string, number>;
  turn: Map<string, number>;
  /** The bracketing walks' (needAtMost), per draws mode and kind. */
  bounds: Record<'none' | 'grow', { one: Map<string, number>; turn: Map<string, number> }>;
}
const walkMemos = (): WalkMemos => ({ one: new Map(), turn: new Map(), bounds: { none: { one: new Map(), turn: new Map() }, grow: { one: new Map(), turn: new Map() } } });

/**
 * Whether one turn's walk of `targets` needs at most `budget` (the gate's question). Where the Corp's draws move
 * HQ before a read (Traversal.drawsRead), the exact walk, in which the Runner may break a draw, can cost many times the
 * walk without it; it is bracketed first by the walk that never grows HQ (at most the exact need) and the one that
 * grows it with no break (at least the exact need), and asked only where the budget falls between them. The verdict is
 * the exact walk's.
 */
function needAtMost(input: TurnInput, targets: SearchTarget[], budget: number, memos: WalkMemos, retries: boolean): boolean {
  const kind = retries ? 'turn' : 'one';
  const exact = new Walk(input.board, targets, memos[kind], retries);
  if (exact.drawsRead) {
    if (walkNeed(input, new Walk(input.board, targets, memos.bounds.none[kind], retries, 'none'), targets.length) > budget) return false;
    if (walkNeed(input, new Walk(input.board, targets, memos.bounds.grow[kind], retries, 'grow'), targets.length) <= budget) return true;
  }
  return walkNeed(input, exact, targets.length) <= budget;
}

/**
 * The gate: whether one Runner turn gets through `targets` within `budget`. A single run per target
 * first: if it gets through, so does the turn (a single run is one of its lines), and no retry is asked. Only where it
 * falls short is the retry walk asked, exact (no bound, no cut but the `moved` one). No bypass price is added (a bypass
 * is an option of the walk with its spends).
 */
function passes(input: TurnInput, targets: SearchTarget[], budget: number, memos: WalkMemos): boolean {
  return needAtMost(input, targets, budget, memos, false) || needAtMost(input, targets, budget, memos, true);
}

/** turnNeed with its walk made (reachOrder shares a walk's memo with the walks that read the same). */
function walkNeed(input: TurnInput, walk: Walk, runs: number): number {
  const { earn, first } = input;
  const c = Math.max(0, input.maxClicks);
  // A turn-start run on the first target costs no click, so every click may earn
  const free = walk.startsTurn ? 1 : 0;
  let need = FAIL;
  for (let e = 0; e + runs - free <= c; e++) {
    const ws = { ...first, clicks: c - e };
    const v = free ? Math.min(walk.turn(ws), walk.fromTurnStart(ws, earn[e] - earn[0])) : walk.turn(ws);
    need = Math.min(need, v + earn[Math.max(0, c - 1)] - earn[e]);
  }
  return need;
}

/** The Corp's credits through the walk: the rez budget asked, or its credits and every rez it could make (as the oracle). */
export function corpStart(state: GameState, ice: WalkIce[], corpCredits: number): number {
  return Number.isFinite(corpCredits) ? corpCredits : state.corp.credits + ice.filter(c => !c.rezzed && !c.unrezzable).reduce((n, c) => n + c.rezCost, 0);
}

/** The board a rez set's bypass fit reads: the ice rezzed at the walk's start and the set's (as runBypasses read it). */
function bypassBoard(state: GameState, serverId: string, ice: WalkIce[], set: Set<string>): GameState {
  const server = state.corp.servers[serverId];
  return withServerIce(state, serverId, server.ice.map((c, i) => ({ ...c, isRezzed: ice[i].rezzed || set.has(c.instanceId) })));
}

/** The most rig bypass modes a fit mask holds (a 32-bit int's bits short of the sign). */
export const MAX_FIT_MODES = 30;

/**
 * Per ice of the server on `board`, the mask of the rig bypass modes (WalkBoard.bypasses, flattened) that fit it
 * (bypassModes; rezzed ice only: the Runner fits what it sees); undefined without a rig bypass card.
 */
export function fitMasks(board: GameState, serverId: string): number[] | undefined {
  const ice = board.corp.servers[serverId]?.ice ?? [];
  const modes = bypassModes(board, ice.filter(c => c.isRezzed));
  if (!modes.length) return undefined;
  // Guard: a mask is `1 << k`, so more than 30 modes would wrap (tests/runnerWalkFacts.test.ts: the pool's most is far under)
  if (modes.length > MAX_FIT_MODES) throw new Error(`fitMasks: ${modes.length} bypass modes, over the masks' ${MAX_FIT_MODES}`);
  return ice.map(c => modes.reduce((m, x, k) => (x.fits.includes(c.instanceId) ? m | (1 << k) : m), 0));
}

/** A run of the walk's turn on `server` with `set` to rez: its ice as met, each with the bypass modes that fit it (6.5.8a). */
export function runTarget(state: GameState, base: WalkIce[], server: string, set: Set<string>): WalkTarget {
  const fits = base.length ? fitMasks(bypassBoard(state, server, base, set), server) : undefined;
  const ice = base.map((c, i) => ({ ...c, inS: set.has(c.card.instanceId), ...(fits ? { fits: fits[i] } : {}) }));
  const approach = serverTolls(state, server, false);
  return { server, ice, ...(approach.length ? { approach } : {}) };
}

/**
 * The approach tolls of `server` (HoldFacts.approach with a toll; 6.9.4g), plain data for the question: the one collector's
 * (walk/tolls.ts serverApproachTolls, read by the Runner's prices too). `thisRun` past the approach of the run
 * under way on it: only the tolls still to pay; `false` (the Corp's planning, a later run) keeps every toll.
 */
export function serverTolls(state: GameState, server: string, thisRun: boolean): TollFacts[] {
  return serverApproachTolls(state, server, thisRun, approachFacts);
}

/**
 * One 'runnerTurn' question, gathered (ruling 4.3): the server's ice as met with no rez
 * set, the board the search reads, and each rez set the Corp can afford (its mask over the ice, its rez cost, the ice its
 * bypasses skip and their price; the empty set always, as `entries` may need it). The search reads this and nothing else,
 * so the question is its own cache key: equal questions are equal answers, whichever board asked.
 */
export interface TurnQuestion extends TurnInput {
  server: string;
  budget: number;
  ice: SearchIce[];
  /**
   * Each rez set: its mask, what it takes from the Corp's pool (rezSetPricer), whether affordable, per ice the bypass
   * modes that fit (runTarget), and per ice its pool part where a set pays some of it another way (`costs`).
   */
  sets: { mask: number; rez: number; affordable: boolean; fits?: number[]; costs?: number[] }[];
  /** The server's approach tolls (serverTolls), the same for every set. */
  approach?: TollFacts[];
  /** The server's root stopper (rootStopper; `rootDefences` asked), the same for every set. */
  stoppers?: WalkStopper[];
}

/** A question's answer: the set that holds (its index in `sets`), or the one that asks the most, and its need. */
interface TurnAnswer {
  holds: boolean;
  set: number;
  need: number;
  /** The walk work the answer cost (charged back when asked again: walk/traversal.ts walkWork). */
  work: WalkWork;
  /** No answer: a walk went over its budget (WalkBudget), thrown again when asked again. */
  over?: WalkBudget;
  /** The run sequence as far as it has been walked (sequenceTo), each step's verdict and walk work kept. */
  steps?: SequenceStep[];
}

/** One step of the run sequence: whether one more run gets in, and the walk work it cost (charged back when read again). */
interface SequenceStep {
  passed: boolean;
  work: WalkWork;
}

/** Answers per decision (ruling 4.3: never across decisions): keyed by the decision's anchor, so they die with it. */
const turnAnswers = new WeakMap<object, Map<string, TurnAnswer>>();
/** Questions asked and searched (the cache's hits are asked less searched), for the time report and its test. */
export const holdCacheStats = { asked: 0, searched: 0 };

/** The question as its key: every value it holds (a non-finite number by name; a Set, Map or function is refused). */
export function questionKey(q: unknown): string {
  return JSON.stringify(q, (_, v) => {
    if (typeof v === 'number' && !Number.isFinite(v)) return `#${v}`;
    if (v instanceof Set || v instanceof Map || typeof v === 'function') throw new Error('hold question: not plain data');
    return v;
  });
}

/** walkPick's question (exported for tests/f146HoldQuestion.test.ts: byte-equal to the parent's). */
export function turnQuestion(state: GameState, server: string, corpCredits: number, from: TurnFrom, picked?: string[], rootStops = false): TurnQuestion {
  const all = state.corp.servers[server]?.ice ?? [];
  const start = walkStart(state, true, !from.rest, picked);
  const base = turnIce(state, start, server);
  const n = Math.min(all.length, 10);
  const sets: TurnQuestion['sets'] = [];
  // RunTarget's fits without a board per set where none can fit (bypassModes' count reads the rig alone; a set's
  // bypassBoard changes the server's ice); its approach tolls are every set's, asked once below
  const fitting = base.length > 0 && bypassModes(state, []).length > 0;
  // What each set takes from the Corp's pool (rezPayment.ts, the one owner of the ways to pay: a forfeit for Biawak's
  // 10 while the Corp is short, Mahkota Langit Grid's hosted credits), each ice's part for the walk's own payments
  const price = rezSetPricer(state, all.slice(0, n));
  for (let mask = 0; mask < 1 << n; mask++) {
    const idx: number[] = [];
    let rez = 0;
    for (let i = 0; i < n; i++) if (mask & (1 << i)) base[i].rezzed || base[i].unrezzable ? (rez = Infinity) : idx.push(i);
    // A set with an ice rezzed already is the set without it (its rez cost is no rez's; with the rez budget asked
    // as unlimited, by holdingRez, it was walked again for nothing)
    // Forfeits are planned against the Corp's money: its credits asked, or with the budget unbounded (holdingRez) its pool
    const paid = rez < Infinity && idx.length ? price(idx, Number.isFinite(corpCredits) ? corpCredits : state.corp.credits) : undefined;
    if (paid) rez = paid.pool;
    const affordable = rez < Infinity && rez <= corpCredits;
    if (!affordable && mask) continue;
    // Each ice's pool part where it is not its rez cost (paid another way), for the walk's payment at its approach
    const costs = paid && idx.some((i, k) => paid.each[k] !== base[i].rezCost) ? base.map((c, i) => (idx.includes(i) ? paid.each[idx.indexOf(i)] : c.rezCost)) : undefined;
    const fit = fitting ? fitMasks(bypassBoard(state, server, base, new Set(all.slice(0, n).filter((_, i) => mask & (1 << i)).map(c => c.instanceId))), server) : undefined;
    const fits = fit && base.map((_, i) => fit[i] ?? 0);
    sets.push({ mask, rez, affordable, ...(fits ? { fits } : {}), ...(costs ? { costs } : {}) });
  }
  // Cheapest first, ties in mask order: the first that holds is the answer
  sets.sort((a, b) => a.rez - b.rez || a.mask - b.mask);
  const approach = serverTolls(state, server, false);
  const stoppers = rootStops ? rootStopper(state, server) : [];
  const input = turnInput(state, start, [{ server, ice: base }], corpStart(state, base, corpCredits), from);
  return {
    ...input,
    board: { ...input.board, hq: hqAsRead(input.board, [{ server, ice: base, ...(stoppers.length ? { stoppers } : {}) }], input.first, input.board.lenders.flatMap(l => l.facts), input.maxClicks) },
    server,
    budget: runnerBudget(state, from),
    ice: base.map(searchIce),
    sets,
    ...(approach.length ? { approach } : {}),
    ...(stoppers.length ? { stoppers } : {}),
  };
}

/** The run of a question's rez set: the ice as met, the set's ice rezzed as approached, the bypass modes that fit each. */
function setTarget(q: TurnQuestion, k: number): SearchTarget {
  const { mask, fits, costs } = q.sets[k];
  return {
    server: q.server,
    ice: q.ice.map((c, i) => ({ ...c, inS: !!(mask & (1 << i)), ...(fits ? { fits: fits[i] } : {}), ...(costs ? { rezCost: costs[i] } : {}) })),
    ...(q.approach ? { approach: q.approach } : {}),
    ...(q.stoppers ? { stoppers: q.stoppers } : {}),
  };
}

/** The search of a question (pure: it reads `q` alone), with the walk work it cost (charged back on a cache hit). */
export function solveTurn(q: TurnQuestion): TurnAnswer {
  const from = workMark();
  const a = searchTurn(q);
  return { ...a, work: workSince(from) };
}

function searchTurn(q: TurnQuestion): Omit<TurnAnswer, 'work'> {
  holdCacheStats.searched++;
  const memos = walkMemos();
  let most = -Infinity;
  let mostSet = -1;
  for (let k = 0; k < q.sets.length; k++) {
    if (!q.sets[k].affordable) continue;
    const target = [setTarget(q, k)];
    // `need` is the single run's; the set holds when no line over the turn gets in within the budget:
    // the gate, then the retry walk only where a single run falls short
    const need = turnNeed(q, target, memos.one);
    if (need > q.budget && !needAtMost(q, target, q.budget, memos, true)) return { holds: true, set: k, need };
    if (need > most) [most, mostSet] = [need, k];
  }
  // The walks' memos end with the search: an answer kept for the decision holds values only (kept memos would hold every
  // question's nodes, all of its sets, until the decision ends; the run sequence walks its own)
  return { holds: false, set: mostSet < 0 ? q.sets.findIndex(x => x.mask === 0) : mostSet, need: most === -Infinity ? 0 : most };
}

/**
 * `entries` from the run sequence: the most runs on the server one turn gets in on, against the set that asks the most,
 * failed runs between them allowed (the turn decides `entries`; each check through the gate). Walked no further than
 * `limit` runs (entriesUpTo), and resumed from there by a later read: the steps walked (verdicts and work) are kept on
 * the answer, the walks' memos only for this read's steps.
 */
function sequenceTo(q: TurnQuestion, a: TurnAnswer, limit: number): number {
  const target = setTarget(q, a.set);
  const steps = (a.steps ??= []);
  // One run gets in (the set that asks the most does not hold); each further run is walked with the nodes shared
  let memos: WalkMemos | undefined;
  let k = q.maxClicks > 0 ? 1 : 0;
  for (let i = 0; k < q.maxClicks && k < limit; i++, k++) {
    let step = steps[i];
    // A step an earlier read walked is charged back (a cross-question memo's hit), a new one is walked now
    if (step) chargeWork(step.work);
    else {
      const from = workMark();
      const passed = passes(q, Array(k + 1).fill(target), q.budget, (memos ??= walkMemos()));
      steps.push((step = { passed, work: workSince(from) }));
    }
    if (!step.passed) break;
  }
  return k;
}

/**
 * 'runnerTurn' (and 'restOfTurn', from its start) by the walk: the cheapest affordable rez set that keeps the Runner out,
 * or the one that asks the most. Where the turn's end derezzes ice of the Corp's pick (turnEndDerezPicks, a next turn
 * only), the server holds only if it holds for every pick (ruling 8 (a)): the answer is the first pick it does not hold
 * for, else the pick whose holding set costs the most (ties: the least margin).
 */
function walkRunnerTurn(state: GameState, server: string, corpCredits: number, from: TurnFrom = nextTurn(state), rootStops = false): Hold {
  const picks = from.rest ? [undefined] : turnEndDerezPicks(state, [server]);
  if (picks.length === 1) return walkPick(state, server, corpCredits, from, picks[0], rootStops);
  // The picks that take the most rez money back first (the likeliest to let the Runner in: the answer stops there)
  const ice = state.corp.servers[server]?.ice ?? [];
  const back = (p: string[]) => ice.reduce((n, c) => n + (p.includes(c.instanceId) ? rezCostOf(state, c) : 0), 0);
  picks.sort((a, b) => back(b!) - back(a!));
  let worst: Hold | undefined;
  for (const picked of picks) {
    const h = walkPick(state, server, corpCredits, from, picked, rootStops);
    if (!h.holds) return h;
    if (!worst || h.rezCost > worst.rezCost || (h.rezCost === worst.rezCost && h.margin < worst.margin)) worst = h;
  }
  return worst!;
}

/** walkRunnerTurn for one start (one pick of the turn's end derez). */
function walkPick(state: GameState, server: string, corpCredits: number, from: TurnFrom, picked: string[] | undefined, rootStops = false): Hold {
  const q = turnQuestion(state, server, corpCredits, from, picked, rootStops);
  holdCacheStats.asked++;
  const anchor = pricing().anchor;
  let cache = anchor ? turnAnswers.get(anchor) : undefined;
  if (anchor && !cache) turnAnswers.set(anchor, (cache = new Map()));
  const key = cache ? questionKey(q) : '';
  let a = cache?.get(key);
  if (a) chargeWork(a.work);
  else {
    const from = workMark();
    try {
      a = solveTurn(q);
    } catch (e) {
      if (!(e instanceof WalkBudget)) throw e;
      a = { holds: false, set: -1, need: 0, work: workSince(from), over: e };
    }
    cache?.set(key, a);
  }
  if (a.over) throw a.over;
  return questionHold(q, a);
}

/** A question's whole Hold searched afresh (tests/f241HqKey.test.ts compares questions by it, `entries` read). */
export const answerHold = (q: TurnQuestion): Hold => questionHold(q, solveTurn(q));

/** The Hold of a question from its answer. */
function questionHold(q: TurnQuestion, a: TurnAnswer): Hold {
  const { budget } = q;
  const { need } = a;
  const ids = (k: number) => q.ice.slice(0, 10).filter((_, i) => q.sets[k].mask & (1 << i)).map(c => c.id);
  if (a.holds) return { holds: true, rez: ids(a.set), rezCost: q.sets[a.set].rez, need, budget, margin: need - budget, entries: 0 };
  // Worked out when read: two readers of the count's many (the ice move, iceCount) read `entries`, and the further runs
  // are most of a count's work (rez money asks every staked server of every board the planner looks at)
  const answer = a;
  const hold: Hold = {
    holds: false,
    rez: null,
    rezCost: Infinity,
    need,
    budget,
    margin: need - budget,
    get entries() {
      return sequenceTo(q, answer, Infinity);
    },
  };
  bounded.set(hold, limit => Math.min(sequenceTo(q, answer, limit), limit));
  return hold;
}

/**
 * The run sequence: whether one Runner turn reaches the breach of each server in `servers` in that order,
 * the Corp rezzing the ice of `rezSets[i]` on run i as it is approached and nothing else: one split of the turn's clicks,
 * the fund filled at each run, the credits hosted on cards and the counters shared, the board carried from run to run
 * (an ice rezzed on one run is met rezzed on the next). `need` is in runnerBudget's units, as serverHold's. A bypass's
 * spends are carried from run to run (the counters one bypass spends are taken from the next).
 * A test and script entry point (the brute-force reference, scripts/stage-d): no reader in src; keepFor reads
 * reachQuestion and reachSets, which answer the same.
 */
export function turnReach(state: GameState, servers: string[], rezSets: string[][], corpCredits = state.corp.credits): { reaches: boolean; need: number; budget: number } {
  // The turn's end derez of the Corp's pick (ruling 8 (a)): reached if some pick lets the Runner in; `need` the least
  const ways = turnEndDerezPicks(state, servers).map(picked => reachPick(state, servers, rezSets, corpCredits, picked));
  return ways.reduce((a, b) => ({ reaches: a.reaches || b.reaches, need: Math.min(a.need, b.need), budget: a.budget }));
}

/** turnReach for one pick of the turn's end derez. */
function reachPick(state: GameState, servers: string[], rezSets: string[][], corpCredits: number, picked: string[]): { reaches: boolean; need: number; budget: number } {
  return counted(() => {
    const budget = runnerBudget(state);
    if (!servers.length) return { reaches: true, need: 0, budget };
    const start = walkStart(state, true, true, picked);
    const bases = new Map<string, WalkIce[]>();
    const baseOf = (id: string) => bases.get(id) ?? bases.set(id, turnIce(state, start, id)).get(id)!;
    const runs = servers.map((id, i) => runTarget(state, baseOf(id), id, new Set(rezSets[i] ?? [])));
    const corp = corpStart(state, [...bases.values()].flat(), corpCredits);
    const targets = runs.map(searchTarget);
    const input = turnInput(state, start, runs, corp);
    const memos = walkMemos();
    // `need` is the single runs' (as serverHold's); `reaches` is the turn's, through the gate
    const need = turnNeed(input, targets, memos.one);
    return { reaches: need <= budget || passes(input, targets, budget, memos), need, budget };
  });
}

/**
 * The run sequence over a list of servers, gathered once (keepFor's time): the walk's start, each
 * server's ice as met with nothing more rezzed and the bypass modes that fit it, the earnings, the first state, and the board for
 * all of them (break plans and subtypes are keyed by ice, so a server outside an order is never read), with each ice as a
 * lender both ways (a borrow lends from the walked ice as met and the rest as the board has it, so the lenders depend on
 * which servers an order runs). `reachOrder` answers turnReach(state, order, no rezzes) from it and nothing else.
 */
export interface ReachQuestion extends TurnInput {
  budget: number;
  targets: Record<string, SearchTarget>;
  /** Whether a server's ice borrows (walkBoard's rule: then the lenders are gathered). */
  borrows: Record<string, boolean>;
  views: { id: string; server: string | null; walked?: Lender; unwalked?: Lender }[];
  /** The same question from the other picks of the turn's end derez (turnEndDerezPicks, ruling 8 (a)): a set or an order is reached if some pick reaches it. */
  others?: ReachQuestion[];
}

/** The question for `servers` (the Corp's credits as they are; corpStart with a finite budget is that budget), from `from` (TurnFrom; the rest of a turn asks it of afterRun's board). */
export function reachQuestion(state: GameState, servers: string[], from: TurnFrom = nextTurn(state)): ReachQuestion {
  const [first, ...rest] = from.rest ? [undefined] : turnEndDerezPicks(state, servers);
  const q = reachPickQuestion(state, servers, from, first);
  return rest.length ? { ...q, others: rest.map(picked => reachPickQuestion(state, servers, from, picked)) } : q;
}

/** reachQuestion for one pick of the turn's end derez. */
function reachPickQuestion(state: GameState, servers: string[], from: TurnFrom, picked: string[] | undefined): ReachQuestion {
  return counted(() => {
    const start = walkStart(state, true, !from.rest, picked);
    const targets = servers.map(id => runTarget(state, turnIce(state, start, id), id, new Set()));
    const input = turnInput(state, start, targets, state.corp.credits, from);
    const walked = new Map(targets.flatMap(t => t.ice.map(x => [x.id, x] as const)));
    const serverOf = new Map(targets.flatMap(t => t.ice.map(x => [x.id, t.server] as const)));
    const borrows = Object.fromEntries(targets.map(t => [t.server, t.ice.some(i => i.subs.some(f => f.does.some(e => e.kind === 'borrow')))]));
    // The lenders are read only by a borrow (setInput, walkBoard's rule)
    const views = Object.values(borrows).some(Boolean) ? lenderViews(state, walked, start.derezzed) : [];
    // Nothing is rezzed on these runs (6.4.3: only a rez set's ice is rezzed as approached), so the Corp's credits are
    // read only by a subroutine's "more credits than the Runner": where no subroutine of these servers or of a lender
    // says so, they are left out of the question (0), and HQ's size is keyed as the walk reads it (hqAsRead), so that
    // boards differing in them alone ask the same
    const lent = views.flatMap(v => [...(v.walked?.facts ?? []), ...(v.unwalked?.facts ?? [])]);
    const facts = [...targets.flatMap(t => t.ice.flatMap(i => (i.rezGains ? [...i.subs, i.rezGains] : i.subs))), ...lent];
    const ifs = facts.flatMap(f => f.does.map(e => (e.kind === 'endRun' ? e.if?.kind : e.kind)));
    const corpRead = ifs.includes('corpCreditsMoreThanRunner');
    return {
      ...input,
      first: corpRead ? input.first : { ...input.first, corp: 0 },
      board: { ...input.board, lenders: [], hq: hqAsRead(input.board, targets, input.first, lent, input.maxClicks) },
      budget: runnerBudget(state, from),
      targets: Object.fromEntries(targets.map(t => [t.server, searchTarget(t)])),
      borrows,
      views: views.map(v => ({ ...v, server: serverOf.get(v.id) ?? null })),
    };
  });
}

/** The board of the orders of a set of servers: the lenders a borrow reads when those servers are walked. */
function setInput(q: ReachQuestion, set: string[]): TurnInput {
  const on = new Set(set);
  const lenders = set.some(id => q.borrows[id]) ? q.views.flatMap(v => (v.server !== null && on.has(v.server) ? [v.walked!] : v.unwalked ? [v.unwalked] : [])) : [];
  return { ...q, board: { ...q.board, lenders } };
}

/** Whether one Runner turn gets through `order`'s servers in that order, through the gate (its memos given or its own). */
const reaches = (q: ReachQuestion, order: string[], input: TurnInput, memos = walkMemos()): boolean => passes(input, order.map(id => q.targets[id]), q.budget, memos);

/**
 * turnReach(state, order, no rezzes) from the gathered question, its own memo (pure: it reads `q` alone). A test and
 * script entry point: no reader in src (reachSets is keepFor's).
 */
export function reachOrder(q: ReachQuestion, order: string[]): boolean {
  return !order.length || reaches(q, order, setInput(q, order)) || !!q.others?.some(o => reachOrder(o, order));
}

/** Every order of `ids`. */
export const orders = (ids: string[]): string[][] => (ids.length <= 1 ? [ids] : ids.flatMap((id, i) => orders([...ids.slice(0, i), ...ids.slice(i + 1)]).map(rest => [id, ...rest])));

/**
 * The answers per decision (as turnAnswers: on the decision's anchor, never across decisions). An order's answer reads
 * the question's common part (the board but its break plans and lenders, the earnings, the clicks, the first state, the
 * budget, the lenders as the board has them) and the part of each server it runs (its ice as met with its bypass fits,
 * whether it borrows, its ice as walked lenders, its ice's plans and subtypes): each part is interned, and an
 * answer is keyed by the common part and the parts it runs, so the questions a decision asks (the staked servers of
 * each board it looks at, with or without a line's agenda) share what they have in common. A set's answer (some order
 * reaches it) is keyed by the common part and its parts. The walks' memos are shared by the orders of one question and
 * set while the set is answered (their node keys name servers, which a question fixes; the set fixes what a node reads
 * besides its key), and are not kept: the set's answer is, so they are never asked again.
 */
interface ReachCache {
  ids: Map<string, number>;
  /** Each answer with the walk work it cost (charged back on a hit, walk/traversal.ts walkWork). */
  orders: Map<string, { r: boolean; work: WalkWork }>;
  sets: Map<string, { a: boolean; work: WalkWork }>;
}
const reachAnswers = new WeakMap<object, ReachCache>();

/** Whether some order of a set of the question's servers is reached (reachOrder), cached per decision (above); with picks (`others`), by some pick. */
export function reachSets(q: ReachQuestion): (set: string[]) => boolean {
  if (q.others) {
    const each = [q, ...q.others].map(x => reachSetsOf({ ...x, others: undefined }));
    return set => each.some(f => f(set));
  }
  return reachSetsOf(q);
}

function reachSetsOf(q: ReachQuestion): (set: string[]) => boolean {
  const anchor = pricing().anchor;
  let c = anchor ? reachAnswers.get(anchor) : undefined;
  if (!c) {
    c = { ids: new Map(), orders: new Map(), sets: new Map() };
    if (anchor) reachAnswers.set(anchor, c);
  }
  const cache = c;
  const intern = (x: unknown) => {
    const k = questionKey(x);
    let id = cache.ids.get(k);
    if (id === undefined) cache.ids.set(k, (id = cache.ids.size));
    return id;
  };
  const common = intern({
    board: { ...q.board, plans: {}, types: {}, lenders: [] },
    earn: q.earn,
    maxClicks: q.maxClicks,
    first: q.first,
    budget: q.budget,
    unwalked: q.views.map(v => v.unwalked ?? null),
  });
  const part: Record<string, number> = {};
  for (const [id, t] of Object.entries(q.targets)) {
    const own = (k: string) => t.ice.some(i => k.startsWith(`${i.id}|`));
    part[id] = intern({
      target: t,
      borrows: q.borrows[id],
      walked: q.views.filter(v => v.server === id).map(v => v.walked),
      plans: Object.entries(q.board.plans).filter(([k]) => own(k)),
      types: Object.entries(q.board.types).filter(([k]) => own(k)),
    });
  }
  return set => {
    if (!set.length) return true;
    const sk = `${common}|${set.map(id => part[id]).sort((a, b) => a - b)}`;
    const kept = cache.sets.get(sk);
    if (kept) {
      chargeWork(kept.work);
      return kept.a;
    }
    const from = workMark();
    // One board and one memo for the set's orders: the lenders and the walk's options read the set, not its order
    const input = setInput(q, set);
    const memo = walkMemos();
    const a = orders(set).some(order => {
      const k = `${common}|${order.map(id => part[id])}`;
      const had = cache.orders.get(k);
      if (had) {
        chargeWork(had.work);
        return had.r;
      }
      const at = workMark();
      const r = reaches(q, order, input, memo);
      cache.orders.set(k, { r, work: workSince(at) });
      return r;
    });
    cache.sets.set(sk, { a, work: workSince(from) });
    return a;
  };
}

/**
 * One 'thisRun' question, gathered (as TurnQuestion: the search reads this and nothing else, so it is its own key): the
 * approached ice's position, the Runner's credits now, the Corp's rez money, the server's ice as met, the board the walk
 * reads, its first state, and each rez set the Corp can afford with the bypass modes that fit each ice. `none` when no
 * set can be walked (no run, or the approached ice cannot be paid for).
 */
export interface RunQuestion {
  server: string;
  pos: number;
  budget: number;
  none: boolean;
  ice: SearchIce[];
  board: WalkBoard | null;
  first: WalkState | null;
  /** In mask order over the unrezzed ice further in: what the set takes from the Corp's pool (rezSetPricer, the approached ice's included), its ice, per ice the bypass modes that fit, and per ice its pool part where the set pays some of it another way (`costs`). */
  sets: { cost: number; up: string[]; fits?: number[]; costs?: Record<string, number> }[];
  /** The server's approach tolls still ahead (serverTolls, `thisRun`). */
  approach?: TollFacts[];
  /** The server's root stopper (rootStopper, `rootDefences` asked). */
  stoppers?: WalkStopper[];
}

/** The question 'thisRun' asks (walkThisRun's gathering: the only part of it that reads `state`). */
function runQuestion(state: GameState, server: string, opts: HoldOptions): RunQuestion {
  const run = state.activeRun;
  const sv = state.corp.servers[server];
  // The Runner's credits, and on its turn what its hosted counters pay with no click (counterCredits; 6.9.3b: a paid
  // ability's window during the run). Both are the pool's: a counter's credits are gained into the pool (1.10.3a), so
  // while the run locks the pool (Aircheck: "you cannot lose or spend credits from your credit pool"; the "cannot"
  // wins, 1.2.2) neither can be spent, as the engine spends none (spendablePool) and runCredits counts none.
  // The hosted credits that still pay are the first state's.
  const rig = [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources];
  const budget = runFlagOf(run, RunFlag.poolLocked) > 0 ? 0 : state.runner.credits + (state.activePlayer === 'runner' ? rig.reduce((n, c) => n + counterCredits(c), 0) : 0);
  // The approach tolls still ahead (6.9.4g): with one, a run with no position (no ice, 6.9.1; the server's approach not
  // yet made, 6.9.4f, or its toll's prompt open) is asked from past the last ice, so the walk reaches the toll; the
  // same for a root stopper
  const tolls = run && sv ? serverTolls(state, server, true) : [];
  const stoppers = opts.rootDefences && run && sv ? rootStopper(state, server, true) : [];
  const pos = opts.from ?? run?.icePosition ?? (tolls.length || stoppers.length ? -1 : null);
  const none: RunQuestion = { server, pos: pos ?? -1, budget, none: true, ice: [], board: null, first: null, sets: [] };
  if (!run || !sv || pos === null) return none;
  const credits = opts.corpCredits ?? state.corp.credits;
  const must = sv.ice.filter(c => opts.mustRez?.includes(c.instanceId));
  // An ice the Corp cannot rez on this board whatever its money (rezzableAside) is in no set
  if (must.some(c => !c.isRezzed && !rezzableAside(state, c))) return none;
  const open = (opts.further ?? true) && pos > 0 ? sv.ice.slice(0, pos).filter(c => !c.isRezzed && rezzableAside(state, c)).slice(0, 10) : [];
  // What each set takes from the Corp's pool (rezPayment.ts, the one owner of the ways to pay: Biawak's forfeit while
  // the Corp is short, Mahkota Langit Grid's hosted credits), the must-rez ice first (rezSetPricer over must, then open)
  const price = rezSetPricer(state, [...must, ...open]);
  const mustIdx = must.map((_, i) => i);
  // Forfeits are planned against the Corp's money: its credits asked, or with the budget unbounded its pool
  const target = Number.isFinite(credits) ? credits : state.corp.credits;
  const paidMust = price(mustIdx, target);
  const base = paidMust.pool;
  if (base > credits) return none;
  const spare = credits - base;
  const start = walkStart(state, false);
  const ice0 = walkIce(state, start, sv.ice);
  const board = walkBoard(state, start, [{ server, ice: ice0 }]);
  const sets: RunQuestion['sets'] = [];
  for (let mask = 0; mask < 1 << open.length; mask++) {
    const extra = open.filter((_, i) => mask & (1 << i));
    const paid = mask ? price([...mustIdx, ...open.flatMap((_, i) => (mask & (1 << i) ? [must.length + i] : []))], target) : paidMust;
    const cost = paid.pool;
    if (cost > credits) continue;
    // Each rezzed ice's pool part (paid.each, must first then extra), for the walk's payment at its approach
    const part = new Map([...must, ...extra].map((c, k) => [c.instanceId, paid.each[k]]));
    const up = new Set([...must.map(c => c.instanceId), ...extra.map(c => c.instanceId)]);
    // The fit read without the encounter under way (a strength fit reads its boosts; 3.9.5b): the ice further in is met
    // in encounters of its own, and the encountered ice's bypass is offered as its encounter begins (6.9.3a, 6.5.8b),
    // before any boost; once that encounter is past its beginning (WalkIce.begun) the walk offers it no bypass
    const view = outsideEncounter(withServerIce(state, sv.id, sv.ice.map(c => (up.has(c.instanceId) ? asRezzed(state, c) : c))));
    const fits = fitMasks(view, sv.id);
    const costs = [...part].some(([id, x]) => x !== rezCost(state, sv.ice.find(c => c.instanceId === id)!)) ? Object.fromEntries(part) : undefined;
    sets.push({ cost, up: [...up], ...(fits ? { fits } : {}), ...(costs ? { costs } : {}) });
  }
  // The Corp pays each rez as its ice is approached (6.4.3): it starts with the approached ice's cost still in hand.
  // The run's own credits: the fund and Overclock's; the cards that pay during it are the first state's (runCredits)
  // The run's encounters so far (the engine's count, the encounter under way included), where a first-ice use reads them
  const enc = board.firstIce ? Math.min(run.runFlags?.encounters ?? 0, board.firstIce.cap) : 0;
  const first: WalkState = { ...firstState(state, start, state.runner.clicks, spare + base), fund: run.bonusCredits + (run.badPublicityCredits ?? 0), enc };
  return { server, pos, budget, none: false, ice: ice0.map(searchIce), board, first, sets, ...(tolls.length ? { approach: tolls } : {}), ...(stoppers.length ? { stoppers } : {}) };
}

/** The search of a 'thisRun' question (pure: it reads `q` alone): the cheapest set that holds, else the most asked. */
function solveRun(q: RunQuestion): Hold {
  const { budget } = q;
  const none: Hold = { holds: false, rez: null, rezCost: Infinity, need: 0, budget, margin: -budget, entries: 1 };
  if (q.none || !q.board || !q.first) return none;
  let best = Infinity;
  let bestSet: string[] | null = null;
  let bestNeed = 0;
  let mostNeed = -Infinity;
  for (const set of q.sets) {
    if (set.cost >= best) continue;
    const up = new Set(set.up);
    const ice = q.ice.map((c, i) => ({ ...c, inS: up.has(c.id), ...(set.fits ? { fits: set.fits[i] } : {}), ...(set.costs && c.id in set.costs ? { rezCost: set.costs[c.id] } : {}) }));
    const need = new Walk(q.board, [{ server: q.server, ice, ...(q.approach ? { approach: q.approach } : {}), ...(q.stoppers ? { stoppers: q.stoppers } : {}) }], undefined, false, undefined, false).fromIce({ ...q.first }, q.pos);
    if (need > mostNeed) mostNeed = need;
    if (need > budget) {
      best = set.cost;
      bestSet = set.up;
      bestNeed = need;
    }
  }
  if (bestSet) return { holds: true, rez: bestSet, rezCost: best, need: bestNeed, budget, margin: bestNeed - budget, entries: 0 };
  const need = mostNeed === -Infinity ? 0 : mostNeed;
  return { ...none, need, margin: need - budget };
}

/** 'thisRun' by the walk: from the approached ice at `from`, the Runner's credits and clicks as they are. */
function walkThisRun(state: GameState, server: string, opts: HoldOptions): Hold {
  return solveRun(runQuestion(state, server, opts));
}

// =====================================================================================================================
// The run under way from where it stands (ruling 4: the same walk from a different start)
// =====================================================================================================================
//
// A Corp prompt answered during a run leaves the run anywhere: inside an encounter whose earlier subroutines have
// resolved (6.9.3c, 9.8.7b; an ended encounter resolves no more, 9.8.7c), in the Movement Phase past an ice (6.9.4a,
// d), at an ice's approach (6.9.2), at the server (6.9.4d-e) or over. runStands answers "does the Runner get in on this
// run" from any of them, with the walk of 'thisRun' and nothing else: the subroutines already resolved count as broken
// (they resolve no more), the Movement Phase starts at the next ice inward, and an unrezzed approached ice may be
// rezzed now (6.9.2b) or not. Its key is the gathered question(s): equal keys are equal verdicts, so a reader asks once
// per board the walk tells apart, and answers are kept per decision (the anchor) as turnAnswers are.

/**
 * The open prompt is the Runner's choice in a subroutine of the encountered ice as it resolves (the walk reads it, the
 * subroutine resolved: runStands), whatever card the prompt names as its source: only ice has subroutines (9.8.1), and one a
 * card grants is the ice's own, ordered among its subroutines (9.8.3a, e; ruling 11.2). A Runner prompt outside the
 * resolution (an encounter ability, a trigger) is not one.
 */
export function subroutineChoice(state: GameState): boolean {
  const open = activePrompt(state);
  const e = state.activeRun?.encounter;
  return !!open && open.side === 'runner' && !!e && e.resolvingIndex !== null;
}

/** What a run stands at, for the walk: the verdict when it is settled, or the question(s) that decide it. */
export interface RunStand {
  /** Equal keys, equal verdicts. */
  key: string;
  /** Whether the Runner gets in on the run (lazy and kept per decision). */
  verdict(): 'in' | 'out';
}

/** Each verdict with the walk work it cost (charged back on a hit, walk/traversal.ts walkWork). */
const runAnswers = new WeakMap<object, Map<string, { v: 'in' | 'out'; work: WalkWork }>>();
/** Run-stand questions asked and searched (the time report and its test). */
export const runStandStats = { asked: 0, searched: 0 };

/**
 * The run on `server` as it stands at `state`: null when the walk cannot say (a Corp prompt still open, or a run on
 * another server). Read by prompts.ts's run term (follow-up 3).
 */
export function runStands(state: GameState, server: string): RunStand | null {
  const settled = (v: 'in' | 'out'): RunStand => ({ key: v, verdict: () => v });
  // 1.7.2a: a game over is a verdict
  if (state.winner) return settled(state.winner === 'runner' ? 'in' : 'out');
  const run = state.activeRun;
  if (!run) {
    const last = state.runsThisTurn[state.runsThisTurn.length - 1];
    return settled(last?.server === server && last.successful ? 'in' : 'out');
  }
  if (run.server !== server) return null;
  const open = activePrompt(state);
  if (open && open.side === 'corp') return null;
  // The server's approach tolls still ahead (serverTolls: before the approach,
  // 6.9.4g, every rezzed one; after it, those whose prompt is open). At the server with one ahead the walk is asked
  // from past the last ice, so a toll the Runner cannot pay (Manegarm's prompt with only "end") reads "out"
  const ahead = serverTolls(state, server, true).length > 0;
  const atServer = run.phase === 'approach_server' && !run.breached && !run.isSuccessful && ahead;
  // A Runner prompt the walk cannot read (a card's trigger, an ability's choice, an ice's encounter ability: open outside
  // the subroutines' resolution): the Runner's side, "in" (ruling 10.4; prompts.ts counts it); a toll's prompt at the
  // server is read by the walk
  if (open && !subroutineChoice(state) && !atServer) return settled('in');
  // The Success Phase or the server's approach with no toll ahead: no ice is left (6.9.4e, 6.9.5)
  if (run.breached || run.isSuccessful || run.phase === 'access' || (run.phase === 'approach_server' && !atServer)) return settled('in');
  const sv = state.corp.servers[server];
  // A run that ended short of the server (6.9.6): over, out
  if (!sv || run.phase === 'complete') return settled('out');
  let view = state;
  let from: number;
  let approached: string | undefined;
  // The Runner's position empty (its ice left during the run: 6.2.4, 8.5.10): server.ice[icePosition] is then the ice
  // just outward of it, already passed (6.2.6b), so in every phase the Runner moves on inward as from the Movement Phase
  // (the engine keeps the index, src/core/engine/helpers.ts iceLeavingPosition)
  if (atServer) {
    // At the server, its approach still to resolve (6.9.4g): past the last ice
    from = -1;
  } else if (run.phase === 'movement' || run.positionEmpty) {
    // The next ice inward is approached next (6.9.4d, 6.9.2): unrezzed, the Corp may rez it then
    from = run.icePosition === null ? -1 : Math.min(run.icePosition, sv.ice.length) - 1;
    const next = sv.ice[from];
    if (next && !next.isRezzed) approached = next.instanceId;
  } else if (run.phase === 'encounter_ice' && run.encounter) {
    from = run.icePosition ?? -1;
    const at = run.encounter.resolvingIndex;
    if (at !== null) {
      // Resolving (6.9.3c): the subroutines before the index have resolved (9.8.7b) and resolve no more; none is broken
      // now. The engine moves the index past a subroutine before it resolves, so with the Runner's choice in one open,
      // that one is partly resolved (Semak-samun's choice before its effect, Karunā's after 2 net damage), and the walk
      // reads it resolved. Sound because by the walk's facts a subroutine still ahead never lowers what the Runner needs
      // (every SubEffect ends the run, takes credits, clicks or cards, adds tags or is inert; ended() is FAIL with no
      // retries), so reading it ahead too never changes a verdict. The one
      // line that would make it false: an ice still ahead that trashes itself (trashThisIce) whose subroutine an ice
      // further in would have borrowed (borrow skips a trashed lender). None can today (tests/codeHealth.test.ts); if
      // one comes, read that subroutine both ways again for that case only, "out" only if both readings are
      const encounter = run.encounter;
      view = { ...state, activeRun: { ...run, encounter: { ...encounter, broken: encounter.broken.map((b, i) => b || i < at) } } };
    }
  } else {
    // Initiation or an approach: from the approached ice (initiation: the outermost)
    from = run.icePosition ?? sv.ice.length - 1;
    const ice = sv.ice[from];
    if (ice && !ice.isRezzed) approached = ice.instanceId;
  }
  // Past the last ice: "in" unless an approach toll is still ahead, which the walk reads from there
  if (from < 0 && !ahead) return settled('in');
  // The Corp's choices: the approached ice rezzed now or not (6.9.2b)
  const qs = [runQuestion(view, server, { when: 'thisRun', from }), ...(approached ? [runQuestion(view, server, { when: 'thisRun', from, mustRez: [approached] })] : [])];
  const key = questionKey(qs);
  return {
    key,
    verdict: () => {
      runStandStats.asked++;
      const anchor = pricing().anchor;
      let cache = anchor ? runAnswers.get(anchor) : undefined;
      if (anchor && !cache) runAnswers.set(anchor, (cache = new Map()));
      const kept = cache?.get(key);
      if (kept) {
        chargeWork(kept.work);
        return kept.v;
      }
      runStandStats.searched++;
      const from = workMark();
      const v = qs.some(q => solveRun(q).holds) ? 'out' : 'in';
      cache?.set(key, { v, work: workSince(from) });
      return v;
    },
  };
}

// The shared gathering, read by the Runner's reading through walk/gathering.ts (a port, not a move)
registerGathering({ walkStart, walkIce, walkBoard, firstState, fitMasks, serverTolls, subroutineChoice });
