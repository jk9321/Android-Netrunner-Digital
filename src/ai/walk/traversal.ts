/**
 * The walk's one traversal: the order of the steps and what each does to the state it carries, under a reading (the value
 * algebra and its cuts), so the Corp's reading (corp/hold.ts corpReading, Walk) and the Runner's (src/ai/runner/) sit on
 * the same traversal without either importing the other.
 *
 * ANY CHANGE IN THIS DIRECTORY NEEDS BOTH COORDINATORS' REVIEW (the Runner rework coordinator and the Corp side): every
 * reading's answers go through it.
 *
 * It imports no valuation value (types only; tests/codeHealth.test.ts): the traversal reads the board it is given
 * (WalkBoard, gathered by corp/hold.ts walkIce and walkBoard, or by the Runner's own gathering) and its memo, never a
 * price.
 */
import type { CardInstance } from '../../core';
import type { SubEffect, SubFacts } from '../subroutineCosts';
import { corpDraws, hqEndsRun } from './hq';
import { smallestMixes } from './trashMix';
import type { HoldFacts, TollFacts } from '../cards/types';

/**
 * The credits the Runner spends to beat a trace of base strength `base` (10.8.6): the Corp spends first, so at worst all
 * it holds (the walk's ruling 6, the Corp's choice worse for the Runner), and the trace fails once the link strength is at
 * least the trace strength (10.8.6e). The one count of it: the subroutine price (subroutineCosts.ts traceNeed, SUB_ROWS trace) and
 * the walk (subroutine below) read it, each on its own state.
 */
export const traceMatch = (base: number, corpCredits: number, link: number): number => Math.max(0, base + corpCredits - link);

/** No way through. */
export const FAIL = Infinity;

/**
 * The work meter's walk counters, plain, always on,
 * one increment each: `q` a walk question (a Traversal built, below), `w` an end-board worth computed (the Runner
 * reading's per-question `ends` memo missing, runner/runLine.ts). Read only as differences by the Corp planner's meter
 * (turnPlanner.ts decisionWork), never by a value. A memo across questions charges back the work its answer cost on a hit
 * (chargeWork), so a count is the same whatever the memo held; the memos inside one question (the traversal's `memo`,
 * `ends`) are the counting basis and charge nothing back (charging the walk memo back would count the un-memoized
 * tree).
 */
export const walkWork = { q: 0, w: 0 };
/** Free cards a Corp take did not walk (Reading.takePrice; a count for the lockstep, never read by a value). */
export const walkTakes = { dropped: 0 };
/** The fire count (measurement only, the lockstep reads it): the 6.9.4e stops asked before a redirect, and a
 * redirected line's destination triggers asked. */
export const walkRedirectStops = { paid: 0, trigger: 0 };

/** The break plans of the steps that install a program at an ice (WalkBoard.kept, fromGrip). */
const fetchPlans = (board: WalkBoard): WalkPlan[][] => [...(board.kept ?? []).flatMap(c => Object.values(c.ice).flat()), ...Object.values(board.fromGrip ?? {})].flatMap(use => (use.plans ? [use.plans] : []));

/**
 * The rig indexes a walk reads other than through `gone`: a plan's breaker, counter and lowering cards; the
 * bypass cards; the cards that act as a run begins (all of them under a trash for cost, which reads every card's cost);
 * hosts and hosted cards (rigHosts: a taken host takes its hosted cards); each target ice's granters, Botulus,
 * bypassers and rez payers; trojans, purge-trashed cards and the counted cards (memo key). Every other card is "free":
 * the walk reads it only as a card that may be gone.
 */
export function rigReadsOf(board: WalkBoard, targets: SearchTarget[], counted: number[]): Set<number> {
  const out = new Set<number>(counted);
  for (const list of [...Object.values(board.plans), ...fetchPlans(board)]) {
    for (const p of list) {
      if (p.breaker >= 0) out.add(p.breaker);
      if (p.counter) out.add(p.counter.idx);
      for (const i of p.lower?.idxs ?? []) out.add(i);
    }
  }
  for (const c of board.bypasses) out.add(c.idx);
  for (const c of board.breakCards ?? []) out.add(c.idx);
  for (const c of board.kept ?? []) {
    out.add(c.idx);
    for (const use of Object.values(c.ice).flat()) if (use.trash !== undefined) out.add(use.trash);
  }
  for (const use of Object.values(board.fromGrip ?? {})) if (use.trash !== undefined) out.add(use.trash);
  for (const c of [...(board.iceTrashers?.crews ?? []), ...(board.iceTrashers?.charms ?? [])]) out.add(c.idx);
  for (const b of board.runBegins) {
    out.add(b.idx);
    if (b.trashForCost) board.rig.forEach((_, i) => out.add(i));
  }
  (board.rigHosts ?? []).forEach((hosted, i) => {
    if (!hosted.length) return;
    out.add(i);
    for (const h of hosted) out.add(h);
  });
  for (const t of targets) {
    for (const ice of t.ice) for (const i of [...ice.granters, ...(ice.hosts ?? []), ...ice.botulus, ...ice.bypassers.map(b => b.idx), ...ice.rezPays.map(([k]) => k)]) out.add(i);
  }
  board.rig.forEach((r, i) => {
    if (r.trojan || r.purgeTrash) out.add(i);
  });
  return out;
}

/**
 * A walk over its reading's budget (Reading.budget: memo entries of one
 * Traversal) stops with this, and the reader answers the question another way (WALK_BUDGET).
 */
export class WalkBudget extends Error {}

/**
 * The most memo entries one walk (a Traversal) makes under a reading with a budget (Reading.budget), read by both sides:
 * the Runner's question past it is answered at a coarser grain (WalkGrain), the Corp's count of its root defences without
 * them (corp/hold.ts defendedTurn). A crash guard, not a learned number and not a share of the
 * Corp's work cap. Source: the lockstep pool (369 batch, nrdb and human deals, 23.5M walk
 * questions, both sides' searches, at 10,000) has 2 questions over 10,000 entries, both 19,288 (one
 * Corp ask on LEO, nrdb 1111 step 504: 1 s exact, and 10,000 cut a winning rerun); the step-12 board's HQ question
 * (tests/fixtures/r264) makes 301k at 2 clicks (33 s, out of memory at 3-4 in training), and at 25,000 it fires and
 * every click count 0-4 answers in under 3.5 s, searched or lined, under 620 MB (bar 1: 5 s, 1 GB).
 */
export const WALK_BUDGET = 25_000;

/**
 * A coarser walk, each a lower bound on the Runner's worth (only the Runner's options are cut; every Corp choice
 * stays), so it can turn a run into no run, never the reverse. 'noGrip': no install from the grip (WalkBoard.fromGrip),
 * asked only of a board that has one; the grains after it leave it out too. 'noRerun': no rerun after a stopper's end (the stopped
 * line ends as the stop leaves it). 'jack': no rerun, and after the first ice it meets the Runner jacks out at the
 * Movement Phase (6.9.4c), so the walk meets at most one ice before the server: bounded on any board, a legal line.
 */
export type WalkGrain = 'noGrip' | 'noRerun' | 'jack';

/** The walk work a cross-question memo's answer cost: the counters when it began (workMark) against now. */
export interface WalkWork { q: number; w: number }
export const workMark = (): WalkWork => ({ q: walkWork.q, w: walkWork.w });
export const workSince = (from: WalkWork): WalkWork => ({ q: walkWork.q - from.q, w: walkWork.w - from.w });
/** A cross-question memo's hit: the work its answer cost, counted again. */
export function chargeWork(work: WalkWork): void {
  walkWork.q += work.q;
  walkWork.w += work.w;
}

/** The pool needed before losing n credits from it, `after` needed after (a loss takes no more than the pool holds). */
export const lose = (after: number, n: number): number => (after > 0 ? after + n : 0);

/** A piece of ice as the walk meets it. */
export interface WalkIce {
  /** The ice, rezzed: the subroutines and subtypes it is met with (gathered; the search reads only `id`). */
  card: CardInstance;
  id: string;
  /** Rezzed when the walk starts (the Runner's turn start applied). */
  rezzed: boolean;
  rezCost: number;
  /**
   * Unrezzed, and the Corp cannot rez it on this board whatever its money (iceCosts.ts rezzableAside: Bloop with no other
   * rezzed harmonic ice, 1.16.10). No rez set holds it and the Runner's reading offers no rez of it: it is passed
   * (6.9.2c). Absent on every other ice.
   */
  unrezzable?: true;
  /** In the rez set: the Corp rezzes it as it is approached (6.4.3). */
  inS: boolean;
  /**
   * The Runner's reading only (the Corp's gathering never sets it; its rez is the set S, `inS`): an unrezzed
   * ice the Runner knows (the engine's mark, 1.12.5), gathered as its card. At its approach the Corp may rez it if it can
   * pay its rez cost (6.9.2b, 1.16.1), and the reading folds rez and pass as the Corp's choice (Reading.corp), the line
   * naming it (a `corp` step, `what: 'rez'`).
   */
  corpMay?: boolean;
  /**
   * Per rez set: the rig bypass modes that fit it (a mask over WalkBoard.bypasses' modes, flattened; bypassModes' fit, read
   * on the board with the set's ice rezzed, as runBypasses read it). Absent without a rig bypass card.
   */
  fits?: number;
  subs: SubFacts[];
  types: string[];
  /**
   * The most of its subroutines a card ability that is not an icebreaker's may break in an encounter with it this
   * run (the engine's breakableTogether: Unsmiling Tsarevna's 1, Hammer's 1), bounding the encounter's breaks when Botulus,
   * the ice's own ability or a break card takes a part (each breaker's own limit is in its plans). Absent: no limit.
   */
  room?: number;
  /** Rig indexes of the break cards (WalkBoard.breakCards) that can't break its subroutines (breakRoom asked with the card). */
  stopped?: number[];
  /** Rig indexes of the Botulus programs it hosts ("Hosted virus counter: Break 1 subroutine on host ice"). */
  botulus: number[];
  /**
   * Hosted cards that bypass it for credits (Physarum Entangler): rig index, credits a subroutine, the subtype it can't
   * bypass; `program`: the card is a program, so its cost is a program's own (the engine's abilityPurpose; the
   * program-only payers help, ownPay).
   */
  bypassers: { idx: number; per: number; unless: string; program: boolean }[];
  /** Its own break ability for credits ("3 credits: Break 1 subroutine on this ice", N-Pot). */
  selfCredits?: number;
  /** A bioroid: the Runner may break its subroutines with clicks (bioroidBreakClicks, by the number broken). */
  bioroid: boolean;
  breakClicks: number[];
  /** Botulus may break its subroutines (not Semak-samun's fracters-only). */
  anyBreaker: boolean;
  rezFacts?: HoldFacts['rezDuringRun'];
  /** What the Runner meets as the encounter begins (6.9.3a: Funhouse, Seraph, Jaguarundi; Paywall). */
  encounterFacts?: HoldFacts['encounter'];
  /** What passing it does (6.9.4a, a bypass too: Vertigo), read as the walk leaves the rezzed ice (Traversal.passed). */
  passFacts?: HoldFacts['pass'];
  /**
   * The Corp's choice as the encounter begins (Traversal.corpEncounter): `resolve` (ZATO City Grid's gained
   * ability: the ice trashed to resolve 1 subroutine of the Corp's choice, the encounter over), `unbreakable` (Anvil: another
   * installed card trashed, no printed subroutine broken this encounter). The Corp's cards lost are each reader's price
   * (SearchIce.trashLoss, anvilLoss; WalkState.lost). Absent: none.
   */
  encounterChoice?: { resolve?: true; unbreakable?: true };
  /** The rig indexes of the programs it hosts, trashed with it (rules 1.13.13); where the walk can trash it (`resolve`, `trash`). */
  hosts?: number[];
  /**
   * Its strength as an ice trasher meets it (WalkBoard.iceTrashers), and `alone` where that differs with every other ice of
   * the server gone (Scatter Field; the break plans keep the first strength). Absent: no trasher, or an ice the Runner
   * cannot trash (rules 1.2.2).
   */
  trash?: { strength: number; alone?: number };
  /** The reader's price of the Corp's cards lost to encounterChoice: this ice (`resolve`), its cheapest other card (`unbreakable`). */
  trashLoss?: number;
  anvilLoss?: number;
  /** The card anvilLoss prices, by instance id (the playout's after-board takes it off). */
  anvilCard?: string;
  /** From this threat level on, no credit is spent while its subroutines resolve (Attini; HoldFacts.resolvingNoSpend). */
  noSpendFrom?: number;
  /** Rig indexes of the hosted cards that give it subtypes (Chromatophores): a Corp trash of one changes them. */
  granters: number[];
  /** 'thisRun': the encounter with it is under way; the subroutines already broken. */
  broken?: boolean[];
  /** 'thisRun': its unbroken subroutines are resolving (6.9.3c): the Runner breaks no more. */
  resolving?: boolean;
  /**
   * 'thisRun': the encounter with it is past its beginning (6.9.3a), so what happens as an encounter begins is over: no
   * bypass offered then (6.5.8b; every bypass the walk models is one, Physarum's and runBypasses' alike) and no toll
   * again. The engine's marker: the Runner's encounter triggers and the ice's own "when encountered" are done
   * (beginEncounter, resumeOnEncounter: `onEncounterPending` cleared, as priority.ts reads it), or its subroutines
   * resolve. Not an encounter alone: while a bypass offer is open (or stripped by settledStand) the bypass is still there.
   */
  begun?: boolean;
  /** The subroutine it gains after its others when the Corp rezzes it during a run (Thunderbolt Armaments, 9.8.3e; its +1 strength is not modelled, the todo in tests/holdWalk.test.ts). */
  rezGains?: SubFacts;
  /** Its rez costs the Corp 1 bad publicity or the Runner 1 tag, the Corp's choice (holdFacts.rezBadPublicityOrTag). */
  liability: boolean;
  /** Rig indexes of the hosted cards that pay the Runner when the Corp rezzes it, with their credits (holdFacts.hostRezPays, Saci). */
  rezPays: [number, number][];
  /** Unrezzed at the walk's start, and the Corp chooses its subtypes when it rezzes it (holdFacts.rezChoosesSubtypes, Lycian): the sets it may choose. `types` is then without a choice. */
  choices?: string[][];
}

/** One run of the walk's turn: its server and its ice, innermost first (as the server lists them). */
export interface WalkTarget {
  server: string;
  ice: WalkIce[];
  /** The server's approach tolls still ahead (serverTolls; 6.9.4g), applied in order after the last ice; none when absent. */
  approach?: TollFacts[];
  /** A redirect at the server's approach (RunFacts.redirect: Maintenance Access, Baker), walked by the node `arrive`. */
  redirect?: WalkRedirect;
}

/** Traversal.arrive: `forced` (Maintenance Access) one destination, no stay; else stay or each destination
 * at `stealth` credits from stealth cards (Baker). Each destination with its approach tolls (serverTolls). */
export interface WalkRedirect {
  forced: boolean;
  stealth: number;
  /** The redirect's card is a program, so its stealth cost is its own ability's (Baker; the engine's abilityPurpose): the program-only payers help. */
  program: boolean;
  to: { server: string; approach?: TollFacts[] }[];
}

/** The ice as the search reads it: no card, so nothing of the board but what was gathered. */
export type SearchIce = Omit<WalkIce, 'card'>;
export interface SearchTarget {
  server: string;
  ice: SearchIce[];
  approach?: TollFacts[];
  redirect?: WalkRedirect;
  /**
   * The Corp's run stoppers that can end this run at the server
   * (walk/stoppers.ts serverStoppers: the Runner's gathering, and the Corp's count of its root defences, corp/hold.ts rootStopper). Absent: none.
   */
  stoppers?: WalkStopper[];
  /** The run's rez tax on a known ice (Tread Lightly; in SearchIce.rezCost), not paid on the rerun (a new run). */
  rezTax?: number;
}

/**
 * A Corp card that may end the run at the server (the `stopper` entries with an `endRun` effect), as the search
 * reads it: no card, the gathered facts only. `window`: a paid ability in 6.9.4e's window, before the approach tolls,
 * or an approach trigger at 6.9.4g, after them (Anoetic Void; the worst order for the Runner, 9.2.8b-d).
 * Each use is one way the Corp may pay it; what the use costs the Corp is on the walk state (`corp`, `tags`) or priced
 * on the end board (`loss`, the Runner's worth of the Corp's cards lost: runner/walkWorth.ts corpLoss).
 */
export interface WalkStopper {
  /** The card's instance id (the identity's for LEO Construction). */
  id: string;
  /**
   * A redirect destination's approach trigger (6.9.4g: the attacked server changed there, Maintenance Access, Baker),
   * asked only on a line redirected to that server. Absent: the target's own.
   */
  at?: string;
  window: 'paid' | 'trigger';
  uses: StopUse[];
  /** Corp credits paid (the walk's `corp`), HQ cards trashed (WalkBoard.hq, constant), the Runner's tags removed (`tags`). */
  credits: number;
  hq: number;
  tags: number;
  /** What the playout's after-board also takes (runner/read.ts runOutcome): the once-per-turn flag set, a hosted counter spent. */
  flag?: string;
  counter?: { kind: 'power' | 'agenda'; n: number };
  /**
   * The uses the Corp can pay this turn as the collector reads them (walk/stoppers.ts): 1 for a card that trashes itself or
   * acts once per turn, its counters' worth for a counter stopper. Absent: no limit but the cost, which the walk state
   * checks each use (`tags`, `credits`, `hq`: B-1001 while the Runner is tagged, Anoetic Void on every approach).
   */
  times?: number;
}
/** One way to pay a stopper: the card it trashes (LEO's bioroid, Event Horizon itself), if any. */
export interface StopUse {
  card?: string;
  /** An ice of this target: usable only while rezzed (`rezzed` at the walk's start, or rezzed by the walk, `up`) and not trashed. */
  ice: boolean;
  rezzed: boolean;
  loss: number;
  /** What the Corp pays to rez the card first (a known root card not yet rezzed; the walk's `corp`). Absent: none. */
  rez?: number;
}
export const searchTarget = (t: WalkTarget): SearchTarget => ({ server: t.server, ice: t.ice.map(searchIce), ...(t.approach ? { approach: t.approach } : {}), ...(t.redirect ? { redirect: t.redirect } : {}) });
export function searchIce(w: WalkIce): SearchIce {
  const out: Partial<WalkIce> = { ...w };
  delete out.card;
  return out as SearchIce;
}

/** What the rig's cards are to the search. */
export interface RigFacts {
  /** A trojan (Bumi 1.0 may trash it). */
  trojan: boolean;
  /** Trashed by a purge (Physarum Entangler). */
  purgeTrash: boolean;
  /** A breaker or Botulus: its counters are read (memo key). */
  counted: boolean;
}

