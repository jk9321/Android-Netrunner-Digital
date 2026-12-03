/**
 * R-C1 W1 commit 2 (brief rc1-w1-runner-question.md rev 1): the Runner-view gathering for the Runner's question to the
 * walk (runner/runLine.ts). Read in play since W2 through the readers only, runner/read.ts and runner/inRun.ts
 * (tests/codeHealth.test.ts).
 *
 * What the Runner knows and nothing more: the rezzed ice (every rezzed card is open, rules 1.12.1) is gathered as the
 * Corp's gathering gathers it (corp/hold.ts walkIce, walkBoard: the same facts of an open card, read on this board);
 * R-C1 CP2 V8: an unrezzed ice the Runner knows (the engine's mark, `runnerKnows`, 1.12.5: on the board the Runner is
 * asked on, the deciding Runner's view and the reply's alike) is gathered the same way, as its card, and marked for the
 * Corp's rez choice at its approach (SearchIce.corpMay); an ice the Runner does not know (hiddenFromRunner, the one
 * predicate, R-C1 M1) is passed, a placeholder whose card is never read: not its code, not its fit, not its subtypes,
 * also on a dealt view where a guessed card sits in its slot (D4: priced outside the walk, walkWorth.ts outsidePrice). The server's approach tolls are its
 * rezzed root cards' (serverTolls). The Runner's own grip gives Diviner's chance (row 17).
 *
 * Memos (S9): the gathering reads the Corp's walkBoard, whose plans cache (`walkPlans:<start kind>` on valueModel's memo)
 * is a function of the board, the start's kind, the ice and the subroutine count, so a Runner's read and a Corp's read of
 * the same board are equal by construction (R-C1 W2 commit 0(a): read through the port walk/gathering.ts, which corp/hold.ts
 * fills, so runner/ imports nothing of corp/); nothing else here is cached on the board (tests/runnerWalkHidden.test.ts
 * checks the Corp's answers on a board the Runner's question was asked on).
 */
import { CardInstance, GameState, RunFlag, activePrompt, cardDef, runFlagOf } from '../../core';
import { hiddenFromRunner } from '../../core/engine/helpers';
import { gathering } from '../walk/gathering';
import { CARDS } from '../cards';
import type { RunOptions } from '../runs';
import { runFire, runFirstIceUses } from '../runs';
import { searchIce } from '../walk/traversal';
import { serverStoppers } from '../walk/stoppers';
import { corpCardValue } from '../evaluate';
import { cardRate } from '../valueModel';
import { corpCanRez } from './walkWorth';
import type { SearchIce, SearchTarget, TrashWhat, WalkBoard, WalkIce, WalkRedirect, WalkState } from '../walk/traversal';

/** Where the question starts: the run's start (planning, 6.9.1), or the live run's position (S6): at an ice, in a Movement
 * Phase, or at the server with its approach under way (6.9.4e-g, past the jack-out window: no jack-out, F2); or a run
 * begun, at its run-begin prompt (R-174, R-D 3a c3: `begin`, the live run walked from its start, its click paid). */
export type Entry = { kind: 'start' } | { kind: 'begin' } | { kind: 'ice'; pos: number } | { kind: 'movement'; pos: number; after: string } | { kind: 'server'; pos: -1 } | { kind: 'redirect'; pos: -1 };

/** Why the question is not asked of a board (the count names each). */
export type Refusal = 'midResolution' | 'prompt' | 'otherServer' | 'past' | 'over';

/** One Runner question, gathered: everything the reading and the worth read besides the end boards. */
export interface RunnerQuestion {
  server: string;
  entry: Entry;
  target: SearchTarget;
  board: WalkBoard;
  first: WalkState;
  /** The pool at the question's start, the real one under the lock too: readable, not spendable (1.2.2; W1 review R1). */
  pool: number;
  /** Aircheck's lock (`poolLocked`): the run cannot spend or lose from the pool (runLine.ts payPool and lose refuse). */
  locked: boolean;
  /** The clicks the run has from here: the caller's (R-14k; planning: after the run's own click). */
  clicks: number;
  /** The rig, by the walk's rig index (programs, hardware, resources). */
  rig: CardInstance[];
  /** The unknown unrezzed ice the run still meets, outermost first, for the outside price (D4); never read by the walk (V8: a known one is walked). */
  unrezzed: CardInstance[];
  /** "Trash 1 installed X" targets by rig index (row 2), the Runner's own rig. */
  trashable: (what: TrashWhat) => number[];
}