/**
 * Everything the search reads besides its targets and its state, gathered from the board once per question (a pure
 * search, so the gathered question is its own cache key). Break plans and
 * subtypes are gathered for every number of subroutines and every set of the hosted cards that give subtypes gone.
 */
export interface WalkBoard {
  /**
   * The ice of the server whose first encounter this turn resolves each subroutine as `sub` (Tsakhia "Bankhar"
   * Gantulga's "Do 1 net damage"; corp/hold.ts swapOf, from WalkStart.swap), while WalkState.swap holds. Absent: none.
   */
  swapFirst?: { ice: string[]; sub: SubFacts };
  /**
   * As the Runner approaches `server` (6.9.4g), the Corp turns a facedown Archives ice faceup and resolves 1 of
   * its subroutines (Nanisivik Grid): the run ends with chance `p`, else `net` net damage with chance `net.p`. Each
   * reader's own view (the Runner's walkView: the public facedown count and its unseen pool; never from walkBoard, the
   * shared gather). Read through Reading.odds (absent: certain at p 1, else not). Absent: none.
   */
  archivesSub?: { server: string; p: number; net?: { p: number; n: number } };
  /**
   * The rig's break cards (RunFacts.cardBreaks), by rig index in rig order (the order the walk spends them): `per`
   * subroutines a use, paid by a power counter ('counter': Poison Vial, trashed when empty) or by the card ('trash':
   * Boomerang), `afterFirst` once a subroutine was broken this encounter, `ice` only on that ice. Absent: none.
   */
  breakCards?: { idx: number; per: number; pay: 'counter' | 'trash'; afterFirst?: true; ice?: string }[];
  /**
   * The rig's cards kept to fetch a program (keptInstall.ts keptUses), by rig index: for each ice they open the ways to, each the credits of
   * the fetch, the plans that then break every subroutine (absent: none is left to break), the program fetched and the
   * installed one trashed for it. The card is
   * gone after one ice; the fetched program is not read on the ice further in (a named approximation). Absent: none.
   */
  kept?: { idx: number; ice: Record<string, { credits: number; plans?: WalkPlan[]; program: string; trash?: number }[]> }[];
  /** A program of the grip installed at the ice met, one a walk (keptInstall.ts gripUse), by ice: the credits and plans as `kept`'s, `worth` (GripUse.worth), `again` (GripUse.again: on it still when the walk runs the server again), and the installed one trashed for its memory. Not once a card of the grip was lost on the way: it may be this one. */
  fromGrip?: Record<string, { credits: number; plans?: WalkPlan[]; program: string; worth: number; ifIn?: number; again?: true; trash?: number }>;
  /**
   * The rig's cards that place a power counter on themselves when they fully break an ice (RunFacts.fullBreakGains:
   * Curupira; Lobisomem on a code gate, `subtype`), by rig index. Fully: every subroutine of the encounter broken by
   * that card's plan alone (the engine's brokeAllWith). Absent: none.
   */
  fullBreakGains?: { idx: number; subtype?: string }[];
  /**
   * The rig's cards that trash an encountered ice (RunFacts.trashIce) and what lowers it for them (lowerForTrash, the
   * lowerPerCounter cards), by rig index. `spent`: the card's own lowering was used this turn. Absent: no such card.
   */
  iceTrashers?: {
    crews: { idx: number; credits: number; atStrength: number; lower: number; spent: boolean }[];
    charms: { idx: number; lower: number }[];
    counters: number[];
  };
  badPublicity: number;
  threat: number;
  hq: number;
  /** The cards the Corp may draw during the walk (valueModel.ts corpDrawRoom: R&D less its next turn's draw). Absent: no limit. */
  rd?: number;
  tags: number;
  grip: number;
  rig: RigFacts[];
  lenders: Lender[];
  /** `${ice id}|${subroutines to break}|${granters gone}|${the Corp's choice of subtypes at rez, by index, or ''}`. */
  plans: Record<string, WalkPlan[]>;
  /** `${ice id}|${granters gone}|${choice}` (some gone, or a choice made). */
  types: Record<string, string[]>;
  /**
   * The rig's bypass cards (bypassModes), by rig index, each mode's condition met on this board (read
   * once: Fransofia's "15 or more" is the Corp's credits now, never the walk's `corp`), cost and once flag free here.
   */
  bypasses: BypassCard[];
  /** The run under way's first-ice uses (runFirstIceUses: S-Dobrado's, Alarm Clock's), 'thisRun' only; `cap` keys the count. Alarm Clock's use outlives the card (9.6.13, 9.10.1). */
  firstIce?: { uses: { at: number; clicks: number; forced: boolean }[]; cap: number };
  /**
   * The run a Runner card begins as its turn begins (HoldFacts.turnStartRun, Alarm Clock's HQ run;
   * corp/hold.ts turnStartOf, a turn not yet begun only). The walk's first run, on `server`, may be it (fromTurnStart):
   * no click, before any action (5.7.1d, f); its first-ice uses read as `firstIce`'s, on that run only (WalkState.startRun).
   */
  turnStart?: { server: string; uses: { at: number; clicks: number; forced: boolean }[]; cap: number };
  /**
   * Shred's run, "The first time the Corp would end that run, prevent the run from ending unless the
   * Corp reveals and trashes X cards from HQ at random" (an interrupt, 9.9.1b; 6.1.4 ends the run): `x`, the cards in the
   * attacked server's root. The first end of the first target's run is the Corp's choice of the end and the run going
   * on, the run going on only with fewer than X cards in HQ (`hq`, constant in the walk); the X cards are priced 0 (the
   * Corp pays whenever the end is worse for the Runner, the safe side).
   * `prevent` (Lucky Charm, the engine's preventsEndRun: "Prevent a Corp card ability from ending the run", an interrupt
   * the Runner may use once, removing the card): the rig index of the card; the first end of any run of the walk while it
   * is in the rig is the Runner's choice of the end and the run going on, the card gone (X unread).
   */
  firstEnd?: { x: number; prevent?: number };
  /** The additional cost to run each target server (6.9.1a; the engine's additionalRunCost), by server id; none when absent. */
  runCosts?: Record<string, { clicks: number; credits: number }>;
  /** Damage on each successful run on a server, by server id (Argus Crackdown: servers protected by ice; CardAI
   * successRunDamage), taken as the run is declared successful (6.9.5a), before the breach; more than the grip is a
   * flatline (10.4.4). None when absent. */
  successDamage?: Record<string, { n: number; type: 'net' | 'meat' | 'core' }>;
  /** The Runner's link (rules 10.7.1; the engine's linkValue), read by a trace subroutine (SubFacts.trace); 0 when absent. */
  link?: number;
  /** The cards the turn's first basic draw gives (Verbal Plasticity: "The first time each turn you take the basic action to draw 1 card, instead draw 2 cards"; the engine's firstBasicDraw); 1 without one. */
  firstDraw: number;
  /** What the Runner's cards do as each run begins (6.9.1c): RunBegin, by rig index, in rig order. */
  runBegins: RunBegin[];
  /**
   * Row 17 (Diviner: "If the trashed card has an odd cost, end the run"): the chance the card its damage trashes has an
   * odd printed cost, the Runner's gathering's (its own grip). The Corp's gathering leaves it out: the Corp
   * does not see the grip, and its reading takes the run going on (Reading.chance).
   */
  oddCost?: number;
  /**
   * By rig index, whether the card's printed cost is odd (the Runner's gathering only): a card bounced to the grip
   * may be the one Diviner's damage trashes (into an empty grip, it is that card).
   */
  rigOdd?: boolean[];
  /**
   * Rules 1.13.13 ("If a host card changes zones ... all objects hosted on that card (and all objects
   * hosted on those objects, and so on) are trashed"): by rig index, the rig indexes installed on that card, recursively
   * (walk/hosts.ts rigHostsOf). A card the walk takes from the rig (`gone`) takes these with it. Absent: none.
   */
  rigHosts?: number[][];
}

/** A rig bypass card as the walk reads it: its rig index and its modes in its entry's order (BypassMode, gathered). */
export interface BypassCard {
  idx: number;
  modes: { met: boolean; counter?: { kind: 'virus' | 'power'; n: number }; once?: 'run' | 'turn'; free: boolean; spent: boolean }[];
}

/**
 * A Runner card that acts as a run begins (follow-up 4): Side Hustle's credits (HoldFacts.runBeginCredits: `hosted` now,
 * `place` a run, all taken at `takeAllAt`, then trashed and `draw`), Knickknack's trash for cost (firstRunTrashForCost,
 * as the bound: `costs`, the printed install cost of each rig card; `used`, its first run of the turn is over).
 */
export interface RunBegin {
  idx: number;
  credits?: { hosted: number; place: number; takeAllAt: number; draw: number };
  trashForCost?: { draw: number; costs: number[]; used: boolean };
}

/** The state the walk carries, but the Runner's pool: the walk works out the least pool a way needs. */
export interface WalkState {
  clicks: number;
  tags: number;
  grip: number;
  stack: number;
  /** The turn's first basic draw is taken (WalkBoard.firstDraw). */
  drew: boolean;
  /** The Corp's subtype choices for ice rezzed during the walk (`${ice id}:${index into choices}`, sorted; Lycian). */
  chose: string[];
  corp: number;
  /** Credits the Runner can spend only during this run (the bad publicity fund, filled at each run's start, 10.6.3a-b; Overclock's). */
  fund: number;
  /** Bad publicity the Corp took during the walk (a liability rez): in the fund from the next run on (10.6.3c). */
  bp: number;
  /** Credits on cards that pay during runs (runCredits: no stealth card's), any cost but a stealth part: shared through the turn. */
  hosted: number;
  /** Credits on stealth cards (runCredits): a plan's stealth part, and any other cost during a run too. */
  stealth: number;
  /**
   * Credits on cards that pay only programs' costs during runs (runCreditKind's `programs`: Trickster Taka, Mantle;
   * rules 1.10.4b): a break plan's breaks, boosts and stealth part (payPlan), never another cost (pay).
   */
  programs: number;
  /** Counters on each rig card (by rig index). */
  virus: number[];
  power: number[];
  /** The ice WalkBoard.fromGrip was used at. */
  gripAt?: string;
  /** Rig indexes trashed during the walk. */
  gone: number[];
  /** Ice rezzed during the walk. */
  up: string[];
  /** Pressure Spike's once-a-run boost used this run. */
  spike: boolean;
  /** Rig indexes trashed when the run ends (Mayfly). */
  mayfly: number[];
  /** Ice that trashed itself during the walk ("Trash this ice"): gone for the rest of the turn. */
  trashed: string[];
  /** This run changed something a later run reads in the Runner's favour (Walk.ended has the list). */
  moved: boolean;
  /** Runs begun during the walk (WalkBoard.runBegins: Side Hustle's credits placed, Knickknack's first run). */
  runs: number;
  /** Rig bypass modes (flattened index) used once per turn, and once per run (reset as each run begins), during the walk. */
  used: number[];
  usedRun: number[];
  /** 'thisRun' with first-ice uses: the run's encounters (the engine's RunFlag.encounters), capped at WalkBoard.firstIce.cap. */
  enc: number;
  /** WalkBoard.firstEnd used (Shred's first end has come), or the run not Shred's (a later run of the walk). */
  endUsed?: boolean;
  /** The run under way is WalkBoard.turnStart's (its first-ice uses are read); a run the walk begins after it is not. */
  startRun?: boolean;
  /** What the turn's earning clicks make, not yet in the pool during the turn-start run, gained as the next action comes (Traversal.fromTurnStart). */
  owed?: number;
  /**
   * The stoppers the Corp used on this walk, `${stopper index}.${use index}` into the target's `stoppers`, sorted:
   * the end board's (the Corp's cards lost, priced by the Runner's worth; the playout's after-board). Absent: none.
   */
  stop?: string[];
  /** The run was ended by a stopper just now (`reopen`: the Runner may run the target again), or was run again (`reran`: how many times). */
  reopen?: boolean;
  reran?: number;
  /** The server the run approaches and breaches after a redirect (WalkRedirect), this run only; absent, the target's. */
  dest?: string;
  /** The Corp's cards lost to its encounter choices, `${ice id}:z` (ZATO: the ice) or `${ice id}:a` (Anvil: its other card), sorted. */
  lost?: string[];
  /**
   * WalkBoard.swapFirst still waits for its first encounter (once a turn, across the turn's runs and retries:
   * cleared as the walk first encounters an ice of that server, bypassed or not). Absent: met, or none.
   */
  swap?: true;
  /**
   * The cards HQ gained (the Corp's draws) less those it lost (Anemone's, Boto's, a stopper's and Shred's trashes)
   * during the walk: HQ is WalkBoard.hq plus this (Traversal.hqNow). Absent: 0. Keyed where the walk reads it (hqKeyed).
   */
  hqd?: number;
  /** The cards the Corp drew from R&D during the walk (a "may" draw takes no more than WalkBoard.rd holds). Absent: 0. */
  cd?: number;
}

/** A break plan as the walk spends it: breakPlans' credits and its spends, by rig index. */
/** The virus counters the lowering cards `lower.idxs` hold on the carried state (a card gone holds none). */
export const lowerable = (ws: WalkState, lower: { idxs: number[] }): number => lower.idxs.reduce((n, i) => n + (ws.gone.includes(i) ? 0 : ws.virus[i]), 0);
/** A trasher's own lowering as a spent once-a-turn use (WalkState.used): below 0, apart from the bypass modes' places. */
const trasherUse = (idx: number): number => -1 - idx;
/** The virus counts after `lower.n` counters are spent from the lowering cards in their order (the executor's order). */
export function spendLower(ws: WalkState, lower: { idxs: number[]; n: number }): number[] {
  const virus = [...ws.virus];
  let left = lower.n;
  for (const i of lower.idxs) {
    if (ws.gone.includes(i)) continue;
    const n = Math.min(left, virus[i]);
    virus[i] -= n;
    left -= n;
  }
  return virus;
}

export interface WalkPlan {
  breaker: number;
  credits: number;
  stealth: number;
  counter?: { idx: number; kind: 'virus' | 'power'; n: number };
  /** `n` virus counters of the lowering cards at rig indexes `idxs` (Leech), pooled, spent in that order. */
  lower?: { idxs: number[]; n: number };
  grip: number;
  mayfly: boolean;
  spike: boolean;
}

/** A rig index list sorted ascending in place (a short list: insertion order, the same order as sort((a, b) => a - b)). */
function ascending(a: number[]): number[] {
  for (let i = 1; i < a.length; i++) {
    const x = a[i];
    let k = i - 1;
    for (; k >= 0 && a[k] > x; k--) a[k + 1] = a[k];
    a[k + 1] = x;
  }
  return a;
}

/** What the walk does not carry (trashing or bouncing a Runner card, the Corp's own side, a jack out it may take). */
const INERT = new Set<SubEffect['kind']>(['trashInstalled', 'toGrip', 'iceStrengthThisRun', 'corpSide', 'mayJackOut', 'runnerTrashesInstalled', 'revealGrip', 'unknown']);
/** A subroutine that changes nothing the walk carries: breaking it never helps, so the walk leaves it to resolve. */
const inert = (f: SubFacts) => !f.orEndRun && f.does.every(e => INERT.has(e.kind));

/**
 * What a walk of `targets` reads and changes of the Corp's HQ size (one scan, read by the Traversal's `hqKeyed`
 * and by corp/hold.ts hqAsRead, the question key). Readers, each "HQ at least t" (a bigger HQ never helps the Runner):
 *  - Anemone's rez use (WalkIce.rezFacts.netDamage: trash 1 card from HQ to do the damage): hq > 0, and HQ one smaller;
 *  - "you may trash 1 card from HQ to end the run" (corpMayTrashHqToEndRun, Boto): hq > 0, and HQ one smaller at that end;
 *  - "end the run if there are more cards in HQ than in the grip" (hqMoreThanGrip, Piranhas): hq > the grip (`grip`:
 *    its threshold, the grip and the stack + 1, is the caller's);
 *  - a stopper's HQ cost (SearchTarget.stoppers, Anoetic Void): hq >= its cost, and HQ that much smaller at its end;
 *  - Shred's first end (WalkBoard.firstEnd.x): hq >= x, and HQ x smaller where the Corp pays it.
 * Changers that grow HQ: the Corp's draws (corpDraws: Piranhas, Flywheel, Tributary, Sleipnir, Empiricist, Vampyronassa,
 * Unsmiling Tsarevna). `useful`: a change can come before a read on one run (the targets' ice outermost first, each
 * ice's rez use then its subroutines in order, then the stoppers; Shred's end and a borrow's lent subroutines anywhere),
 * or the walk makes more than one run (`runs`) and has both. `drops`: the most cards that can leave HQ over `runs` runs
 * (Anemone once a walk each, Boto once a run, a stopper and Shred once a walk: only the Corp's questions read it, where a
 * stopper is used once). `grows`: the most a run's draws add.
 */
export interface HqScan {
  fixed: number;
  grip: boolean;
  drops: number;
  grows: number;
  useful: boolean;
}
type ScanIce = Pick<WalkIce, 'subs' | 'rezGains' | 'rezFacts'>;
export function hqScan(board: WalkBoard, targets: { ice: ScanIce[]; stoppers?: WalkStopper[] }[], lent: SubFacts[], runs: number): HqScan {
  /**
   * One reader or changer as a run meets it: `changes`, HQ moves with the run going on (a draw, Anemone's trash); `ends`,
   * HQ shrinks as the run ends (Boto's, a stopper's trash: a change for later runs only); `again`, it reads on every
   * run (Boto, Piranhas, a stopper the Corp can pay again), else once a walk.
   */
  interface Item {
    reads: boolean;
    changes: boolean;
    ends: boolean;
    again: boolean;
  }
  const drawsOf = (f: SubFacts) => f.does.reduce((n, e) => n + (corpDraws(e)?.n ?? 0), 0);
  const botoOf = (f: SubFacts) => f.does.some(e => e.kind === 'corpMayTrashHqToEndRun');
  const gripOf = (f: SubFacts) => f.does.some(e => e.kind === 'endRun' && e.if?.kind === 'hqMoreThanGrip');
  // A borrow may resolve any lent subroutine: it reads and grows HQ as the most of them does
  const lentItem: Item = { reads: lent.some(f => botoOf(f) || gripOf(f)), changes: lent.some(f => drawsOf(f) > 0), ends: lent.some(botoOf), again: true };
  // The swap's subroutine (WalkBoard.swapFirst) may stand for any subroutine of its server's ice: met first and last
  const swap = board.swapFirst?.sub;
  const swapItem: Item | undefined =
    swap && (botoOf(swap) || gripOf(swap) || drawsOf(swap) > 0) ? { reads: botoOf(swap) || gripOf(swap), changes: drawsOf(swap) > 0, ends: botoOf(swap), again: true } : undefined;
  let fixed = swap && botoOf(swap) ? 1 : 0;
  let grip = gripOf(swap ?? { does: [] });
  let anemones = 0;
  let boto = !!swap && botoOf(swap);
  let grows = 0;
  let stopHq = 0;
  // Each run's items in the order it meets them (the target's ice outermost first, a rez use before the subroutines)
  const order: Item[][] = [];
  for (const t of targets) {
    const items: Item[] = swapItem ? [swapItem] : [];
    for (let pos = t.ice.length - 1; pos >= 0; pos--) {
      const i = t.ice[pos];
      if ((i.rezFacts?.netDamage ?? 0) > 0) {
        anemones++;
        fixed = Math.max(fixed, 1);
        items.push({ reads: true, changes: true, ends: false, again: false });
      }
      for (const f of i.rezGains ? [...i.subs, i.rezGains] : i.subs) {
        for (const e of f.does) {
          if (e.kind === 'corpMayTrashHqToEndRun') {
            boto = true;
            fixed = Math.max(fixed, 1);
            items.push({ reads: true, changes: false, ends: true, again: true });
          } else if (e.kind === 'endRun' && e.if?.kind === 'hqMoreThanGrip') {
            grip = true;
            items.push({ reads: true, changes: false, ends: false, again: true });
          } else if (corpDraws(e)) {
            grows += corpDraws(e)!.n;
            items.push({ reads: false, changes: true, ends: false, again: true });
          } else if (e.kind === 'borrow' && (lentItem.reads || lentItem.changes || lentItem.ends)) {
            items.push(lentItem);
          }
        }
      }
    }
    for (const x of t.stoppers ?? []) {
      fixed = Math.max(fixed, x.hq);
      stopHq += x.hq;
      if (x.hq > 0) items.push({ reads: true, changes: false, ends: true, again: x.times !== 1 });
    }
    if (swapItem) items.push(swapItem);
    order.push(items);
  }
  grip ||= lent.some(gripOf);
  boto ||= lent.some(botoOf);
  if (lent.some(botoOf)) fixed = Math.max(fixed, 1);
  grows += Math.max(0, ...lent.map(drawsOf), swap ? drawsOf(swap) : 0);
  const x = board.firstEnd?.x ?? 0;
  fixed = Math.max(fixed, x);
  // On one run: a change met before a read (Shred's end may come after any change on its run)
  const before = order.some(items => items.some((c, k) => c.changes && (x > 0 || items.slice(k + 1).some(r => r.reads))));
  // Over several runs: a change on one run, read on a later one by another reader or by one that reads every run (Shred's
  // end reads and trashes once a walk)
  const all = [...order.flat(), ...(x > 0 ? [{ reads: true, changes: false, ends: true, again: false }] : [])];
  const later = runs > 1 && all.some(c => (c.changes || c.ends) && all.some(r => r.reads && (r !== c || r.again)));
  return { fixed, grip, drops: anemones + (boto ? Math.max(0, runs - 1) : 0) + stopHq + x, grows, useful: before || later };
}

/**
 * A subroutine whose resolution ends the run whatever the state ("End the run."; "X or end the run" where the reading
 * takes the end, ruling 6, rows 9 and 18: under the Corp's choice of the two it may not end it).
 */
const alwaysEnds = (f: SubFacts, orEnd: boolean) => !f.when && !f.unless && ((orEnd && f.orEndRun) || f.does.some(e => e.kind === 'endRun' && !e.if));

/**
 * The break sets an encounter walks, ascending (bit k: open subroutine k broken), of `n` open subroutines whose
 * always-ending ones (alwaysEnds) are the bits of `ends`. `cut` is the row 3/3b cut the walk applies to each set:
 * 'none' keeps every set; 'after' leaves out each set that breaks a subroutine after its first unbroken ending one
 * (row 3b); 'all' leaves out each set that leaves an ending one unbroken (row 3, no retries). Only sets the cut
 * skips are left out, so the walk meets the same sets in the same order, and an ice that gains many "End the run."
 * subroutines (Starlit Knight at X tags) has a few sets where all subsets are 2^n. Past 30 subroutines a bitmask
 * holds none of them: no set.
 */
export function breakSets(n: number, ends: number, cut: 'none' | 'after' | 'all'): readonly number[] {
  if (n > 30) return [];
  // Most ice has a few subroutines: its lists are kept (read only), not built at each encounter
  const key = n <= 12 ? `${n}|${ends}|${cut}` : undefined;
  const kept = key === undefined ? undefined : setLists.get(key);
  if (kept) return kept;
  const out = setsOf(n, ends, cut);
  if (key !== undefined) setLists.set(key, out);
  return out;
}
const setLists = new Map<string, readonly number[]>();
function setsOf(n: number, ends: number, cut: 'none' | 'after' | 'all'): number[] {
  const all = (1 << n) - 1;
  if (cut === 'none') return Array.from({ length: all + 1 }, (_, set) => set);
  // Every subset of `free` with the bits of `fixed` added
  const out: number[] = [];
  const subsets = (free: number, fixed: number) => {
    for (let sub = free; ; sub = (sub - 1) & free) {
      out.push(fixed | sub);
      if (sub === 0) break;
    }
  };
  // No ending subroutine left unbroken: every ending one broken, the others free
  subsets(all & ~ends, ends);
  // The first unbroken ending one at f: the ending ones before it broken, the others before it free, none after it
  if (cut === 'after') for (let f = 0; f < n; f++) if (ends & (1 << f)) subsets(((1 << f) - 1) & ~ends, ((1 << f) - 1) & ends);
  return out.sort((a, b) => a - b);
}

// One traversal over a reading (cut table: netrunner-ai/runner-rework/r-c1/w0/cut-table.md in project files). The
// traversal owns the order of the steps and what each does to the state it carries; the reading owns the value algebra
// (what a way is worth, how two ways fold) and the cuts safe for it only. Rows whose other branch is not built yet have
// no member: their lines keep the Corp's code, each with a comment naming the row and the part that adds it.

/** How a run ends before its breach: 'out', ended by a subroutine or a toll (6.1.4); 'jack', the Runner jacked out (6.1.5). */
export type EndKind = 'out' | 'jack';

/** How a walk takes the Corp's draws (Traversal's `draws`). */
export type WalkDraws = 'exact' | 'grow' | 'none';

/** What "trash 1 installed X" may take (SubFacts' trashInstalled). */
export type TrashWhat = Extract<SubEffect, { kind: 'trashInstalled' }>['what'];

/**
 * What the end board records that the walk's state does not carry, handed to a reading that keeps an end
 * board (Reading.mark): damage with its type (core damage apart, 10.4.2-3), a plan's grip discards (Audrey v2: a cost,
 * not damage), a rig card added to the grip (row 2: it is also in `gone`, the grip +1), a run on which nothing may be
 * stolen or trashed (row 19), and a subroutine effect the walk cannot carry (row 2's labels: priced once at the end).
 */
export type BoardMark =
  | { kind: 'damage'; type: 'net' | 'meat' | 'core'; n: number }
  | { kind: 'discard'; n: number }
  | { kind: 'bounced'; idx: number }
  | { kind: 'noSteal' }
  | { kind: 'label'; effect: Extract<SubEffect, { kind: 'iceStrengthThisRun' | 'corpSide' | 'runnerTrashesInstalled' | 'revealGrip' | 'unknown' }>; ice: string; sub: number };

/** A reading of the walk: V, the value of a way; S, the state it carries (a reading may add fields to WalkState). */
export interface Reading<V, S extends WalkState = WalkState> {
  /** No way through. */
  readonly fail: V;
  /** More damage than the grip (10.4.4): row 15's value. */
  readonly flatline: V;
  /** The Runner's choice of two ways (row 11). */
  runner(a: V, b: V): V;
  /** The Corp's choice of two ways (row 10). */
  corp(a: V, b: V): V;
  /** `n` credits from the pool, the run-only sources taken first by the traversal (row 1), then `then`. */
  payPool(ws: S, n: number, then: (w: S) => V): V;
  /** The pool loses `n`, no more than it holds (row 1), then `then`. */
  lose(ws: S, n: number, then: (w: S) => V): V;
  /** The pool gains `n` before `then` (row 1). */
  gain(ws: S, n: number, then: (w: S) => V): V;
  /** "End the run if the Runner has n credits or less" (row 12): `next` the run going on, `end` the run ended. */
  creditsAtMost(ws: S, n: number, next: (w: S) => V, end: () => V): V;
  /** "End the run if the Corp has more credits than the Runner" (row 12). */
  corpRicher(ws: S, next: (w: S) => V, end: () => V): V;
  /** The last run's breach (6.9.5): the walk is through. */
  breach(ws: S): V;
  /** A run that ended before its breach and is not made again (row 4); a jack-out with what it came after (`jacked`). */
  end(ws: S, kind: EndKind, after?: string): V;
  /** Row 3 (first half): with no retries, a break set that leaves an always-ending subroutine unbroken is skipped. */
  readonly cutsEnding: boolean;
  /**
   * Row 2: the inert subroutines (INERT: what the walk does not carry) are left out of the break choice and of the
   * resolution, and those effects resolve to nothing where another effect keeps the subroutine in. Off: every subroutine
   * is open to break, "trash 1 installed X" and "add 1 installed card to the grip" are the Corp's choice over `trashable`,
   * and the rest (iceStrengthThisRun, corpSide, unknown) are marked as labels.
   */
  readonly leavesOut: boolean;
  /** Row 2 off: the rig indexes "trash 1 installed `what`" may take (a constant of the question; those gone are dropped). */
  trashable?(what: TrashWhat): number[];
  /**
   * A declared approximation: by rig index, the card's static loss price (walkWorth.ts
   * lostCardPrice at the question's start). At a Corp trash take the cards no node of the walk reads (rigReadsOf, no
   * counters, not on Mayfly's list) are walked one per scope class, the highest priced (ties: the lower index); the
   * cards the walk reads are all walked (corpTakes). Absent: every card is walked. Asked once, at the first take.
   */
  takePrice?(): number[];
  /**
   * Rows 14 and 14b: the Runner may jack out (6.1.5) in the Movement Phase after each ice it passes (6.9.4c; 6.1.5a),
   * with no ice before approaching the server (6.1.5b, 6.9.1f), and instead of a subroutine "unless the Runner jacks out";
   * the run ends there (end 'jack'). Karuna's "The Runner may jack out" too.
   */
  readonly jackOut: boolean;
  /** Rows 9 and 18: "X or end the run" and Boto's "trash 1 card from HQ to end the run" take the end; else the Corp's choice of the two. */
  readonly orEndTakesEnd: boolean;
  /** Row 19: "the Runner cannot steal or trash" ends the run as far as the target goes; else the run goes on, marked noSteal. */
  readonly noStealEnds: boolean;
  /** Row 21: Knickknack's trash as its bound (the largest cost, the card kept); else the Runner's choice of the card, or none. */
  readonly trashForCostBound: boolean;
  /**
   * Row 17: `yes` with chance `p` (WalkBoard.oddCost, absent on the Corp's board), else `no`; `ws` as the chance is
   * read, the trashed card already gone from the grip (the subroutine's damage before it, the bounced cards).
   */
  chance(p: number | undefined, yes: () => V, no: () => V, ws: S): V;
  /** `yes` with chance `p`, else `no` (WalkBoard.archivesSub). Absent: `yes` only at p 1 (a reader that knows). */
  odds?(p: number, yes: () => V, no: () => V): V;
  /**
   * The most memo entries one Traversal under this reading may make; past it the walk throws WalkBudget (a
   * question's own size, the same in every algebra, so the line pass, the search and a NotDyadic re-walk stop at the same
   * node). Absent: no bound (the Corp's hold walk with no stopper has no rerun; its reply cap bounds it).
   */
  readonly budget?: number;
  /**
   * No way's value is below this (the Corp's reading: 0). A Runner's choice whose best is already at the floor
   * walks none of its other ways (none can be less), so the walk stays exact and its memo holds exact values. Refused with
   * `step`: a line reader's kept way would hang on runner()'s tie rule, and the line, the search and a re-walk must stop at
   * the same node of a budget, which the cut moves. With no `step` one way of folding asks, so a `budget` may stand beside
   * it. Absent: every way is walked.
   */
  readonly floor?: V extends number ? number : never;
  /** The coarser walk (WalkGrain) a reader asks after a WalkBudget; absent, the full walk. */
  readonly grain?: WalkGrain;
  /**
   * A way's value as a number, the one the folds compare, higher better for the Runner: a rerun that cannot matter is not
   * walked (`ended`). Absent: every rerun is walked. The Corp's reading leaves it out, stoppers or not: its value is the
   * pool the Runner needs, lower better, so every rerun after a stop would be skipped and the server read as held.
   */
  value?(v: V): number;
  /**
   * A new run begins (5.2.7f: the rerun after a stopper's end, a later run): the reading's marks that last until
   * the end of a run are gone, expired at 6.9.6d (CR 6.8.5). Absent: the reading carries no such mark.
   */
  newRun?(ws: S): S;
  /** The end board's records (BoardMark); the Corp's reading keeps none. Needed with leavesOut or noStealEnds off. */
  mark?(ws: S, m: BoardMark): S;
  /** Row 5: the clicks always in the memo keys (else only where the run reads them). */
  readonly keysClicks: boolean;
  /** Row 16: what the reading adds to the traversal's memo keys. */
  keyTail(ws: S): string;
  /**
   * The line: each way's value with the step that takes it, at every choice the traversal
   * folds (the Runner's answers the engine asks for, and the Corp's choices), so a reading whose value carries its line
   * (the Runner's line pass, src/ai/runner/) reads the best line out. The Corp's reading and the Runner's search keep
   * none.
   */
  step?(s: LineStep, v: V): V;
}

/**
 * A step of the line: what the Runner answers (a bypass by a rig card and mode, a hosted card or the run's first-ice
 * use; a toll's answer; the subroutines broken and how, by plan identity: its list key and index; an "unless" answer; a
 * jack-out; Knickknack's card) or what the Corp chooses (`corp`: the choice the fold took, worst for the Runner).
 * `ice` is the ice's id; a server's approach toll is `${server}^${k}` (after a redirect, the destination's); a jack-out
 * with no ice passed names the server; a redirect names its destination (null: the Runner stays).
 */
export type LineStep =
  | { kind: 'bypass'; ice: string; card: number | 'run'; mode: number }
  | { kind: 'toll'; ice: string; answer: 'toll' | 'tags' | 'net' | 'clicks' | 'credits' }
  | { kind: 'break'; ice: string; broken: number[]; botulus: number; clicks: number; self: number; plan?: { key: string; i: number }; lowers?: number; byCards?: number }
  /** The kept card `card` (WalkBoard.kept), or null, the use of WalkBoard.fromGrip, installs `program`, `trash` trashed for it, and every open subroutine is broken with it. */
  | { kind: 'fetch'; ice: string; card: number | null; program: string; trash?: number }
  | { kind: 'unless'; ice: string; sub: number; answer: 'pay' | 'net' | 'jack' | 'trash' | 'click'; idx?: number }
  /** A trace subroutine's answer (10.8.6d): `pay`, the least that beats the trace; else nothing spent. */
  | { kind: 'trace'; ice: string; sub: number; pay: boolean }
  | { kind: 'jack'; after: string }
  /** A card removed as the encounter begins to lower the ice for the trash (Devil Charm). */
  | { kind: 'charm'; ice: string; card: number }
  /** The ice trashed by `card` (WalkBoard.iceTrashers) after the `lowers` cards' tags and `counters` lowering counters. */
  | { kind: 'trashIce'; ice: string; card: number; lowers: number[]; counters: number }
  | { kind: 'trashForCost'; card: number | null }
  /** The run is made again after a stopper's end; the steps after it are the new run's (the readers cut the line here). */
  | { kind: 'rerun'; server: string }
  | { kind: 'redirect'; server: string | null }
  | { kind: 'corp'; what: 'liability' | 'subtypes' | 'bumi' | 'rezUse' | 'borrow' | 'takes' | 'orEnd' | 'rez' | 'stop' | 'encounter'; ice: string; choice: string | number };

/**
 * How `v` breaks by break cards split (WalkBoard.breakCards): `after`, by cards that need a first break this encounter
 * (Poison Vial's counters), `free`, by the rest (Boomerang, used whole on its chosen ice). With a first break already
 * (`first`) the `after` cards go first while they cover all `v`; else the `free` cards break all they can (a trashed
 * card's use breaks its most) and the `after` cards the rest after them. Undefined: no legal split. The walk's split and
 * the real play's order (walkTranslate.ts breakAction) both read it.
 */
export function breakCardSplit(v: number, first: boolean, free: number, after: number): { free: number; after: number } | undefined {
  const f = first && v <= after ? 0 : Math.min(v, free);
  const a = v - f;
  return a > after || (a > 0 && !first && f === 0) ? undefined : { free: f, after: a };
}

/** The walk's traversal under a reading; the Corp's is Walk (below). */
export class Traversal<V, S extends WalkState = WalkState> {
  /** Per target and ice position: the rez-set and bypass flags of that ice and every ice inward of it, the part of the
   * set an approach there reads (a memo shared across the rez sets of one question keys on it). */
  private readonly inner: string[][];
  /** Per target: the flags of the targets after it (a later run reads all of its ice). */
  private readonly later: string[];
  /** The rig cards whose counters the walk reads (breakers, Botulus): the others' counters stay out of the memo key. */
  private readonly counted: number[];
  /** Reading.takePrice: the rig indexes some node of this walk reads besides `gone`, and each card's scope class. */
  private readonly takeGrain?: { reads: Set<number>; scope: string[]; price?: number[] };
  /** By run: whether its approaches read the Runner's clicks (key them by clicks). The last run's breach ends the walk, so
   * its clicks are read only by a bioroid's click breaks and a toll paid in clicks (Pulse's subroutine too); on any other run, by the runs after. */
  private readonly clicksRead: boolean[];
  /** The ice a borrowed subroutine may come from, with its subroutines' facts (borrow). */
  private readonly lenders: Lender[];
  /** A once-a-turn or once-a-run bypass mode fits some target ice: the walk's once flags are keyed. */
  private readonly keyUse: boolean;
  /** A draw can matter (some damage, a grip condition or a grip-spending plan on the way). */
  private readonly drawUseful: boolean;
  /** Removing a tag can matter (some condition or effect reads the Runner's tags). */
  private readonly tagUseful: boolean;
  /** The walk's HQ size moves before a reader reads it (hqScan's `useful`): `hqd` in the key, the Corp's draws carried. */
  private readonly hqKeyed: boolean;
  /** The Corp's draws move HQ before a read on this walk: the three `draws` modes may answer differently. */
  readonly drawsRead: boolean;
  /** The Corp's draws can empty R&D on this walk: `cd` in the key. */
  private readonly rdKeyed: boolean;
  /** The reading keeps the line (Reading.step): each fold's ways are handed to it with their steps. */
  private readonly st: boolean;
  /** Memo entries this walk made (Reading.budget). */
  private entries = 0;
  /** The reading's floor (Reading.floor), read once. */
  private readonly floor: number | undefined;
  /** Each swapped ice (swappedIce), made once per walk. */
  private readonly swaps = new Map<string, SearchIce>();
  /** planList's lists, by ice id, then by the granters gone and the Corp's choice (`variant`), then by subroutines to break. */
  private readonly plansBy = new Map<string, Map<string, WalkPlan[][]>>();
  /** The first target is WalkBoard.turnStart's server, so the walk's turn may begin with that run (fromTurnStart). */
  readonly startsTurn: boolean;