/** A placeholder for an unrezzed ice: passed, its card never read (only its instance id, which the Runner sees). */
const passed = (id: string): SearchIce => ({ id, rezzed: false, rezCost: 0, inS: false, subs: [], types: [], botulus: [], bypassers: [], bioroid: false, breakClicks: [], anyBreaker: false, granters: [], liability: false, rezPays: [] });

/** The decoders, fracters and killers (SubFacts' nonBreakerProgram: "a program that is not a decoder, fracter, or killer"). */
const BREAKER_TYPES = /\b(decoder|fracter|killer)\b/i;

function trashableOf(rig: CardInstance[]): (what: TrashWhat) => number[] {
  const types = rig.map(c => cardDef(c).type_code as string);
  const breaker = rig.map(c => BREAKER_TYPES.test(cardDef(c).keywords ?? ''));
  const cache = new Map<TrashWhat, number[]>();
  return what => {
    let list = cache.get(what);
    if (!list) {
      list = rig.flatMap((_, i) => {
        const t = types[i];
        const ok = what === 'card' || (what === 'resourceOrHardware' ? t === 'resource' || t === 'hardware' : what === 'nonBreakerProgram' ? t === 'program' && !breaker[i] : t === what);
        return ok ? [i] : [];
      });
      cache.set(what, list);
    }
    return list;
  };
}

/**
 * The share of the Runner's grip with an odd printed cost (Diviner, row 17): the card its damage trashes is one at random.
 * An empty grip gains cards on the way only by a bounce (counted apart, runLine.ts trashedOdd) or a draw from the stack
 * (a click to draw before the run, a draw on the way), so its share is the stack's: the Runner knows its stack's cards,
 * not their order (bar 4(b), deal 1081: an empty grip, a draw, then Diviner threw).
 */
function oddCost(state: GameState): number | undefined {
  const cards = state.runner.grip.length ? state.runner.grip : state.runner.stack;
  if (!cards.length) return undefined;
  return cards.filter(c => (cardDef(c).cost ?? 0) % 2 === 1).length / cards.length;
}

/**
 * A planned run's first-ice uses (the run event's, RunOptions bypassFirst), as the walk reads them on a run under way
 * (runFirstIceUses), from the entry that declares them: the board with a run of that event, read by the same function.
 * Alarm Clock's run is never planned (R-D 3a c4: its ask is priced on the run as it begins, live).
 */
function plannedFirstIce(state: GameState, server: string, options: RunOptions): WalkBoard['firstIce'] {
  if (!options.bypassFirst) return undefined;
  const event = Object.entries(CARDS).find(([, e]) => e.runFacts?.firstIce?.option === 'bypassFirst')?.[0];
  const run = { server, eventCode: event ?? null, runEffects: [] } as unknown as NonNullable<GameState['activeRun']>;
  let uses = runFirstIceUses({ ...state, activeRun: run });
  // S-Dobrado's bypass falls on the first ice encountered, and only rezzed ice is encountered (6.9.2b-c, 6.5.8a). The
  // walk passes an unknown unrezzed ice unread, so with the outermost ice unknown and the rest walked (rezzed, or known:
  // V8) (the case outsidePrice prices free) the Corp's rez decides where the bypass goes. Under D4's policy (corpCanRez,
  // outsidePrice's own) the Corp rezzes it: it is met first and bypassed, so the walk's first encounter inside is the
  // run's second (its uses move down one). When the Corp cannot rez, the outer ice is passed and the bypass falls on the
  // first ice encountered, as the uses stand. (R-C1 W2 bar 4(c), the Runner rework ruling 2026-11-30 06:27Z.) A known
  // outermost ice is walked (V8): its rez is the Corp's choice in the walk, which counts the encounter itself.
  const sv = state.corp.servers[server];
  const outer = sv?.ice[sv.ice.length - 1];
  if (options.bypassFirst && outer && hiddenFromRunner(outer) && sv.ice.length > 1 && sv.ice.slice(0, -1).every(c => !hiddenFromRunner(c)) && corpCanRez(state, options))
    uses = uses.filter(u => u.at > 1).map(u => ({ ...u, at: u.at - 1 }));
  return uses.length ? { uses, cap: Math.max(...uses.map(u => u.at)) + 1 } : undefined;
}