  constructor(
    private readonly r: Reading<V, S>,
    /** What it reads of the board, gathered (walkBoard): the search has no `state` in scope. */
    private readonly board: WalkBoard,
    private readonly targets: SearchTarget[],
    /** The memo, shared by the walks of one question over its rez sets (keys carry the flags they read). */
    private readonly memo = new Map<string, V>(),
    /**
     * A run that ends is followed by the rest of the turn (the failed run, above): the turn goes on from the state the run
     * left, and the same target is run again while clicks remain. Off for the gate's single runs and for 'thisRun' (a new
     * run is not this run). The two kinds never share a memo (WalkMemos).
     */
    private readonly retries = false,
    /**
     * The Corp's draws as the walk takes them. 'exact' (default): a draw grows HQ and the Runner may break it.
     * 'grow': a draw grows HQ and is never broken (the Runner has fewer ways: the value is at least the exact one).
     * 'none': a draw changes nothing and is never broken (every exact way, its draws broken for free:
     * the value is at most the exact one, as a smaller HQ never helps the Corp). corp/hold.ts needAtMost brackets the
     * exact walk with the two.
     */
    private readonly draws: WalkDraws = 'exact',
  ) {
    walkWork.q++;
    this.st = !!r.step;
    if (r.floor !== undefined && r.step) throw new Error('walk: a reading with a floor keeps no line (Reading.floor)');
    this.floor = r.floor;
    if ((!r.leavesOut && !r.trashable) || ((!r.leavesOut || !r.noStealEnds) && !r.mark)) throw new Error('walk: a reading that walks row 2 or 19 keeps an end board (trashable, mark)');
    // Keys name the server and the runs still to make, not the run's index: the last run of a sequence and a single run
    // on the same server share their nodes (hold.ts sequenceTo, turnReach)
    const flags = (i: SearchIce) => `${i.inS ? 1 : 0}${i.corpMay ? 'm' : ''}${i.fits ? `<${i.fits}>` : ''}`;
    // An approach reads the flags of the ice inward of it; with retries, a run that ends there is run again from the
    // outermost ice, so it reads them all
    // A server's approach tolls are read after its last ice (atServer): their number names the server in the key (a
    // 'thisRun' question past the approach has only the tolls whose prompt is open, serverTolls)
    // A redirect names its destinations and their tolls (a node past the last ice)
    const tolled = (server: string, list?: TollFacts[]) => (list?.length ? `${server}^${list.length}` : server);
    const redirected = (t: SearchTarget) => (t.redirect ? `>${t.redirect.forced ? '!' : `$${t.redirect.stealth}${t.redirect.program ? 'p' : ''}`}${t.redirect.to.map(d => tolled(d.server, d.approach)).join(',')}` : '');
    const name = (t: SearchTarget) => `${tolled(t.server, t.approach)}${redirected(t)}`;
    this.inner = targets.map(t => t.ice.map((_, pos) => `${name(t)}:${t.ice.slice(0, retries ? t.ice.length : pos + 1).map(flags).join('')}`));
    this.later = targets.map((_, j) => targets.slice(j + 1).map(t => `${name(t)}:${t.ice.map(flags).join('')}`).join('/'));
    // With retries every run's clicks are read (a run that ends leaves the rest of them for the next)
    // The turn-start run's uses only where the first target is its server (no other walk pays the key)
    this.startsTurn = !!board.turnStart && targets[0]?.server === board.turnStart.server;
    const firstClicks = !!board.firstIce?.uses.some(u => u.clicks > 0) || (this.startsTurn && !!board.turnStart?.uses.some(u => u.clicks > 0));
    this.clicksRead = targets.map((t, j) => r.keysClicks || retries || firstClicks || j < targets.length - 1 || t.ice.some(i => i.bioroid || i.encounterFacts?.unless?.clicks !== undefined || i.passFacts?.if?.clicksAtMost !== undefined || i.subs.some(f => f.unless?.clicks !== undefined)) || [t.approach, ...(t.redirect?.to.map(d => d.approach) ?? [])].some(list => !!list?.some(a => a.unless?.clicks !== undefined)));
    // The rig bypass modes that fit some target ice: a card joins the counters keyed only with a counter mode that fits
    // one, and the once flags are keyed only with a once mode that fits one (keys only where read)
    const fit = targets.reduce((m, t) => t.ice.reduce((n, i) => n | (i.fits ?? 0), m), 0);
    const counterUse = new Set<number>();
    let k = 0;
    let once = false;
    for (const c of board.bypasses) {
      for (const m of c.modes) {
        if (fit & (1 << k) && m.counter) counterUse.add(c.idx);
        if (fit & (1 << k) && m.once) once = true;
        k++;
      }
    }
    // The trashers' own lowerings used on the way are kept with the once uses (trasherUse): read where one may be left after a use
    this.keyUse = once || (board.iceTrashers?.crews.length ?? 0) > 1;
    // A lowering card's counters are keyed only where some plan of this walk can spend them
    for (const list of [...Object.values(board.plans), ...fetchPlans(board)]) for (const p of list) for (const i of p.lower?.idxs ?? []) counterUse.add(i);
    for (const i of board.iceTrashers?.counters ?? []) counterUse.add(i);
    this.counted = board.rig.flatMap((r, i) => (r.counted || counterUse.has(i) ? [i] : []));
    const facts = targets.flatMap(t => t.ice.flatMap(i => (i.rezGains ? [...i.subs, i.rezGains] : i.subs)));
    const effects = facts.flatMap(f => f.does);
    const borrows = effects.filter(e => e.kind === 'borrow').length;
    // What a borrow can resolve: the subroutines of every ice it may lend from (borrow, below), gathered
    this.lenders = borrows ? board.lenders : [];
    const lent = this.lenders.flatMap(l => l.facts);
    const all = [...facts, ...lent];
    const allEffects = all.flatMap(f => f.does);
    if (r.takePrice && r.trashable) {
      // A free card stands in for another only where every take of this question admits both; the scope
      // class is which of the question's takes ("trash 1 installed what", a bounce's any card) may take it
      const whats = [...new Set(allEffects.flatMap(e => (e.kind === 'trashInstalled' ? [e.what] : e.kind === 'toGrip' ? ['card' as const] : [])))].sort();
      const by = whats.map(w => new Set(r.trashable!(w)));
      if (allEffects.some(e => e.kind === 'trashInstalled')) this.takeGrain = { reads: rigReadsOf(board, targets, this.counted), scope: board.rig.map((_, i) => by.map(s => (s.has(i) ? 1 : 0)).join('')) };
    }
    // The approach tolls with the encounters': their tags and net damage count where the encounters' do
    const encounters = targets.flatMap(t => [...t.ice.flatMap(i => (i.encounterFacts ? [i.encounterFacts] : [])), ...(t.approach ?? []), ...(t.redirect?.to.flatMap(d => d.approach ?? []) ?? [])]);
    // A draw helps only when the grip can run short (10.4.4): the most the targets can take from it on one pass (damage,
    // net damage paid instead, X counted at the most tags the walk can carry; each borrow at the most one lent subroutine
    // takes) is more than it holds, or any at all when a run may be made again; a grip condition or a plan that spends
    // grip cards (Audrey v2: a plan with `grip`) always counts
    const most = (list: number[]) => list.reduce((a, b) => Math.max(a, b), 0);
    const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
    const tagsOf = (f: SubFacts) => sum(f.does.map(e => (e.kind === 'tags' && typeof e.n === 'number' ? e.n : 0)));
    const tagGains = [...targets.flatMap(t => t.ice.map(i => (i.rezFacts?.tags ?? 0))), ...encounters.map(e => (e.toll?.tags ?? 0) + (e.unless?.tags ?? 0)), board.iceTrashers?.crews.length ?? 0];
    const tagsMost = board.tags + sum(tagGains) + sum(facts.map(tagsOf)) + borrows * most(lent.map(tagsOf));
    const gripOf = (f: SubFacts) => sum(f.does.map(e => (e.kind === 'damage' ? (e.n === 'runnerTags' ? tagsMost : e.n) : 0))) + (f.unless?.netDamage ?? 0);
    const gripMost = sum(facts.map(gripOf)) + sum(encounters.map(e => e.unless?.netDamage ?? 0)) + borrows * most(lent.map(gripOf));
    const doubling = allEffects.some(e => e.kind === 'tags' && e.n === 'runnerTags');
    // With retries a run may be made again, so any damage can add up past the grip
    this.drawUseful = doubling || allEffects.some(e => e.kind === 'endRun' && e.if?.kind === 'hqMoreThanGrip') || Object.values(board.plans).some(list => list.some(p => p.grip > 0)) || gripMost > board.grip || (retries && gripMost > 0) || !!board.swapFirst;
    // A toll reads no tags (TollFacts has no tag condition), so the approach facts add nothing here: they join tagGains
    this.tagUseful = all.some(f => f.when?.kind === 'runnerTagsAtLeast') || allEffects.some(e => (e.kind === 'endRun' && e.if?.kind === 'runnerTagsAtLeast') || ((e.kind === 'damage' || e.kind === 'tags') && e.n === 'runnerTags') || (e.kind === 'corpGainsCredits' && e.n === 'perRunnerTag')) || targets.some(t => t.stoppers?.some(s => s.tags > 0 && s.times === undefined));
    // More than one run when the turn goes on after an end (retries), runs several targets, begins with the
    // turn-start run, or may rerun after a stopper's end (hqScan asks only whether there is a later run, however many)
    const runs = retries || targets.length > 1 || this.startsTurn || targets.some(t => t.stoppers?.length) ? 2 : 1;
    const hq = hqScan(board, targets, lent, runs);
    this.hqKeyed = hq.useful;
    this.drawsRead = hq.useful && hq.grows > 0;
    this.rdKeyed = hq.useful && hq.grows > 0 && board.rd !== undefined && (runs > 1 || board.rd < hq.grows);
  }

  /** The Runner's best so far is at the reading's floor, so no other way can be less (Reading.floor). */
  private atFloor(v: V): boolean {
    // Only a number-valued reading has a floor (Reading.floor's type)
    return this.floor !== undefined && (v as unknown as number) <= this.floor;
  }

  /** The Corp's HQ size on this line (WalkBoard.hq, moved by the walk's draws and trashes where hqKeyed). */
  private hqNow(ws: S): number {
    return this.board.hq + (ws.hqd ?? 0);
  }

  /** The line with `n` cards more in HQ (less, negative): a smaller HQ helps the Runner on a later run (`moved`). Unkeyed walks keep HQ fixed. */
  private hqMoves(ws: S, n: number): S {
    return this.hqKeyed ? { ...ws, hqd: (ws.hqd ?? 0) + n, ...(n < 0 ? { moved: true } : {}) } : ws;
  }

  /** A memo entry made, counted against the reading's budget (WalkBudget past it). */
  private remember(key: string, v: V): void {
    this.memo.set(key, v);
    if (this.r.budget !== undefined && ++this.entries > this.r.budget) throw new WalkBudget();
  }

  /** The walk state in a memo key (run j: the clicks only where they are read, the stack where a run may follow). */
  private wsKey(ws: S, j: number): string {
    return `${this.clicksRead[j] ? ws.clicks : '-'}|${ws.tags}|${ws.grip}|${this.retries || j < this.targets.length - 1 ? ws.stack : '-'}|${ws.corp}|${ws.fund}|${ws.hosted}|${ws.stealth}|${ws.programs}|${this.counters(ws)}|${ws.gone}|${ws.up}|${ws.spike ? 1 : 0}|${ws.mayfly}|${ws.drew ? 1 : 0}|${ws.chose}|${ws.trashed}|${ws.bp}${this.runKey(ws)}${this.retries ? (ws.moved ? '|1' : '|0') : ''}${this.useKey(ws, true)}${this.board.firstEnd ? (ws.endUsed ? '|E' : '|e') : ''}${ws.stop ? `|s${ws.stop}${ws.reran ? `r${ws.reran}` : ''}` : ''}${ws.startRun ? '|S' : ''}${ws.owed ? `|o${ws.owed}` : ''}${ws.swap ? '|W' : ''}${ws.lost ? `|l${ws.lost}` : ''}${this.hqKey(ws)}${this.r.keyTail(ws)}`;
  }

  /** The line's HQ moves and R&D draws, in a memo key where the walk reads them. */
  private hqKey(ws: S): string {
    return `${this.hqKeyed ? `|h${ws.hqd ?? 0}` : ''}${this.rdKeyed ? `|c${ws.cd ?? 0}` : ''}`;
  }

  /** The bypass uses spent, for a memo key, where read (`run`: the once-per-run flags and the run's encounters too). */
  private useKey(ws: S, run: boolean): string {
    const f = this.firstUses(ws);
    return `${this.board.fromGrip ? `|i${ws.gripAt ?? ''}` : ''}${this.keyUse ? `|u${ws.used}${run ? `/${ws.usedRun}` : ''}` : ''}${run && f ? `|e${Math.min(ws.enc, f.cap)}` : ''}`;
  }

  /** The first-ice uses of the run under way: the turn-start run's, else the board's ('thisRun'). */
  private firstUses(ws: S): WalkBoard['firstIce'] {
    if (ws.reran) return undefined; // The rerun is a new run (5.2.7f), with none of the first run's
    return ws.startRun ? this.board.turnStart : this.board.firstIce;
  }

  /** The runs begun, for a memo key, where a card acts as a run begins (once no Side Hustle is left, only whether a run has begun). */
  private runKey(ws: S): string {
    const list = this.board.runBegins;
    if (!list.length) return '';
    return `|${list.some(b => b.credits && !ws.gone.includes(b.idx)) ? ws.runs : Math.min(ws.runs, 1)}`;
  }

  /** The counters the walk reads, for a memo key. */
  private counters(ws: S): string {
    let s = '';
    for (const i of this.counted) s += `${ws.virus[i]},${ws.power[i]};`;
    return s;
  }

  /** The least pool that gets the Runner through every target in order, its turn's clicks in `ws` (runnerTurn). */
  turn(ws: S): V {
    return this.beforeRun(ws, 0);
  }

  /**
   * The walk's turn begun by the turn-start run (WalkBoard.turnStart; FAIL where the first
   * target is not its server). The pool counts the earning clicks' credits from the start (beforeRun); this run comes
   * before any action (5.7.1d, f), so `later` (those credits less the turn-start payments) is lost to it and gained back
   * as the next action comes (`owed`). No click is spent on it. It begins as beforeRun's runs do (6.9.1b-c, 10.6.3a).
   */
  fromTurnStart(ws: S, later: number): V {
    if (!this.startsTurn || ws.clicks < this.targets.length - 1) return this.r.fail;
    const fund = this.board.badPublicity + ws.bp;
    const fresh = this.board.firstEnd && this.board.firstEnd.prevent === undefined ? { endUsed: true } : {};
    return this.r.lose(ws, later, w => this.runBegins({ ...w, spike: false, usedRun: [], enc: 0, fund, moved: false, startRun: true, owed: later, ...fresh }, x => this.approach(x, 0, this.targets[0].ice.length - 1)));
  }

  /** The least pool from the approach of the ice at `pos` of the first target (thisRun: the run under way). */
  fromIce(ws: S, pos: number): V {
    return this.approach(ws, 0, pos);
  }

  /**
   * The first target's run from its start (the Corp's questions never call it): the clicks and the fund as
   * the caller gives them (the clicks left after the run's own; the fund, bad publicity plus a run event's bonus,
   * 10.6.3a), never overwritten here; Pressure Spike's use, the once-a-run uses and the encounters start again; the
   * run-begin cards act (6.9.1c); then the outermost ice is approached (6.9.1d, f), with no ice the Movement Phase.
   */
  fromRunStart(ws: S): V {
    return this.runBegins({ ...ws, spike: false, usedRun: [], enc: 0, moved: false }, w => this.approach(w, 0, this.targets[0].ice.length - 1));
  }

  /**
   * The first target's run under way at its server's approach: the
   * approach has begun (6.9.4e's rez window, 6.9.4g's tolls), so the Movement Phase's jack-out window is behind it (6.9.4c;
   * 6.1.5b's "before approaching the server" is over): the tolls still ahead, then the breach. `approach(pos < 0)` keeps
   * 6.1.5b's jack-out for a run that has not yet approached (a run from its start, a later run).
   */
  fromServer(ws: S): V {
    return this.arrive(ws, 0, true);
  }

  /** The first target's run at its redirect's prompt (Baker's), past the jack-out: the node. */
  fromRedirect(ws: S): V {
    return this.arrive(ws, 0, false);
  }

  /**
   * The first target's run under way in a Movement Phase after the ice `after`: the Runner may jack out there
   * (6.9.4c) where the reading jacks out, else it moves on to the ice at `pos` (or the server, -1).
   */
  fromMovement(ws: S, pos: number, after: string): V {
    if (this.r.jackOut && this.r.grain === 'jack') return this.jacked(ws, after);
    const on = this.approach(ws, 0, pos);
    return this.r.jackOut ? this.r.runner(on, this.jacked(ws, after)) : on;
  }

  /**
   * Before run j: the Runner may draw (5.2.7c) or remove a tag (5.2.7g: a click and 2 credits) with a click it keeps
   * clear of the runs still to make, then runs (5.2.7f). Earning comes first (runnerEarnings at the turn's start): a
   * credit in the pool earlier is never worse.
   */
  private beforeRun(ws: S, j: number): V {
    // After the turn-start run, the earning clicks' credits come to the pool before the next action
    if (ws.owed) return this.r.gain({ ...ws, owed: 0, startRun: false }, ws.owed, w => this.beforeRun(w, j));
    // The run before this one has ended (6.9.6d): its run-long marks are gone (CR 6.8.5)
    if (this.r.newRun) ws = this.r.newRun(ws);
    const runs = this.targets.length - j;
    // The additional cost to run this server (6.9.1a; WalkBoard.runCosts: Cold Site Server's clicks and credits, Reduced
    // Service's credits), paid as the run is initiated, from the pool, before the fund is filled (6.9.1b)
    const cost = this.board.runCosts?.[this.targets[j].server];
    if (ws.clicks < runs + (cost?.clicks ?? 0)) return this.r.fail;
    const key = `b|${this.inner[j][this.targets[j].ice.length - 1] ?? this.targets[j].server}|${this.later[j]}|${ws.clicks}|${ws.tags}|${ws.grip}|${ws.stack}|${ws.corp}|${ws.hosted}|${ws.stealth}|${ws.programs}|${this.counters(ws)}|${ws.gone}|${ws.up}|${ws.drew ? 1 : 0}|${ws.chose}|${ws.trashed}|${ws.bp}${this.runKey(ws)}${this.useKey(ws, false)}${ws.stop ? `|s${ws.stop}${ws.reran ? `r${ws.reran}` : ''}` : ''}${this.hqKey(ws)}${this.r.keyTail(ws)}`;
    const hit = this.memo.get(key);
    if (hit !== undefined) return hit;
    // 6.9.1b, 10.6.3a: the bad publicity fund is filled as each run begins, with what the Corp took on earlier runs
    const fund = this.board.badPublicity + ws.bp;
    // Once-a-run uses and the run's encounters start again with each run, as Pressure Spike's use does
    // A run the walk begins is not Shred's (WalkBoard.firstEnd: the first target's run, from its start or under way)
    const fresh = this.board.firstEnd && this.board.firstEnd.prevent === undefined ? { endUsed: true } : {};
    // A run the walk begins is not the turn-start run (its first-ice uses are that run's only)
    const own = this.board.turnStart ? { startRun: false } : {};
    const begin = (w: S) => this.runBegins({ ...w, clicks: w.clicks - 1 - (cost?.clicks ?? 0), spike: false, usedRun: [], enc: 0, fund, moved: false, ...fresh, ...own }, x => this.approach(x, j, this.targets[j].ice.length - 1));
    let best = cost?.credits ? this.r.payPool(ws, cost.credits, begin) : begin(ws);
    if (ws.clicks > runs) {
      if (this.drawUseful && ws.stack > 0) {
        // 5.2.7c; the turn's first draw may give more (WalkBoard.firstDraw), at most the stack
        const n = Math.min(ws.stack, ws.drew ? 1 : this.board.firstDraw);
        best = this.atFloor(best) ? best : this.r.runner(best, this.beforeRun({ ...ws, clicks: ws.clicks - 1, grip: ws.grip + n, stack: ws.stack - n, drew: true }, j));
      }
      // 5.2.7g: a click and 2 credits from the pool (row 1)
      if (this.tagUseful && ws.tags > 0) best = this.atFloor(best) ? best : this.r.runner(best, this.r.payPool({ ...ws, clicks: ws.clicks - 1, tags: ws.tags - 1 }, 2, w => this.beforeRun(w, j)));
    }
    this.remember(key, best);
    return best;
  }

  /**
   * The run begins (6.9.1c; WalkBoard.runBegins): each Side Hustle places its credit and, at its payout, the Runner takes
   * all of them (1.10.4a), trashes it and draws; the first time this turn, Knickknack's trash as the bound (the largest
   * printed install cost among the other installed cards, the card kept) and a draw. The pool needed before a gain is the
   * rest's need less the gain, at least 0 (a gain pays only what comes after it). A credit placed, and Knickknack's gain
   * and draw, are progress a later run reads in the Runner's favour (`moved`).
   */
  private runBegins(ws: S, then: (w: S) => V): V {
    if (!this.board.runBegins.length) return then(ws);
    return this.begins({ ...ws, runs: ws.runs + 1 }, 0, 0, ws.runs === 0, then);
  }

  /** The run-begin cards from the k-th on, `gain` gained so far (`first`: the turn's first run begins). */
  private begins(ws: S, k: number, gain: number, first: boolean, then: (w: S) => V): V {
    const list = this.board.runBegins;
    const draw = (x: S, n: number): S => {
      const d = Math.min(n, x.stack);
      return { ...x, grip: x.grip + d, stack: x.stack - d };
    };
    let w = ws;
    for (; k < list.length; k++) {
      const b = list[k];
      if (w.gone.includes(b.idx)) continue;
      if (b.credits) {
        const held = b.credits.hosted + b.credits.place * w.runs;
        w = { ...w, moved: true };
        if (held >= b.credits.takeAllAt) {
          gain += held;
          w = draw({ ...w, gone: this.taken(w.gone, [b.idx]) }, b.credits.draw);
        }
      }
      if (b.trashForCost && first && !b.trashForCost.used) {
        const t = b.trashForCost;
        if (!this.r.trashForCostBound) {
          // Row 21 off: "you may trash 1 of your other installed cards. If you do, gain credits equal to its printed
          // install cost and draw 1 card": the Runner's choice of the card, or none
          const at = w;
          const none = this.begins(at, k + 1, gain, first, then);
          let best = this.st ? this.r.step!({ kind: 'trashForCost', card: null }, none) : none;
          t.costs.forEach((c, i) => {
            if (i === b.idx || at.gone.includes(i)) return;
            const v = this.begins({ ...draw({ ...at, gone: this.taken(at.gone, [i]) }, t.draw), moved: true }, k + 1, gain + c, first, then);
            best = this.atFloor(best) ? best : this.r.runner(best, this.st ? this.r.step!({ kind: 'trashForCost', card: i }, v) : v);
          });
          return best;
        }
        // Row 21: Knickknack's trash as its bound, the largest printed install cost among the other installed cards
        gain += t.costs.reduce((n, c, i) => (i === b.idx || w.gone.includes(i) ? n : Math.max(n, c)), 0);
        // Its gain and draw stay with the Runner after a run that fails, so a later run reads them
        // (the bound's card is kept, a known widening toward "does not hold")
        w = { ...draw(w, t.draw), moved: true };
      }
    }
    return this.r.gain(w, gain, then);
  }

  /**
   * 6.9.4g: the Runner approaches the server of run j (also with no ice: 6.9.1, the run moves directly to the Movement
   * Phase): each of its approach tolls still ahead (serverTolls: its rezzed root cards') applies in turn through the
   * encounter's toll code (meets: the Runner's choice among `unless`'s alternatives), each its own triggered ability;
   * then the breach (6.9.5). The order among the tolls does not change the least pool for any reading: each is a fold
   * over the Runner's alternatives on the state the last left, and the tolls today are copies of one card (Manegarm
   * Skunkworks), so any order walks the same lines. An unrezzed card the Corp could rez before the approach (6.9.1e,
   * 6.9.2b, 6.9.4e) is not read (`corpMay`: toward "the Runner gets in" for the Corp's question). On the
   * Runner's target, the Corp's rezzed run stoppers (`stoppers`) are its choice before the tolls (paid, 6.9.4e) and
   * after them (triggers, 6.9.4g): `stops`. On a redirected line the paid ones were asked before the redirect (`arrive`)
   * and the triggers are the destination's (`WalkStopper.at`); the destination's paid stoppers have no window (6.9.4g
   * goes on to 6.9.5, 9.2.8c) and are not gathered.
   */
  private atServer(ws: S, j: number, k: number, paid: boolean): V {
    // The Corp's paid stoppers first (6.9.4e: `paid`, that window still ahead and not asked yet), then the tolls, then
    // the approach triggers (6.9.4g) of the server approached (the destination's on a redirected line)
    if (k === 0 && paid) return this.stops(ws, j, 'paid', w => this.serverTolls(w, j, 0));
    return this.serverTolls(ws, j, k);
  }

  /** The server's approach tolls from the k-th (6.9.4g), then its approach triggers and the breach. */
  private serverTolls(ws: S, j: number, k: number): V {
    const t = this.targets[j];
    const list = ws.dest === undefined ? t.approach : t.redirect?.to.find(d => d.server === ws.dest)?.approach;
    if (!list || k >= list.length) return this.archivesSub(ws, j, w => this.stops(w, j, 'trigger', x => this.breach(x, j)));
    return this.meets(ws, list[k], w => this.serverTolls(w, j, k + 1), { key: '', j }, `${ws.dest ?? t.server}^${k}`);
  }

  /** Nanisivik Grid's subroutine from a facedown Archives ice as the run approaches its server (WalkBoard.archivesSub). */
  private archivesSub(ws: S, j: number, then: (w: S) => V): V {
    const a = this.board.archivesSub;
    if (!a || (ws.dest ?? this.targets[j].server) !== a.server) return then(ws);
    const odds = (p: number, yes: () => V, no: () => V): V => (this.r.odds ? this.r.odds(p, yes, no) : p >= 1 ? yes() : no());
    const net = a.net;
    const rest = () => (net ? odds(net.p, () => then(this.damaged(ws, net.n, 'net')), () => then(ws)) : then(ws));
    return odds(a.p, () => this.ended(ws, j, then), rest);
  }

  /**
   * LEO's end: the Corp's choice to end the run with a stopper
   * of `window` (WalkStopper), each use it can pay on this state, or to let the run go on (`next`): the reading's `corp`
   * fold (the Runner's, the min: the worst case, as Boto's row 18). A use's cost is carried (`stop`; the Corp's credits,
   * the Runner's tags) and its end goes through `ended` with the run going on as `on` (Shred's first end: the cost
   * stays paid and the Corp may use another). Each is used as often as it can be paid (WalkStopper.times, the walk
   * state's cost checks) and an approach trigger once per approach (`fired`: the stoppers used in this window, read on
   * the way on from a first end); after an end, a rerun (`reopen`): one a walk where every stopper is
   * used once (the Corp's decisions read them so), else as many as the clicks allow, each ended as often as the Corp can pay.
   */
  private stops(ws: S, j: number, window: WalkStopper['window'], next: (w: S) => V, fired: readonly number[] = []): V {
    const list = this.targets[j].stoppers;
    if (!list) return next(ws);
    // The attacked server's: the destination's on a redirected line (`at`), else the target's
    const here = ws.dest ?? this.targets[j].server;
    const asked = (s: WalkStopper) => s.window === window && (s.at ?? this.targets[j].server) === here;
    if (ws.dest !== undefined && list.some(asked)) walkRedirectStops.trigger++;
    const used = ws.stop ?? [];
    const gone = new Set<string>();
    for (const u of used) {
      const [si, ui] = u.split('.').map(Number);
      const card = list[si].uses[ui].card;
      if (card) gone.add(card);
    }
    // Run again after every end while some stopper here may be paid more than once (a click each); else once a walk
    const again = list.some(s => s.times !== 1);
    let end: V | undefined;
    let letIn: V | undefined;
    list.forEach((s, si) => {
      if (!asked(s) || fired.includes(si)) return;
      if (s.times !== undefined && used.filter(u => u.startsWith(`${si}.`)).length >= s.times) return;
      if (this.hqNow(ws) < s.hq || ws.tags < s.tags) return;
      s.uses.forEach((u, ui) => {
        const credits = s.credits + (u.rez ?? 0);
        if (ws.corp < credits) return;
        if (u.card && (gone.has(u.card) || (u.ice && (ws.trashed.includes(u.card) || !(u.rezzed || ws.up.includes(u.card)))))) return;
        // An ice the use trashes is gone for the rest of the turn (`trashed`, as an ice that trashed itself)
        const trashed = u.card && u.ice ? [...ws.trashed, u.card].sort() : ws.trashed;
        const w: S = { ...this.hqMoves(ws, -s.hq), corp: ws.corp - credits, tags: ws.tags - s.tags, trashed, stop: [...used, `${si}.${ui}`].sort(), reopen: !ws.reran || again };
        letIn ??= next(ws);
        const v0 = this.ended(w, j, x => this.stops({ ...x, reopen: false }, j, window, next, s.window === 'trigger' ? [...fired, si] : fired), letIn);
        const v = this.st ? this.r.step!({ kind: 'corp', what: 'stop', ice: s.id, choice: u.card ?? 'end' }, v0) : v0;
        end = end === undefined ? v : this.r.corp(end, v);
      });
    });
    if (end === undefined || letIn === undefined) return next(ws);
    return this.r.corp(end, this.st ? this.r.step!({ kind: 'corp', what: 'stop', ice: list.find(asked)!.id, choice: 'x' }, letIn) : letIn);
  }

  /**
   * The one owner of a redirect; forced and chosen: "when you would approach" the server of run j, past
   * the Movement Phase's jack-out (6.9.4c), the attacked server changes and the run approaches the new one, its tolls,
   * then its breach (6.9.4d-g). `dest` holds it for the tolls, the breach and EndBoard.dest; a later run clears it.
   */
  private arrive(ws: S, j: number, paid: boolean): V {
    const r = this.targets[j].redirect;
    if (!r || ws.dest !== undefined || ws.reran) return this.atServer(ws, j, 0, paid);
    // 6.9.4e's paid window comes before the redirect (6.9.4g's "would approach", 9.9.1b): the Corp's paid stoppers
    // are asked there, the attacked server still the target's, before the Runner's choice; at Baker's prompt (`paid`
    // false: fromRedirect) that window is over (9.9.4d, 9.2.8c) and none is asked
    const choose = (w0: S): V => {
      const go = (w: S, server: string | null): V => {
        const v = this.atServer(server === null ? w : { ...w, dest: server }, j, 0, false);
        return this.st && !r.forced ? this.r.step!({ kind: 'redirect', server }, v) : v;
      };
      if (r.forced) return go(w0, r.to[0].server);
      let best = go(w0, null);
      // A program's stealth cost (Baker's): the program-only payers' credits first, as the engine's creditSources
      const own = r.program ? Math.min(r.stealth, w0.programs) : 0;
      if (w0.stealth + own >= r.stealth) for (const d of r.to) best = this.atFloor(best) ? best : this.r.runner(best, go({ ...w0, programs: w0.programs - own, stealth: w0.stealth - (r.stealth - own) }, d.server));
      return best;
    };
    if (!paid) return choose(ws);
    if (this.targets[j].stoppers?.some(x => x.window === 'paid' && x.at === undefined)) walkRedirectStops.paid++;
    return this.stops(ws, j, 'paid', choose);
  }

  /** The breach of run j (6.9.5), after the damage of its success (WalkBoard.successDamage): the turn goes on to the next target, Mayfly trashed as the run ends. */
  private breach(ws: S, j: number): V {
    const hit = this.board.successDamage?.[ws.dest ?? this.targets[j].server];
    if (hit) {
      if (hit.n > ws.grip) return this.r.flatline;
      ws = this.damaged(ws, hit.n, hit.type);
    }
    if (j + 1 >= this.targets.length) return this.r.breach(this.runEnds(ws));
    // 6.9.6b, 10.6.3b: what is left in the bad publicity fund goes back to the bank
    return this.beforeRun({ ...ws, fund: 0, gone: this.taken(ws.gone, ws.mayfly), mayfly: [], dest: undefined }, j + 1);
  }

  /**
   * Run j ended before its breach (a subroutine or a toll ended it, 6.1.4): with retries the turn goes on from the state
   * it left, which the walk carries (the ice it rezzed stay rezzed, the Corp's credits, the counters, tags and grip, the
   * click spent), and run j is made again while clicks remain; what lasts "for this run" ends with it (the fund goes back,
   * 10.6.3b; Mayfly is trashed; Pressure Spike's use and a rez's gained subroutine, Thunderbolt's, are the run's only).
   * Without retries an ended run fails. A flatline (10.4.4) is not an ended run: the game is over.
   * The cut: a run is made again only if it `moved`, that is changed
   * something a later run reads in the Runner's favour. Everything a failed run leaves for the Runner sets
   * it, and a fact added to "what stays" must be added here: a rez (with it the Corp's credits spent, a lasting
   * choice such as Lycian's, a rez-time fact used up such as Ping's tag; set at any rez, one the Corp pays 0 for too),
   * a Corp gain of credits, an ice that trashed itself, a credit Side Hustle placed, Knickknack's gain, a counter a full break gains (Curupira). All else a run changes (a click, tags, damage, credits, counters
   * or cards spent) leaves the Runner no better off than at its start, where every way on was open already, so a retry
   * finds nothing new. The brute-force reference (tests/holdWalkReference.test.ts) keeps no cut.
   *
   * `letIn`: a stopper's end, and what the run is worth if the Corp does not stop it. The Corp keeps the lower of the
   * two and a rerun can only raise the end, so an end already above `letIn` loses to it unwalked. A tie is walked: the
   * line keeps the stop there. Not read with firstEnd, where the end is not the only way on.
   */
  private ended(ws: S, j: number, on?: (w: S) => V, letIn?: V): V {
    // WalkBoard.firstEnd: Shred's first end, the run going on (`on`, the way on from where the end came) or the
    // Corp's choice of the end and the run going on
    const f = this.board.firstEnd;
    // Lucky Charm (WalkBoard.firstEnd.prevent): while it is in the rig, the Runner's choice of the end (the card kept for
    // a later end) and the run going on, the card gone
    if (f && on && !ws.endUsed && f.prevent !== undefined) {
      if (ws.gone.includes(f.prevent)) return this.ended(ws, j);
      return this.r.runner(this.ended(ws, j), on({ ...ws, endUsed: true, gone: this.taken(ws.gone, [f.prevent]) }));
    }
    if (f && on && !ws.endUsed) {
      const w = { ...ws, endUsed: true };
      if (this.hqNow(w) < f.x) return on(w);
      // The Corp reveals and trashes x cards from HQ for the end
      return this.r.corp(this.ended(this.hqMoves(w, -f.x), j), on(w));
    }
    if (!this.retries || !ws.moved) {
      const out = this.r.end(this.runEnds(ws), 'out');
      // After a stopper's end the Runner may run the same target again (`reopen`), the use spent (`stop`): a bait run's
      // worth is the run it opens. The rerun reads the server without a card a subroutine may have installed there
      // No rerun at the coarser grains (WalkGrain)
      if (!ws.reopen || ws.clicks < 1 || (this.r.grain && this.r.grain !== 'noGrip')) return out;
      if (letIn !== undefined && !f && this.r.value && this.r.value(out) > this.r.value(letIn)) return out;
      const again = this.beforeRun({ ...ws, reopen: false, reran: (ws.reran ?? 0) + 1, fund: 0, gone: this.taken(ws.gone, ws.mayfly), mayfly: [], dest: undefined }, j);
      return this.r.runner(out, this.st ? this.r.step!({ kind: 'rerun', server: this.targets[j].server }, again) : again);
    }
    return this.beforeRun({ ...ws, fund: 0, gone: this.taken(ws.gone, ws.mayfly), mayfly: [], dest: undefined }, j);
  }