/**
 * Where the live run stands on `server` (as corp/hold.ts runStands reads the engine's run, its three position reads), or
 * why the question is not asked: a mid-resolution position (a Runner prompt inside a subroutine's resolution, or the
 * subroutines resolving: S6, cut-table row 22's position), another open prompt, another server, a run past its ice.
 */
function standing(state: GameState, server: string): Entry | Refusal {
  if (state.winner) return 'over';
  const run = state.activeRun;
  if (!run) return { kind: 'start' };
  if (run.server !== server) return 'otherServer';
  if (beginCard(state)) return { kind: 'begin' };
  const open = activePrompt(state);
  // R-211 (R-D 2c-2 commit 2): a redirect's prompt open as the Runner would approach (Baker's, 6.9.4d-g): the walk asks
  // from the redirect's node (Traversal.fromRedirect), so the line's redirect step answers it (walkTranslate)
  if (redirectPrompt(state)) return { kind: 'redirect', pos: -1 };
  if (open && open.side === 'corp') return 'prompt';
  if (open && gathering.subroutineChoice(state)) return 'midResolution';
  const tolls = gathering.serverTolls(state, server, true).length > 0;
  const atServer = run.phase === 'approach_server' && !run.breached && !run.isSuccessful && tolls;
  if (open && !atServer) return 'prompt';
  if (run.breached || run.isSuccessful || run.phase === 'access' || (run.phase === 'approach_server' && !atServer)) return 'past';
  const sv = state.corp.servers[server];
  if (!sv || run.phase === 'complete') return 'past';
  // The approach to the server under way (the engine's approach_server phase: 6.9.4e's rez window or 6.9.4g's tolls), past
  // the Movement Phase's jack-out window (6.9.4c, 6.1.5b): the walk starts there (Traversal.fromServer), with no jack-out
  // (R-C1 CP1 fix round F2; brief Rev 1 M3)
  if (atServer) return { kind: 'server', pos: -1 };
  if (run.phase === 'movement' || run.positionEmpty) {
    // From the Movement Phase or an empty position (6.2.4, 6.2.6b): the next ice inward; the jack-out window is open in
    // the Movement Phase (6.9.4c)
    const from = run.icePosition === null ? -1 : Math.min(run.icePosition, sv.ice.length) - 1;
    const after = sv.ice[from + 1]?.instanceId ?? server;
    return run.phase === 'movement' ? { kind: 'movement', pos: from, after } : { kind: 'ice', pos: from };
  }
  if (run.phase === 'encounter_ice' && run.encounter) {
    if (run.encounter.resolvingIndex !== null) return 'midResolution';
    const from = run.icePosition ?? -1;
    return { kind: 'ice', pos: from };
  }
  const from = run.icePosition ?? sv.ice.length - 1;
  return { kind: 'ice', pos: from };
}

/**
 * R-174 (R-D 3a c3, brief rev 1 S1): the card whose run-begin prompt is open as the run begins (6.9.1c: Knickknack
 * O'Brian's "the first time each turn a run begins" trash), or undefined. Every run reaches it, whatever began the run
 * (a run event, a card's ability, the basic action), so the walk is asked here from the run's start, live.
 */
export function beginCard(state: GameState): string | undefined {
  const open = activePrompt(state);
  if (state.activeRun?.phase !== 'initiation' || open?.side !== 'runner' || !('source' in open)) return undefined;
  return CARDS[open.source.cardCode]?.holdFacts?.firstRunTrashForCost ? open.source.instanceId : undefined;
}

/** RunOptions that are not a run card's facts (the planner's switches): any other set makes the run not plain. */
const NOT_RUN_FACTS = new Set<keyof RunOptions>(['noStoppers', 'wary', 'memory']);

/**
 * R-D 2e (C1, red team C1-a): a run with nothing of its own that a new run would not have: no run card's facts in the
 * options (a bonus, riders, a breach elsewhere or none, a rez tax, a derez, a first-ice bypass, Shred's first end), no
 * pool lock, no first-ice uses on the board (S-Dobrado, Alarm Clock) and no first end.
 */
function plainRun(options: RunOptions, locked: boolean, board: WalkBoard): boolean {
  if (locked || board.firstIce || board.firstEnd) return false;
  return (Object.keys(options) as (keyof RunOptions)[]).every(k => NOT_RUN_FACTS.has(k) || options[k] === undefined || options[k] === false || options[k] === 0);
}

/** R-211 (R-D 2c-2 commit 2): the open prompt is a redirect's (its source's RunFacts.redirect) on its server, before the approach. */
export function redirectPrompt(state: GameState): boolean {
  const run = state.activeRun;
  const open = activePrompt(state);
  const r = open?.side === 'runner' && 'source' in open ? CARDS[open.source.cardCode]?.runFacts?.redirect : undefined;
  return !!r && !!run && run.server === r.at && run.phase === 'approach_server' && !run.serverApproached;
}

/**
 * R-211 (R-D 2c-2): the run's redirect at `server`'s approach (RunOptions.redirect, the card's RunFacts.redirect), as the
 * walk's node reads it (Traversal.arrive), or undefined. Planning: the card's run on its server (Baker's ability run, a
 * Maintenance Access run; a basic run carries no redirect: Baker's text is its ability's run only). Under way: while the
 * redirect is still ahead, the engine's flag not yet spent (approachServer) or its prompt open (commit 2). Each
 * destination with its approach tolls.
 */
function redirectOf(state: GameState, server: string, options: RunOptions, entry: Entry): WalkRedirect | undefined {
  const r = options.redirect;
  if (!r || r.at !== server) return undefined;
  const run = state.activeRun;
  const ahead = entry.kind === 'start' || entry.kind === 'redirect' || (!!run && !run.serverApproached && (runFlagOf(run, RunFlag.redirectToHq) > 0 || runFlagOf(run, RunFlag.bakerRedirect) > 0));
  if (!ahead) return undefined;
  const to = r.to.filter(d => state.corp.servers[d]).map(d => {
    const tolls = gathering.serverTolls(state, d, false);
    return { server: d, ...(tolls.length ? { approach: tolls } : {}) };
  });
  return to.length ? { forced: r.forced, stealth: r.stealth ?? 0, to } : undefined;
}