  /** The Runner jacks out (6.1.5; row 14) after `after` (an ice passed, a subroutine, or the server with no ice): the run ends (6.9.6), not made again. */
  private jacked(ws: S, after: string): V {
    const v = this.r.end(this.runEnds(ws), 'jack', after);
    return this.st ? this.r.step!({ kind: 'jack', after }, v) : v;
  }

  /** The state as the last run ends, for the reading's end board: Mayfly is trashed (its text: "when the run ends"). */
  private runEnds(ws: S): S {
    return ws.mayfly.length ? { ...ws, gone: this.taken(ws.gone, ws.mayfly), mayfly: [] } : ws;
  }

  /**
   * `gone` with the rig cards `ids` taken from the rig, and with each the cards hosted on it (rules 1.13.13;
   * WalkBoard.rigHosts), sorted. With no hosted card it is the plain `[...gone, ...ids]` sorted.
   */
  private taken(gone: number[], ids: number[]): number[] {
    const hosts = this.board.rigHosts;
    const out = [...gone, ...ids];
    if (hosts) for (const i of ids) for (const h of hosts[i] ?? []) if (!out.includes(h)) out.push(h);
    return ascending(out);
  }

  private approach(ws: S, j: number, pos: number): V {
    if (pos < 0) {
      // Row 14: with no ice the run moves to the Movement Phase (6.9.1f), where the Runner may jack out (6.1.5b)
      if (this.r.jackOut && !this.targets[j].ice.length) return this.r.runner(this.arrive(ws, j, true), this.jacked(ws, this.targets[j].server));
      return this.arrive(ws, j, true);
    }
    const at = `${pos}|${this.inner[j][pos]}|${this.later[j]}`;
    const key = `${at}|${this.wsKey(ws, j)}`;
    const hit = this.memo.get(key);
    if (hit !== undefined) return hit;
    const ice = this.targets[j].ice[pos];
    // Row 14: the Movement Phase after the ice, rezzed, unrezzed or bypassed (6.9.4a-c): the Runner may jack out before
    // it moves inward or approaches the server (6.1.5a; before the server's approach tolls, 6.9.4g)
    // At the 'jack' grain the Runner jacks out after the first ice it meets (WalkGrain)
    const jackOnly = this.r.jackOut && this.r.grain === 'jack';
    const moved = jackOnly ? (w: S) => this.jacked(w, ice.id) : this.r.jackOut ? (w: S) => this.r.runner(this.approach(w, j, pos - 1), this.jacked(w, ice.id)) : (w: S) => this.approach(w, j, pos - 1);
    // An unrezzed ice passed has no abilities: its pass facts are read only where it is met rezzed (passed)
    const next = ice.passFacts ? (w: S) => this.passed(w, ice, moved, { key: at, j }) : moved;
    let v: V;
    // An ice that trashed itself on an earlier run of the turn is not there (passed as if it were not installed, so with
    // no Movement Phase of its own)
    if (ws.trashed.includes(ice.id)) v = this.approach(ws, j, pos - 1);
    else if (ice.corpMay && !ice.rezzed && !ws.up.includes(ice.id)) v = this.corpMayRez(ws, ice, next, moved, { key: at, j });
    else if (!ice.rezzed && !ws.up.includes(ice.id)) {
      // 6.9.2c: unrezzed ice the Corp does not rez is passed; 6.4.3: ice of S is rezzed as it is approached
      const paid = ws.corp - ice.rezCost;
      // A hosted card that pays the Runner as its host is rezzed (Saci) pays before the encounter: the pool needed before
      // the rez is that much less (a card the walk has trashed pays nothing)
      const pays = (w: S) => ice.rezPays.reduce((n, [i, c]) => (w.gone.includes(i) ? n : n + c), 0);
      v = ice.inS && paid >= 0 ? this.liability({ ...ws, corp: paid, up: [...ws.up, ice.id].sort(), moved: true }, ice, w => this.r.gain(w, pays(w), x => this.rezzed(x, ice, next, { key: at, j }))) : moved(ws);
    } else v = this.encounter(ws, ice, next, { key: at, j });
    // Row 13: a bypass is an option of the encounter, for every reading
    this.remember(key, v);
    return v;
  }

  /**
   * The Runner passes a rezzed ice (6.9.4a; after its encounter, or bypassed, 6.5.8a): its pass facts (SearchIce.passFacts)
   * while their condition holds on the clicks left then, in the subroutine vocabulary (effects, no subroutine: -1); then
   * the Movement Phase (`then`). Vertigo's "cannot steal or trash" is effects' row 19.
   */
  private passed(ws: S, ice: SearchIce, then: (w: S) => V, at: Step): V {
    const f = ice.passFacts!;
    // An ice trashed in its own encounter (ZATO City Grid, its own trashThisIce) is not passed: no pass abilities
    if (ws.trashed.includes(ice.id)) return then(ws);
    const holds = f.if?.clicksAtMost === undefined || ws.clicks <= f.if.clicksAtMost;
    return holds ? this.effects(ws, ice.id, f.does, -1, 0, then, at) : then(ws);
  }

  /**
   * The Runner's reading (SearchIce.corpMay): the Corp's choice at a known unrezzed ice's approach, rez it or
   * not (6.9.2b-c), folded as the Corp's (Reading.corp: the worse for the Runner). A rez the Corp cannot pay in full is not
   * an option (1.16.1): the ice is passed. The rez as the S path makes it (above): its cost from `ws.corp`, the liability
   * choice, Saci's pay, the rez-time facts; the Corp's S path is left as it was (its lines unchanged). `next`: on past the
   * ice rezzed (its pass facts read, passed); `unrezzed`: on past it unrezzed, an ice with no abilities.
   */
  private corpMayRez(ws: S, ice: SearchIce, next: (w: S) => V, unrezzed: (w: S) => V, at: Step): V {
    const paid = ws.corp - ice.rezCost + (ws.reran ? this.targets[at.j].rezTax ?? 0 : 0);
    if (paid < 0) return unrezzed(ws);
    const pays = (w: S) => ice.rezPays.reduce((n, [i, c]) => (w.gone.includes(i) ? n : n + c), 0);
    const rez = this.liability({ ...ws, corp: paid, up: [...ws.up, ice.id].sort(), moved: true }, ice, w => this.r.gain(w, pays(w), x => this.rezzed(x, ice, next, at)));
    const pass = unrezzed(ws);
    if (!this.st) return this.r.corp(rez, pass);
    return this.r.corp(this.r.step!({ kind: 'corp', what: 'rez', ice: ice.id, choice: 'rez' }, rez), this.r.step!({ kind: 'corp', what: 'rez', ice: ice.id, choice: 'pass' }, pass));
  }

  /**
   * A liability rez's additional cost (Valentão, Piranhas: "take 1 bad publicity or remove 1 tag"; 1.14.3a), the
   * Corp's choice worse for the Runner (ruling 6): the bad publicity fills the fund from the next run on (10.6.3c), the
   * tag is gone at once. Paid before the rez's own effects.
   */
  private liability(ws: S, ice: SearchIce, then: (w: S) => V): V {
    if (!ice.liability) return then(ws);
    const bp = then({ ...ws, bp: ws.bp + 1 });
    if (ws.tags === 0) return bp;
    const tag = then({ ...ws, tags: ws.tags - 1 });
    return this.st ? this.r.corp(this.r.step!({ kind: 'corp', what: 'liability', ice: ice.id, choice: 'badPublicity' }, bp), this.r.step!({ kind: 'corp', what: 'liability', ice: ice.id, choice: 'tag' }, tag)) : this.r.corp(bp, tag);
  }

  /** The ice was rezzed during this run against its server: its rez-time facts (Flyswatter: purge virus counters). */
  private rezzed(ws: S, ice: SearchIce, next: (w: S) => V, at: Step): V {
    if (ice.choices?.length && this.choiceOf(ice, ws) === '') {
      // Lycian: the Corp chooses the ice's subtypes as it rezzes it, the choice worst for the Runner (ruling 6); the fold
      // starts at the first choice, and an empty list is no choice
      const chosen = (k: number) => {
        const v = this.rezzed({ ...ws, chose: [...ws.chose, `${ice.id}:${k}`].sort() }, ice, next, at);
        return this.st ? this.r.step!({ kind: 'corp', what: 'subtypes', ice: ice.id, choice: k }, v) : v;
      };
      let worst = chosen(0);
      for (let k = 1; k < ice.choices.length; k++) worst = this.r.corp(worst, chosen(k));
      return worst;
    }
    let w = ws;
    if (ice.rezFacts?.purgeVirus) {
      // Purging removes every virus counter (10.3.5); Physarum Entangler is trashed by it (its text)
      const purged = this.board.rig.flatMap((r, i) => (r.purgeTrash ? [i] : []));
      w = { ...w, virus: w.virus.map(() => 0), gone: this.taken(w.gone, purged.filter(i => !w.gone.includes(i))) };
    }
    if (ice.rezFacts?.tags) w = { ...w, tags: w.tags + ice.rezFacts.tags };
    // Anemone: the Corp may trash a card from HQ to do the damage; more than the grip is a flatline (10.4.4). Taken where
    // HQ's size is not read after it (ruling 6: the damage never helps the Runner); where it is (hqKeyed), the
    // card it costs may matter more, so the Corp's choice of taking it or not
    const rezDamage = ice.rezFacts?.netDamage ?? 0;
    if (rezDamage > 0 && this.hqNow(w) > 0) {
      const take = rezDamage > w.grip ? this.r.flatline : this.rezzedOn(this.hqMoves(this.damaged(w, rezDamage, 'net'), -1), ice, next, at);
      if (!this.hqKeyed) return take;
      const decline = this.rezzedOn(w, ice, next, at);
      return this.st ? this.r.corp(this.r.step!({ kind: 'corp', what: 'rezUse', ice: ice.id, choice: 'take' }, take), this.r.step!({ kind: 'corp', what: 'rezUse', ice: ice.id, choice: 'decline' }, decline)) : this.r.corp(take, decline);
    }
    return this.rezzedOn(w, ice, next, at);
  }

  /** The rezzed ice met after its rez's own effects (rezzed): its gained subroutine, then Bumi's take. */
  private rezzedOn(w: S, ice: SearchIce, next: (w: S) => V, at: Step): V {
    // Thunderbolt Armaments: the ice gains its subroutine after its others for the rest of the run (9.8.3e)
    const met = ice.rezGains ? { ...ice, subs: [...ice.subs, ice.rezGains] } : ice;
    const go = (x: S) => this.encounter(x, met, next, at);
    if (ice.rezFacts?.corpMayTrashInstalled === 'trojan') {
      // Bumi 1.0: the Corp may trash 1 installed trojan, the choice worst for the Runner (ruling 6)
      const none = go(w);
      let worst = this.st ? this.r.step!({ kind: 'corp', what: 'bumi', ice: ice.id, choice: 'none' }, none) : none;
      this.board.rig.forEach((r, i) => {
        if (w.gone.includes(i) || !r.trojan) return;
        const v = go({ ...w, gone: this.taken(w.gone, [i]) });
        worst = this.r.corp(worst, this.st ? this.r.step!({ kind: 'corp', what: 'bumi', ice: ice.id, choice: i }, v) : v);
      });
      return worst;
    }
    return go(w);
  }

  /**
   * An encounter: the Runner's bypasses first (6.5.8b: as the encounter begins; its triggers as the active player's):
   * S-Dobrado's first encounter is bypassed (the run's rule, no choice), else each bypass that fits and is not spent is an
   * option (Physarum's, the rig's cards', the run's first-ice click uses), taking it passes the ice (6.5.8a: no
   * subroutine resolves, no further "when encountered" ability); then what the ice does as the encounter begins (6.9.3a),
   * then the choice of the subroutines to break and how; the rest resolve in order. The encounter is counted as it begins,
   * as the engine counts it (beginEncounter: an ice rezzed on approach and a bypassed encounter count; the encounter under
   * way when a 'thisRun' question is asked is counted already, in the first state's `enc`).
   */
  private encounter(ws00: S, ice0: SearchIce, next: (w: S) => V, at: Step): V {
    // The first encounter with the swap's server this turn: each subroutine resolves as the swap's (rules 9.8.9:
    // still this ice's), the swap spent as the encounter begins
    const swapped = !!ws00.swap && !!this.board.swapFirst?.ice.includes(ice0.id);
    const ws0: S = swapped ? { ...ws00, swap: undefined } : ws00;
    const ice = swapped ? this.swappedIce(ice0) : ice0;
    const subs = ice.subs;
    const types = this.typesOf(ice, ws0);
    const f = this.firstUses(ws0);
    const ws = f && !ice.broken ? { ...ws0, enc: Math.min(ws0.enc + 1, f.cap) } : ws0;
    let best = this.r.fail;
    if (!ice.begun) {
      const note = (v: V, card: number | 'run', mode: number): V => (this.st ? this.r.step!({ kind: 'bypass', ice: ice.id, card, mode }, v) : v);
      // S-Dobrado's first encounter: "bypass it" (not under way: the engine bypasses at once, with no prompt)
      // Alarm Clock's use is a delayed conditional ability: trashing the card during the run leaves it (9.6.13, 9.10.1)
      const uses = f ? f.uses.filter(u => u.at === ws.enc) : [];
      if (!ice.broken && uses.some(u => u.forced)) return note(next(ws), 'run', 0);
      for (const b of ice.bypassers) if (!ws.gone.includes(b.idx) && !types.includes(b.unless)) best = this.atFloor(best) ? best : this.r.runner(best, note(this.ownPay(ws, b.per * subs.length, b.program, next), b.idx, 0));
      for (const u of uses) if (u.clicks <= ws.clicks) best = this.atFloor(best) ? best : this.r.runner(best, note(next({ ...ws, clicks: ws.clicks - u.clicks }), 'run', u.at));
      if (ice.fits) {
        let k = 0;
        for (const c of this.board.bypasses) {
          const base = k;
          k += c.modes.length;
          if (ws.gone.includes(c.idx)) continue;
          // The card's uses: each mode whose condition and cost apply on the carried state and that fits this ice, its own option (the Runner chooses)
          const usable = (x: BypassCard['modes'][number], i: number) => x.met && (!x.counter || (x.counter.kind === 'virus' ? ws.virus : ws.power)[c.idx] >= x.counter.n) && (!x.once || (x.free && !(x.once === 'turn' ? ws.used : ws.usedRun).includes(base + i)));
          c.modes.forEach((x, m) => void (usable(x, m) && (ice.fits ?? 0) & (1 << (base + m)) && (best = this.atFloor(best) ? best : this.r.runner(best, note(next(this.spendUse(ws, c, m, base + m)), c.idx, m)))));
        }
      }
    }
    best = this.atFloor(best) ? best : this.r.runner(best, this.corpEncounter(ws, ice, types, w => this.tolls(w, ice, x => this.breaks(x, ice, types, next, at), at), next, at));
    // Devil Charm is removed as the encounter begins (6.9.3a), before the ice's tolls and the Corp's choice, and only where
    // the trash that follows needs it
    const charm = ice.begun ? undefined : this.board.iceTrashers?.charms.find(c => !ws.gone.includes(c.idx));
    if (charm && !this.atFloor(best) && this.trashMixes(ws, ice, charm.lower).length) {
      const w0: S = { ...ws, gone: this.taken(ws.gone, [charm.idx]) };
      const v = this.corpEncounter(w0, ice, types, w => this.tolls(w, ice, x => this.trashIce(x, ice, next, charm.lower), at), next, at);
      best = this.r.runner(best, this.st ? this.r.step!({ kind: 'charm', ice: ice.id, card: charm.idx }, v) : v);
    }
    return best;
  }

  /**
   * The mixes (trashMix.ts smallestMixes) that let a trasher trash the ice on this state, `off` lowered by Devil Charm
   * (0: not used). The trash is paid by a card whose own lowering is used, when there is one, so the others keep theirs.
   */
  private trashMixes(ws: S, ice: SearchIce, off: number): { card: number; credits: number; lowers: number[]; counters: number }[] {
    const t = this.board.iceTrashers;
    if (!t || !ice.trash) return [];
    const live = t.crews.filter(c => !ws.gone.includes(c.idx));
    if (!live.length) return [];
    // One printed ability on every trasher (tests/iceTrash.test.ts): the first card's numbers are all of theirs
    const { atStrength, lower, credits } = live[0];
    const strength = ice.trash.alone !== undefined && this.lastIce(ws, ice) ? ice.trash.alone : ice.trash.strength;
    const fresh = live.filter(c => !this.lowered(ws, c));
    const used = live.find(c => this.lowered(ws, c)) ?? live[0];
    return smallestMixes(strength - atStrength, lower, fresh.length, lowerable(ws, { idxs: t.counters }), off).map(m => {
      const lowers = fresh.slice(0, m.lowers).map(c => c.idx);
      return { card: lowers[0] ?? used.idx, credits, lowers, counters: m.counters };
    });
  }

  /** The encountered ice trashed by each mix (trashMixes): passed with no subroutine resolved (6.2.7c, 8.5.10), gone for the turn. */
  private trashIce(ws: S, ice: SearchIce, next: (w: S) => V, off: number): V {
    let best = this.r.fail;
    for (const m of this.trashMixes(ws, ice, off)) {
      if (this.atFloor(best)) break;
      const left = m.lowers.filter(i => i !== m.card);
      const w: S = {
        ...ws,
        ...(m.counters ? { virus: spendLower(ws, { idxs: this.board.iceTrashers!.counters, n: m.counters }) } : {}),
        tags: ws.tags + m.lowers.length,
        gone: this.taken(ws.gone, [m.card, ...(ice.hosts ?? []).filter(i => !ws.gone.includes(i))]),
        ...(left.length ? { used: ascending([...ws.used, ...left.map(trasherUse)]) } : {}),
        trashed: [...ws.trashed, ice.id].sort(),
        lost: [...(ws.lost ?? []), `${ice.id}:z`].sort(),
        moved: true,
      };
      const v = this.pay(w, m.credits, next);
      best = this.r.runner(best, this.st ? this.r.step!({ kind: 'trashIce', ice: ice.id, card: m.card, lowers: m.lowers, counters: m.counters }, v) : v);
    }
    return best;
  }

  /** Whether a trasher's own lowering is used this turn, before the walk or on it. */
  private lowered(ws: S, c: { idx: number; spent: boolean }): boolean {
    return c.spent || ws.used.includes(trasherUse(c.idx));
  }

  /** Whether every other ice of the server `ice` protects is trashed on this state. */
  private lastIce(ws: S, ice: SearchIce): boolean {
    const t = this.targets.find(x => x.ice.some(i => i.id === ice.id));
    return !!t && t.ice.every(i => i.id === ice.id || ws.trashed.includes(i.id));
  }

  /**
   * The Corp's choice as the encounter begins (WalkIce.encounterChoice), after the Runner's own bypasses (the
   * active player's abilities first): none (`then`, the encounter goes on); ZATO's, the ice trashed (gone for the turn,
   * as a stopper's) and 1 open subroutine of the Corp's choice resolved, the encounter over (`next`); Anvil's, its other
   * card lost and every open subroutine resolved after the toll (its subroutines are all printed).
   */
  private corpEncounter(ws: S, ice: SearchIce, types: string[], then: (w: S) => V, next: (w: S) => V, at: Step): V {
    const c = ice.encounterChoice;
    if (!c || ice.begun) return then(ws);
    const as = (v: V, choice: string | number): V => (this.st ? this.r.step!({ kind: 'corp', what: 'encounter', ice: ice.id, choice }, v) : v);
    const lose = (k: string) => [...(ws.lost ?? []), `${ice.id}:${k}`].sort();
    const open = ice.subs.map((_, i) => i).filter(i => !ice.broken?.[i]);
    let v = as(then(ws), 'x');
    if (c.resolve) {
      const w: S = { ...ws, trashed: [...ws.trashed, ice.id].sort(), lost: lose('z'), ...(ice.hosts?.length ? { gone: this.taken(ws.gone, ice.hosts.filter(i => !ws.gone.includes(i))) } : {}) };
      for (const i of open) v = this.r.corp(v, as(this.subroutine(w, ice.id, types, ice.subs[i], i, next, at), i));
    }
    if (c.unbreakable) {
      const w: S = { ...ws, lost: lose('a') };
      v = this.r.corp(v, as(this.tolls(w, ice, x => this.resolve(x, ice, types, open, 0, next, at), at), 'a'));
    }
    return v;
  }

  /** The ice with each subroutine the swap's (WalkBoard.swapFirst), one copy per ice. */
  private swappedIce(ice: SearchIce): SearchIce {
    let out = this.swaps.get(ice.id);
    if (!out) {
      const sub = this.board.swapFirst!.sub;
      this.swaps.set(ice.id, (out = { ...ice, subs: ice.subs.map(() => sub), ...(ice.rezGains ? { rezGains: sub } : {}) }));
    }
    return out;
  }

  /** A rig bypass use's spends, moves of the carried state (never a price): its counters, the card gone, its once flag. */
  private spendUse(ws: S, c: BypassCard, m: number, k: number): S {
    const mode = c.modes[m];
    let w: S = ws;
    if (mode.counter) {
      const list = [...(mode.counter.kind === 'virus' ? w.virus : w.power)];
      list[c.idx] -= mode.counter.n;
      w = mode.counter.kind === 'virus' ? { ...w, virus: list } : { ...w, power: list };
    }
    if (mode.spent) w = { ...w, gone: this.taken(w.gone, [c.idx]) };
    if (mode.once === 'turn') w = { ...w, used: ascending([...w.used, k]) };
    if (mode.once === 'run') w = { ...w, usedRun: ascending([...w.usedRun, k]) };
    return w;
  }

  /** The ice's subtypes now: a Corp trash of a hosted card that gives subtypes (Chromatophores) takes them away. */
  private typesOf(ice: SearchIce, ws: S): string[] {
    const off = ice.granters.filter(i => ws.gone.includes(i));
    const k = this.choiceOf(ice, ws);
    return off.length || k !== '' ? this.board.types[`${ice.id}|${off}|${k}`] : ice.types;
  }

  /** The Corp's choice of the ice's subtypes at its rez during the walk (its index in `choices`), or '' (none made). */
  private choiceOf(ice: SearchIce, ws: S): string {
    if (!ice.choices || !ws.chose.length) return '';
    const at = `${ice.id}:`;
    const c = ws.chose.find(x => x.startsWith(at));
    return c ? c.slice(at.length) : '';
  }

  /**
   * What the ice does as the encounter begins (6.9.3a): a toll unless the Runner pays one of the alternatives, its
   * choice (Funhouse: end the run unless it takes 1 tag; Seraph: lose 3 unless it suffers 2 net damage or takes 1 tag;
   * Jaguarundi at threat 4: a tag unless it spends a click).
   */
  private tolls(ws: S, ice: SearchIce, then: (w: S) => V, at: Step): V {
    const e = ice.encounterFacts;
    if (!e || ice.begun) return then(ws);
    return this.meets(ws, e, then, at, ice.id);
  }

  /** A card's toll as the Runner meets it (an encounter's, 6.9.3a; an approach's, 6.9.4g), active from its threat. */
  private meets(ws: S, e: TollFacts, then: (w: S) => V, at: Step, src: string): V {
    if (e.threatAtLeast !== undefined && this.board.threat < e.threatAtLeast) return then(ws);
    // Paywall: the Runner loses credits as the encounter begins (6.9.3a), from its pool (10.6.2: not the fund)
    if (e.loses) return this.r.lose(ws, e.loses, w => this.toll(w, e, then, at, src));
    return this.toll(ws, e, then, at, src);
  }

  /** The toll and the alternatives the Runner may pay instead, its choice. */
  private toll(ws: S, e: TollFacts, then: (w: S) => V, at: Step, src: string): V {
    if (!e.toll) return then(ws);
    const t = e.toll;
    const as = (v: V, answer: 'toll' | 'tags' | 'net' | 'clicks' | 'credits'): V => (this.st ? this.r.step!({ kind: 'toll', ice: src, answer }, v) : v);
    let best = as(t.endRun ? this.ended(ws, at.j, then) : t.loses ? this.r.lose(ws, t.loses, then) : then({ ...ws, tags: ws.tags + (t.tags ?? 0) }), 'toll');
    const u = e.unless ?? {};
    if (u.tags) best = this.atFloor(best) ? best : this.r.runner(best, as(then({ ...ws, tags: ws.tags + u.tags }), 'tags'));
    if (u.netDamage !== undefined && u.netDamage <= ws.grip) best = this.atFloor(best) ? best : this.r.runner(best, as(then(this.damaged(ws, u.netDamage, 'net')), 'net'));
    if (u.clicks !== undefined && u.clicks <= ws.clicks) best = this.atFloor(best) ? best : this.r.runner(best, as(then({ ...ws, clicks: ws.clicks - u.clicks }), 'clicks'));
    // An alternative paid in credits, through the traversal's source order (row 1)
    if (u.credits !== undefined) best = this.atFloor(best) ? best : this.r.runner(best, as(this.pay(ws, u.credits, then), 'credits'));
    return best;
  }

  /** The ways past the ice with a kept card (WalkBoard.kept), its credits paid, the card and what it trashes gone, or with a program of the grip (WalkBoard.fromGrip); every subroutine is then broken, by a plan as any other (usable, payPlan). */
  private fetchPast(ws: S, ice: SearchIce, types: string[], next: (w: S) => V, at: Step, from: V): V {
    let best = from;
    const pass = (plans: WalkPlan[] | undefined) => (w: S): V => {
      const on = (x: S) => this.resolve(x, ice, types, [], 0, next, at);
      if (!plans) return on(w);
      let v = this.r.fail;
      for (const p of plans) if (this.usable(w, p) && !this.atFloor(v)) v = this.r.runner(v, this.payPlan(w, p, on));
      return v;
    };
    for (const c of this.board.kept ?? []) {
      if (ws.gone.includes(c.idx)) continue;
      for (const use of c.ice[ice.id] ?? []) {
        if (use.trash !== undefined && ws.gone.includes(use.trash)) continue;
        if (this.atFloor(best)) return best;
        const gone = this.taken(ws.gone, use.trash === undefined ? [c.idx] : [c.idx, use.trash]);
        const v = this.pay({ ...ws, gone }, use.credits, pass(use.plans));
        best = this.r.runner(best, this.st ? this.r.step!({ kind: 'fetch', ice: ice.id, card: c.idx, program: use.program, ...(use.trash === undefined ? {} : { trash: use.trash }) }, v) : v);
      }
    }
    const g = this.r.grain ? undefined : this.board.fromGrip?.[ice.id];
    if (g && ws.gripAt === undefined && ws.grip >= this.board.grip && !(g.trash !== undefined && ws.gone.includes(g.trash)) && !this.atFloor(best)) {
      const w = { ...ws, gripAt: ice.id, grip: ws.grip - 1, ...(g.trash === undefined ? {} : { gone: this.taken(ws.gone, [g.trash]) }) };
      const v = this.pay(w, g.credits, pass(g.plans));
      best = this.r.runner(best, this.st ? this.r.step!({ kind: 'fetch', ice: ice.id, card: null, program: g.program, ...(g.trash === undefined ? {} : { trash: g.trash }) }, v) : v);
    }
    // Installed at this ice on an earlier run of the walk (5.2.7f: a rerun is a new run) and still on it: its breaks are paid again, the install is not
    if (g?.again && ws.gripAt === ice.id && !this.atFloor(best)) best = this.r.runner(best, pass(g.plans)(ws));
    return best;
  }

  /** The Runner's choice of the subroutines to break and how (a plan, Botulus's counters, the ice's own ability). */
  private breaks(ws: S, ice: SearchIce, types: string[], next: (w: S) => V, at: Step): V {
    const subs = ice.subs;
    // Trashing the ice is a way past it while its subroutines are open to break (6.9.3b)
    let best = ice.resolving || !this.board.iceTrashers ? this.r.fail : this.trashIce(ws, ice, next, 0);
    if (!ice.resolving) best = this.fetchPast(ws, ice, types, next, at, best);
    // An inert subroutine resolves to nothing (breaking it never helps): left out of the choice and of the resolution
    // (row 2, the reading's cut)
    // A Corp draw that moves HQ before a read resolves (it is open), and is the Runner's to break unless the walk
    // takes draws unbroken (`draws` 'grow': `kept`)
    const draw = (i: number) => this.hqKeyed && this.draws !== 'none' && subs[i].does.some(e => corpDraws(e));
    const open = subs.map((_, i) => i).filter(i => !ice.broken?.[i] && !(this.r.leavesOut && inert(subs[i]) && !draw(i)));
    const kept = this.draws === 'grow' ? open.reduce((m, i, k) => (draw(i) ? m | (1 << k) : m), 0) : 0;
    // Resolving: the break window is over (6.9.3c), every open subroutine resolves. Otherwise the sets the row 3/3b cut
    // below can keep (breakSets), the cut still applied to each
    const firstCut = !(this.board.firstEnd && !ws.endUsed);
    const ends = firstCut ? open.reduce((m, i, k) => (alwaysEnds(subs[i], this.r.orEndTakesEnd) ? m | (1 << k) : m), 0) : 0;
    const sets = ice.resolving ? [0] : breakSets(open.length, ends, !firstCut ? 'none' : this.r.cutsEnding && !this.retries ? 'all' : 'after');
    for (const set of sets) {
      if (set & kept) continue;
      const unbroken = open.filter((_, k) => !(set & (1 << k)));
      // A subroutine left unbroken that always ends the run ends it there: without retries the way fails; with them it is
      // a way to end the run (row 3, the reading's cut), and breaking a subroutine after it buys nothing (row 3b). Not on
      // Shred's first end (WalkBoard.firstEnd, unused): that end may be prevented
      const first = this.board.firstEnd && !ws.endUsed ? undefined : unbroken.find(i => alwaysEnds(subs[i], this.r.orEndTakesEnd));
      if (first !== undefined && ((this.r.cutsEnding && !this.retries) || open.some((i, k) => i > first && set & (1 << k)))) continue;
      const b = open.length - unbroken.length;
      const resolve = (w: S) => this.resolve(w, ice, types, unbroken, 0, next, at);
      const as = (v: V, botulus: number, clicks: number, self: number, plan?: { key: string; i: number }, lowers = 0, byCards = 0): V =>
        this.st ? this.r.step!({ kind: 'break', ice: ice.id, broken: open.filter((_, k) => set & (1 << k)), botulus, clicks, self, ...(plan ? { plan } : {}), ...(lowers ? { lowers } : {}), ...(byCards ? { byCards } : {}) }, v) : v;
      if (b === 0) {
        best = this.atFloor(best) ? best : this.r.runner(best, as(resolve(ws), 0, 0, 0));
        continue;
      }
      const hosted = ice.anyBreaker ? ice.botulus.filter(i => !ws.gone.includes(i)) : [];
      const counters = hosted.reduce((n, i) => n + ws.virus[i], 0);
      const held = this.cardBreaksHeld(ws, ice);
      for (let x = 0; x <= Math.min(b, counters); x++) {
        const w1 = x ? this.spendBotulus(ws, hosted, x) : ws;
        for (let y = 0; y <= b - x; y++) {
          if (y > 0 && !ice.bioroid && ice.selfCredits === undefined) break;
          const clicks = ice.bioroid && y > 0 ? ice.breakClicks[y] : 0;
          if (clicks > w1.clicks) break;
          const w2 = clicks ? { ...w1, clicks: w1.clicks - clicks } : w1;
          const self = (w: S, then: (w: S) => V) => (ice.selfCredits !== undefined && y > 0 ? this.pay(w, y * ice.selfCredits, then) : then(w));
          const byClicks = ice.bioroid && y > 0 ? y : 0;
          const bySelf = ice.selfCredits !== undefined && y > 0 ? y : 0;
          // The break cards' breaks (`v`), split by breakCardSplit: a first break this encounter by any source is the
          // encounter's own (ice.broken) or this choice's other parts
          const cardMost = Math.min(b - x - y, held.free + held.after);
          for (let v = 0; v <= cardMost; v++) {
            const z = b - x - y - v;
            const split = v ? breakCardSplit(v, x + y + z > 0 || !!ice.broken?.some(Boolean), held.free, held.after) : undefined;
            if (v && !split) continue;
            // A non-breaker part (Botulus, the ice's ability, a break card) is bound by the ice's limit (WalkIce.room)
            if (x + y + v > 0 && ice.room !== undefined && b > ice.room) continue;
            const w3 = split ? this.spendCards(w2, ice, split) : w2;
            if (z === 0) {
              best = this.atFloor(best) ? best : this.r.runner(best, as(self(w3, resolve), x, byClicks, bySelf, undefined, 0, v));
              continue;
            }
            const list = this.planList(ice, z, w3);
            // One plan breaks every subroutine of the encounter: its breaker's full-break gain (Curupira)
            const whole = z === b && b === subs.length && !ice.broken?.some(Boolean);
            for (let i = 0; i < list.length; i++) {
              const p = list[i];
              const then = whole ? (w: S) => resolve(this.fullBreak(w, p.breaker, types)) : resolve;
              if (this.usable(w3, p)) best = this.atFloor(best) ? best : this.r.runner(best, as(self(w3, w => this.payPlan(w, p, then)), x, byClicks, bySelf, this.st ? { key: this.planKey(ice, z, w3), i } : undefined, p.lower?.n, v));
            }
          }
        }
      }
    }
    return best;
  }

  /** A power counter on `breaker` where it gains one by fully breaking an ice of these subtypes (WalkBoard.fullBreakGains). */
  private fullBreak(ws: S, breaker: number, types: string[]): S {
    const g = this.board.fullBreakGains?.find(x => x.idx === breaker);
    if (!g || ws.gone.includes(breaker) || (g.subtype && !types.includes(g.subtype))) return ws;
    const power = [...ws.power];
    power[breaker]++;
    // A counter a later run may spend (its bypass): progress the run leaves the Runner (`moved`, ended's retry cut)
    return { ...ws, power, moved: true };
  }

  /** The breaks the break cards still hold at this ice (WalkBoard.breakCards; a card gone or stopped holds none), by needing a first break or not. */
  private cardBreaksHeld(ws: S, ice: SearchIce): { free: number; after: number } {
    if (!this.board.breakCards) return { free: 0, after: 0 };
    const held = { free: 0, after: 0 };
    for (const c of this.board.breakCards) {
      if (!this.breaksHere(ws, ice, c)) continue;
      held[c.afterFirst ? 'after' : 'free'] += c.pay === 'trash' ? c.per : c.per * ws.power[c.idx];
    }
    return held;
  }

  private breaksHere(ws: S, ice: SearchIce, c: NonNullable<WalkBoard['breakCards']>[number]): boolean {
    return !ws.gone.includes(c.idx) && !ice.stopped?.includes(c.idx) && (c.ice === undefined || c.ice === ice.id);
  }

  /** A split's breaks spent in rig order: a counter each `per` (an emptied counter card trashed, the Vial's text), a trash card whole. */
  private spendCards(ws: S, ice: SearchIce, split: { free: number; after: number }): S {
    const power = [...ws.power];
    let gone = ws.gone;
    const left = { ...split };
    for (const c of this.board.breakCards ?? []) {
      const part = c.afterFirst ? 'after' : 'free';
      if (left[part] <= 0 || !this.breaksHere({ ...ws, gone }, ice, c)) continue;
      if (c.pay === 'trash') {
        left[part] -= c.per;
        gone = this.taken(gone, [c.idx]);
        continue;
      }
      const k = Math.min(power[c.idx], Math.ceil(left[part] / c.per));
      power[c.idx] -= k;
      left[part] -= k * c.per;
      if (power[c.idx] === 0 && k > 0) gone = this.taken(gone, [c.idx]);
    }
    return { ...ws, power, gone };
  }

  private spendBotulus(ws: S, hosted: number[], x: number): S {
    const virus = [...ws.virus];
    let left = x;
    for (const i of hosted) {
      const n = Math.min(left, virus[i]);
      virus[i] -= n;
      left -= n;
    }
    return { ...ws, virus };
  }

  /** WalkBoard.plans at planKey, each list looked up once per walk (the board's plans are fixed for the walk). */
  private planList(ice: SearchIce, z: number, ws: S): WalkPlan[] {
    const variant = ice.granters.length || ice.choices ? this.planVariant(ice, ws) : '|';
    let byIce = this.plansBy.get(ice.id);
    if (!byIce) this.plansBy.set(ice.id, (byIce = new Map()));
    let byZ = byIce.get(variant);
    if (!byZ) byIce.set(variant, (byZ = []));
    return (byZ[z] ??= this.board.plans[`${ice.id}|${z}|${variant}`] ?? []);
  }

  /** The plans' key in WalkBoard.plans for `z` subroutines of the ice on the carried state (the line's plan identity). */
  private planKey(ice: SearchIce, z: number, ws: S): string {
    return `${ice.id}|${z}|${this.planVariant(ice, ws)}`;
  }

  /** planKey's part read from the carried state: the ice's granters gone and the Corp's choice of subtypes. */
  private planVariant(ice: SearchIce, ws: S): string {
    return `${ice.granters.length ? ice.granters.filter(i => ws.gone.includes(i)) : ''}|${this.choiceOf(ice, ws)}`;
  }