/** The Runner's question on `server`, gathered from the Runner's view (`state`: its dealt view), or why it is not asked. */
export function gatherRun(state: GameState, server: string, options: RunOptions = {}): RunnerQuestion | Refusal {
  const sv = state.corp.servers[server];
  if (!sv) return 'past';
  const entry = standing(state, server);
  if (typeof entry === 'string') return entry;
  const planning = entry.kind === 'start';
  // Planning: the rest of this turn (its runs so far count, Knickknack's first run); live: the run under way
  const start = planning ? gathering.walkStart(state, true, false) : gathering.walkStart(state, false);
  // The rezzed ice and the known unrezzed ice are open (V8: a known one is gathered as its card, its rez the Corp's
  // choice in the walk); every other ice is passed, its card unread
  const open = sv.ice.filter(c => !hiddenFromRunner(c));
  const met = gathering.walkIce(state, start, open);
  const byId = new Map(met.map(w => [w.id, w] as const));
  const ice = sv.ice.map(c => byId.get(c.instanceId) ?? null);
  const board = gathering.walkBoard(state, start, [{ server, ice: met }]);
  if (planning) {
    const firstIce = plannedFirstIce(state, server, options);
    if (firstIce) board.firstIce = firstIce;
  }
  const odd = oddCost(state);
  if (odd !== undefined) board.oddCost = odd;
  // A run begun (R-174): the run-begin cards have acted but the one whose prompt is open (the engine placed Side
  // Hustle's credit, the board holds it), so the walk's run start acts that one only, as the turn's first run
  if (entry.kind === 'begin') {
    const at = start.index.get(beginCard(state)!);
    board.runBegins = board.runBegins.flatMap(b => (b.idx === at && b.trashForCost ? [{ idx: b.idx, trashForCost: { ...b.trashForCost, used: false } }] : []));
  }
  board.rigOdd = start.rig.map(c => (cardDef(c).cost ?? 0) % 2 === 1);
  // R-180 (R-D 3a c5): Shred's first end on a planned run (its entry's fact; on a run under way the shared gathering's,
  // corp/hold.ts walkBoard); X, the cards in the attacked server's root
  if (planning && options.firstEndUnless === 'hqTrashRoot') board.firstEnd = { x: sv.root.length };
  const approach = gathering.serverTolls(state, server, !planning);
  // The rig's bypass modes that fit each rezzed ice (as the Corp's run target has them, runTarget: the Runner fits what it
  // sees, rezzed ice only; plan.bypass). V8: a known unrezzed ice is met only if the Corp rezzes it, so its fit is read
  // with it rezzed, as runTarget reads a rez set's (bypassBoard)
  const known = sv.ice.filter(c => !c.isRezzed && !hiddenFromRunner(c));
  const fitBoard = known.length ? { ...state, corp: { ...state.corp, servers: { ...state.corp.servers, [server]: { ...sv, ice: sv.ice.map(c => (known.includes(c) ? { ...c, isRezzed: true } : c)) } } } } : state;
  const fits = gathering.fitMasks(fitBoard, server);
  // A known ice's rez cost is the engine's (rezCostOf: the modifiers of the cards in play and the run under way). A run
  // planned under Tread Lightly ("the rez cost of each piece of ice is increased by 3 credits", 6.9.1: its run begins
  // after the plan) has no run yet, so its increase is added here, from the run's facts (RunOptions.rezTax: the amount
  // the card's entry gives, cards/systemGateway.ts 30012) (V8 rev 1, red team S5)
  const tax = planning ? (options.rezTax ?? 0) : 0;
  const asMet = (w: WalkIce, i: number): SearchIce => searchIce({ ...w, ...(fits ? { fits: fits[i] } : {}), ...(w.rezzed ? {} : { corpMay: true, rezCost: w.rezCost + tax }) });
  const redirect = redirectOf(state, server, options, entry);
  const target: SearchTarget = { server, ice: ice.map((w, i) => (w ? asMet(w, i) : passed(sv.ice[i].instanceId))), ...(approach.length ? { approach } : {}), ...(redirect ? { redirect } : {}) };
  // R-D 2e (brief rd-2e-stoppers.md rev 1): the Corp's run stoppers at the server, each card lost at the Runner's worth of
  // it (V11, corpCardValue's `left`; the owner of 2g's installed trash) and an HQ card at the Corp's card in hand now. Not
  // for the Corp's rez model's port (co-read E1, RunOptions.noStoppers: rezLine): its stop decision is corp/rez.ts's
  if (!options.noStoppers) {
    const stoppers = serverStoppers(state, server, !planning, c => CARDS[c.cardCode]?.stopper, c => corpCardValue(c, state, 'runner', true), () => cardRate(state, 'corp', 'now'));
    if (stoppers.length) {
      target.stoppers = stoppers;
      runFire('stopper');
      // C1 (red team C1-a): the rerun after a stopper's end is a plain new run, so only a plain run's question has it
      if (plainRun(options, planning ? !!options.poolLocked : runFlagOf(state.activeRun, RunFlag.poolLocked) > 0, board)) target.rerun = true;
    }
  }
  const run = state.activeRun;
  const locked = planning ? !!options.poolLocked : runFlagOf(run, RunFlag.poolLocked) > 0;
  const clicks = planning ? Math.max(0, state.runner.clicks - 1) : state.runner.clicks;
  const first = gathering.firstState(state, start, clicks, state.corp.credits);
  // The fund (10.6.3a): bad publicity plus a run event's bonus as the run begins; on a run under way, what is left of it
  first.fund = planning ? state.corp.badPublicity + (options.bonusCredits ?? 0) : (run?.bonusCredits ?? 0) + (run?.badPublicityCredits ?? 0);
  const from = entry.kind === 'start' || entry.kind === 'begin' ? sv.ice.length - 1 : entry.pos;
  const unrezzed = sv.ice.filter((c, i) => i <= from && hiddenFromRunner(c));
  return { server, entry, target, board, first, pool: state.runner.credits, locked, clicks, rig: start.rig, unrezzed: unrezzed.reverse(), trashable: trashableOf(start.rig) };
}