  private usable(ws: S, p: WalkPlan): boolean {
    // A plan's stealth part may come from the program-only payers too (all Stealth cards, tests/r284ProgramCredits)
    if (ws.gone.includes(p.breaker) || (p.spike && ws.spike) || p.stealth > ws.stealth + ws.programs || p.grip > ws.grip) return false;
    if (p.lower && lowerable(ws, p.lower) < p.lower.n) return false;
    return !p.counter || (p.counter.kind === 'virus' ? ws.virus : ws.power)[p.counter.idx] >= p.counter.n;
  }

  /**
   * A break plan's costs, a program's (the engine pays breaks and boosts with purpose 'program', a stealth-only boost with
   * 'stealth' for the program): the program-only payers (`programs`; rules 1.10.4b) pay first, as the engine's
   * autoSpendCredits spends the sources that do not pay during runs before the fund; the stealth part from them, then from
   * the other stealth cards (creditSources: the restricted stealth cards first); the rest through `pay`'s order.
   */
  private payPlan(ws: S, p: WalkPlan, then: (w: S) => V): V {
    const stealthPart = Math.min(p.stealth, ws.programs);
    const w: S = { ...ws, programs: ws.programs - stealthPart, stealth: ws.stealth - (p.stealth - stealthPart), spike: ws.spike || p.spike, grip: ws.grip - p.grip };
    if (p.counter) {
      const list = [...(p.counter.kind === 'virus' ? w.virus : w.power)];
      list[p.counter.idx] -= p.counter.n;
      if (p.counter.kind === 'virus') w.virus = list;
      else w.power = list;
    }
    if (p.lower) w.virus = spendLower(w, p.lower);
    if (p.mayfly && !w.mayfly.includes(p.breaker)) w.mayfly = [...w.mayfly, p.breaker].sort((a, b) => a - b);
    // A plan's grip discards are a cost, not damage
    return this.ownPay(p.grip && this.r.mark ? this.r.mark(w, { kind: 'discard', n: p.grip }) : w, p.credits - p.stealth, true, then);
  }

  /**
   * `n` credits of a cost of a card's own ability (the engine's abilityPurpose; rules 1.10.4b, d): a `program`'s, the
   * program-only payers (`programs`: Taka, Mantle) pay first, as autoSpendCredits spends the sources that do not pay during
   * runs before the fund; the rest, and any other card's cost, through `pay`.
   */
  private ownPay(ws: S, n: number, program: boolean, then: (w: S) => V): V {
    const own = program ? Math.min(n, ws.programs) : 0;
    return this.pay(own ? { ...ws, programs: ws.programs - own } : ws, n - own, then);
  }

  /** `n` damage of `type` taken from a grip that holds it (10.4.2), marked for the end board. */
  private damaged(ws: S, n: number, type: 'net' | 'meat' | 'core'): S {
    const w = { ...ws, grip: ws.grip - n };
    return n > 0 && this.r.mark ? this.r.mark(w, { kind: 'damage', type, n }) : w;
  }

  /**
   * Row 2 off: "trash 1 installed X" (`what`), or "add 1 installed card to the grip" (`bounce`: the card goes to the grip,
   * the grip +1, and is gone from the rig as for every other check), the Corp's choice of the card worst for the Runner
   * (ruling 6); nothing happens with no card it may take.
   */
  private corpTakes(ws: S, card: string, what: TrashWhat, bounce: boolean, next: (w: S) => V): V {
    let worst: V | undefined;
    const keep = bounce ? undefined : this.grainKeep(ws, what);
    for (const i of this.r.trashable!(what)) {
      if (ws.gone.includes(i)) continue;
      if (keep && !keep.has(i)) {
        walkTakes.dropped++;
        continue;
      }
      let w: S = { ...ws, gone: this.taken(ws.gone, [i]) };
      if (bounce) w = this.r.mark!({ ...w, grip: w.grip + 1 }, { kind: 'bounced', idx: i });
      const v0 = next(w);
      const v = this.st ? this.r.step!({ kind: 'corp', what: 'takes', ice: card, choice: i }, v0) : v0;
      worst = worst === undefined ? v : this.r.corp(worst, v);
    }
    return worst === undefined ? next(ws) : worst;
  }

  /**
   * Reading.takePrice; a declared approximation: the cards a trash take of `what` walks on
   * `ws`: every card the walk reads (a breaker, a plan's counter card, a host: rigReadsOf), every card holding counters or
   * on Mayfly's list, and of the rest (free: priced only as gone) the highest static loss price per scope class, ties to
   * the lower index (the fold's first-kept). Undefined: every card (no price, or no free card to drop). What it gives up:
   * the breach board's own rig readers (the tag clock, Corp formulas reading the rig, playedWorth), a free
   * card's worth that moves in the walk, and the take as the AI Corp answers it (a third reading of the Corp's pick).
   */
  private grainKeep(ws: S, what: TrashWhat): Set<number> | undefined {
    const g = this.takeGrain;
    if (!g) return undefined;
    const price = (g.price ??= this.r.takePrice!());
    const open = this.r.trashable!(what).filter(i => !ws.gone.includes(i));
    const top = new Map<string, number>();
    let free = 0;
    for (const i of open) {
      if (g.reads.has(i) || ws.virus[i] !== 0 || ws.power[i] !== 0 || ws.mayfly.includes(i)) continue;
      free++;
      const k = top.get(g.scope[i]);
      if (k === undefined || price[i] > price[k]) top.set(g.scope[i], i);
    }
    if (free <= top.size) return undefined;
    const kept = new Set(top.values());
    return new Set(open.filter(i => kept.has(i) || g.reads.has(i) || ws.virus[i] !== 0 || ws.power[i] !== 0 || ws.mayfly.includes(i)));
  }

  /**
   * Pays `n` credits during the run in the engine's order (spendCredits), which gives the Runner no choice of source: the
   * fund (bad publicity, then the run's bonus credits; 10.6.2: not part of the pool), then the credits on cards that pay
   * during runs (`hosted`, then the stealth cards': Methuselah, Touchstone), then the pool (row 1: the order is the
   * traversal's, the pool part the reading's). Rule 1.10.3c lets the Runner divide a payment among the allowed sources;
   * the engine does not yet, and the walk follows the engine: when it gives the choice, a kept stealth
   * credit can beat a pool credit (a later stealth part, a later loss) and pay must try the splits (registry, the hold
   * row's debt). Never the program-only payers' (`programs`): a program's own cost goes through ownPay; a
   * subroutine's, a toll's, a trace's and an ice's own break are no program's (rules 1.10.4b).
   */
  private pay(ws: S, n: number, then: (w: S) => V): V {
    const fund = Math.min(n, ws.fund);
    const hosted = Math.min(n - fund, ws.hosted);
    const stealth = Math.min(n - fund - hosted, ws.stealth);
    const w = fund || hosted || stealth ? { ...ws, fund: ws.fund - fund, hosted: ws.hosted - hosted, stealth: ws.stealth - stealth } : ws;
    return this.r.payPool(w, n - fund - hosted - stealth, then);
  }

  /** The unbroken subroutines `list` (indexes into ice.subs) resolve one at a time in printed order (9.8.7b). */
  private resolve(ws: S, ice: SearchIce, types: string[], list: number[], k: number, next: (w: S) => V, at: Step): V {
    if (k >= list.length) return next(ws);
    // At its threat no nested cost in credits is paid while its subroutines resolve (Attini; 1.17.1a, 9.3.6f, 1.2.2)
    const noSpend = ice.noSpendFrom !== undefined && this.board.threat >= ice.noSpendFrom;
    const go = () => this.subroutine(ws, ice.id, types, ice.subs[list[k]], list[k], w => this.resolve(w, ice, types, list, k + 1, next, at), at, noSpend);
    // A borrowing ice (Mycoweb) branches on every subroutine it may lend, each with the rest of its own to resolve: the
    // steps after the first are keyed (`at`: the approach and run; the subroutines as met, those left, the state)
    if (k === 0 || !ice.subs.some(f => f.does.some(e => e.kind === 'borrow'))) return go();
    const key = `s|${at.key}|${ice.subs.length}|${list}|${k}|${this.wsKey(ws, at.j)}`;
    const hit = this.memo.get(key);
    if (hit !== undefined) return hit;
    const v = go();
    this.remember(key, v);
    return v;
  }

  /** One subroutine resolves (or the Runner pays its nested cost instead, 1.16.11b). */
  private subroutine(ws: S, card: string, types: string[], f: SubFacts, sub: number, then: (w: S) => V, at: Step, noSpend = false): V {
    if (f.when && !(f.when.kind === 'iceIs' ? types.includes(f.when.subtype) : f.when.kind === 'runnerTagsAtLeast' && ws.tags >= f.when.n)) return then(ws);
    // "X or end the run": the Corp chooses (ruling 6); row 9, the reading's: the end taken, or the Corp's choice of the two
    if (f.orEndRun && this.r.orEndTakesEnd) return this.ended(ws, at.j, then);
    let best = this.effects(ws, card, f.does, sub, 0, then, at);
    // A trace (10.8.6): the Runner beats it by raising its link to the trace strength, the Corp spending all it holds
    // first (ruling 6; traceMatch, the price's count too), else the effects resolve. Both answers are line steps, so
    // the trace prompt in play is answered as the line priced it (runner/walkTranslate.ts)
    if (f.trace && !noSpend) {
      const need = traceMatch(f.trace.base, ws.corp, this.board.link ?? 0);
      const traced = (v: V, pay: boolean): V => (this.st ? this.r.step!({ kind: 'trace', ice: card, sub, pay }, v) : v);
      best = this.r.runner(traced(best, false), traced(need === 0 ? then(ws) : this.pay(ws, need, then), true));
    }
    // "unless the Runner pays N" (1.16.11b): paid as it resolves, run-only credits first (10.6.3a: the fund pays any cost
    // during the run)
    const as = (v: V, answer: 'pay' | 'net' | 'jack' | 'trash' | 'click', idx?: number): V => (this.st ? this.r.step!({ kind: 'unless', ice: card, sub, answer, ...(idx !== undefined ? { idx } : {}) }, v) : v);
    if (f.unless?.credits !== undefined && !noSpend) best = this.atFloor(best) ? best : this.r.runner(best, as(this.pay(ws, f.unless.credits, then), 'pay'));
    // "unless the Runner trashes 1 of their installed cards" (Thunderbolt Armaments): the card it can best spare
    if (f.unless?.trashInstalled) {
      this.board.rig.forEach((_, i) => {
        if (!ws.gone.includes(i)) best = this.atFloor(best) ? best : this.r.runner(best, as(then({ ...ws, gone: this.taken(ws.gone, [i]) }), 'trash', i));
      });
    }
    // "unless the Runner spends [click]" (Pulse): while it has the clicks
    if (f.unless?.clicks !== undefined && f.unless.clicks <= ws.clicks) best = this.atFloor(best) ? best : this.r.runner(best, as(then({ ...ws, clicks: ws.clicks - f.unless.clicks }), 'click'));
    if (f.unless?.netDamage !== undefined && f.unless.netDamage <= ws.grip) best = this.atFloor(best) ? best : this.r.runner(best, as(then(this.damaged(ws, f.unless.netDamage, 'net')), 'net'));
    // Row 14b: "unless the Runner jacks out" (never a way in for the least pool: read where the reading jacks out)
    if (f.unless?.jackOut && this.r.jackOut) best = this.atFloor(best) ? best : this.r.runner(best, this.jacked(ws, `${card}#${sub}`));
    if (!f.orEndRun) return best;
    const end = this.ended(ws, at.j, then);
    return this.st ? this.r.corp(this.r.step!({ kind: 'corp', what: 'orEnd', ice: card, choice: 'end' }, end), this.r.step!({ kind: 'corp', what: 'orEnd', ice: card, choice: 'x' }, best)) : this.r.corp(end, best);
  }

  private effects(ws: S, card: string, does: SubEffect[], sub: number, i: number, then: (w: S) => V, at: Step): V {
    if (i >= does.length) return then(ws);
    const e = does[i];
    const next = (w: S) => this.effects(w, card, does, sub, i + 1, then, at);
    const end = () => this.ended(ws, at.j, next);
    switch (e.kind) {
      case 'endRun': {
        const c = e.if;
        if (!c) return end();
        // A condition on the pool (row 12): the reading's
        if (c.kind === 'runnerCreditsAtMost') return this.r.creditsAtMost(ws, c.n, next, end);
        if (c.kind === 'corpCreditsMoreThanRunner') return this.r.corpRicher(ws, next, end);
        if (c.kind === 'runnerTagsAtLeast') return ws.tags >= c.n ? end() : next(ws);
        if (c.kind === 'threatAtLeast') return this.board.threat >= c.n ? end() : next(ws);
        if (c.kind === 'hqMoreThanGrip') return hqEndsRun(this.hqNow(ws), ws.grip) ? end() : next(ws);
        // Diviner's odd cost: a fact of the grip the walk can't read (row 17, the reading's: the Corp's takes the run
        // going on, the safe side, "does not hold"; the Runner's, the chance from its own grip)
        return this.r.chance(this.board.oddCost, end, () => next(ws), ws);
      }
      case 'runnerLosesClicks':
        return next({ ...ws, clicks: Math.max(0, ws.clicks - e.n) });
      case 'runnerLosesCredits':
        return this.r.lose(ws, e.n, next);
      case 'corpGainsCredits':
        return next({ ...ws, corp: ws.corp + (e.n === 'perRunnerTag' ? ws.tags : e.n), moved: true });
      case 'runnerGainsCredits':
        // Congratulations!: the credits come to the Runner's pool as it resolves (the pool needed before them, less them)
        return this.r.gain(ws, e.n, next);
      case 'damage': {
        // 10.4.4: more damage than the cards in the grip is a flatline; each point takes a card (10.4.2)
        const n = e.n === 'runnerTags' ? ws.tags : e.n;
        return n > ws.grip ? this.r.flatline : next(this.damaged(ws, n, e.type));
      }
      case 'tags':
        return next({ ...ws, tags: ws.tags + (e.n === 'runnerTags' ? ws.tags : e.n) });
      case 'cannotStealOrTrash':
        // Nothing is stolen on this run: as far as the target goes, the run has ended (row 19, the reading's: else the run
        // goes on, marked)
        return this.r.noStealEnds ? end() : next(this.r.mark!(ws, { kind: 'noSteal' }));
      case 'trashThisIce':
        // "Trash this ice": gone for the rest of the turn (the run goes on inward; a later run does not meet it)
        return next({ ...ws, trashed: [...ws.trashed, card].sort(), moved: true });
      case 'corpMayTrashHqToEndRun':
        // Row 18: the end taken, as row 9, or the Corp's choice of the two
        if (this.hqNow(ws) === 0) return next(ws);
        {
          // The card trashed from HQ for the end
          const trash = () => this.ended(this.hqMoves(ws, -1), at.j, next);
          if (this.r.orEndTakesEnd) return trash();
          return this.st ? this.r.corp(this.r.step!({ kind: 'corp', what: 'orEnd', ice: card, choice: 'end' }, trash()), this.r.step!({ kind: 'corp', what: 'orEnd', ice: card, choice: 'x' }, next(ws))) : this.r.corp(trash(), next(ws));
        }
      case 'borrow':
        return this.borrow(ws, card, e.subtype, next, at);
      case 'mayJackOut':
        // Karuna: "The Runner may jack out" (rows 2 and 14): its option where the reading jacks out
        return this.r.jackOut ? this.r.runner(next(ws), this.jacked(ws, `${card}#${sub}`)) : next(ws);
      case 'trashInstalled':
      case 'toGrip':
        // Row 2: trashing or bouncing a Runner card, not carried by the Corp's reading (registry debt: errs toward "does
        // not hold"); else the Corp's choice of the card
        return this.r.leavesOut ? next(ws) : this.corpTakes(ws, card, e.kind === 'toGrip' ? 'card' : e.what, e.kind === 'toGrip', next);
      case 'corpSide': {
        // The Corp's draw grows HQ (its "may" taken: a bigger HQ never helps the Runner, ruling 6), no more than R&D
        // holds (1.7.2c); a forced draw counts in full
        const d = this.hqKeyed && this.draws !== 'none' ? corpDraws(e) : undefined;
        if (d) {
          const n = d.may && this.board.rd !== undefined ? Math.min(d.n, this.board.rd - (ws.cd ?? 0)) : d.n;
          const w = { ...this.hqMoves(ws, n), cd: (ws.cd ?? 0) + n };
          return this.r.leavesOut ? next(w) : next(this.r.mark!(w, { kind: 'label', effect: e, ice: card, sub }));
        }
        return this.r.leavesOut ? next(ws) : next(this.r.mark!(ws, { kind: 'label', effect: e, ice: card, sub }));
      }
      case 'iceStrengthThisRun':
      case 'runnerTrashesInstalled':
      case 'revealGrip':
      case 'unknown':
        // Row 2: what the walk cannot carry (the ice's strength for the run, the Corp's own side, the Runner's own trash of
        // a card, Anvil's, or Engram Flush's of a revealed card: the card stays in the walk, a declared approximation; an
        // unparsed effect):
        // nothing for the Corp's reading, a label on the end board else
        return this.r.leavesOut ? next(ws) : next(this.r.mark!(ws, { kind: 'label', effect: e, ice: card, sub }));
    }
  }

  /** Mycoweb: the Corp resolves 1 subroutine of another rezzed ice of the subtype, the one worst for the Runner (ruling 6). */
  private borrow(ws: S, card: string, subtype: string, next: (w: S) => V, at: Step): V {
    // undefined: nothing lent yet
    let worst: V | undefined;
    for (const l of this.lenders) {
      if (l.id === card || ws.trashed.includes(l.id) || !(l.rezzed || ws.up.includes(l.id)) || !lends(l.types, subtype)) continue;
      l.facts.forEach((f, k) => {
        const v0 = this.subroutine(ws, l.id, l.types, f, k, next, at);
        const v = this.st ? this.r.step!({ kind: 'corp', what: 'borrow', ice: card, choice: `${l.id}#${k}` }, v0) : v0;
        worst = worst === undefined ? v : this.r.corp(worst, v);
      });
    }
    return worst === undefined ? next(ws) : worst;
  }
}

/** Where an encounter is: its approach's memo key and its run. */
interface Step {
  key: string;
  j: number;
}

/** The walk's lender rule: an ice of these subtypes lends to a borrow of `subtype` (runStands' one-reading argument reads it). */
export const lends = (types: string[], subtype: string): boolean => types.includes(subtype);

/** A borrow's lender: rezzed now, or walked (rezzed when the walk rezzes it), its subroutines but the borrowing ones. */
export interface Lender {
  id: string;
  rezzed: boolean;
  types: string[];
  facts: SubFacts[];
}
