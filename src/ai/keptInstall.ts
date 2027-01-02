import { withHostedInstalled } from '../core/engine/actions/install';
import { type CardInstance, type GameState, cardDef, hasKeyword } from '../core';
import { counters, memoryLimit, TurnFlag, turnFlag } from '../core/engine/cardEffects';
import { findInstalledCorpCard } from '../core/engine/helpers';
import { iceStrength, iceSubtypes, isIcebreaker } from '../core/engine/ice';
import { firstsThisTurn } from '../core/engine/triggers';
import { bestBreakPlan, planCost, type PlanSpends } from './breakPlans';
import { CARDS, CARD_VALUES } from './cards';
import type { KeptInstall } from './cards/types';
import { effectDrawWorth } from './effectDraw';
import { breakerTypesNow, coverageLost, evaluate } from './evaluate';
import { heldWorth } from './handValues';
import { usedUpPrice } from './iceCosts';
import { loweringFlag, loweringSpent } from './iceTrash';
import { K } from './params';
import { searchDeck, searcher } from './effectValues';
import { P, runnerFrame } from './pricing';
import { memo, RATES } from './valueModel';
import { plannedSubroutines } from './subroutineCosts';

/**
 * An installed card kept to fetch a program once the ice is known (RunFacts.keptInstall: Self-modifying Code, Simulchip).
 * This file owns what such a card opens: the program it would fetch for one rezzed ice, and what the fetch and the break
 * after it take. Read by
 *  - the standing ice price (iceValues.ts iceWorthOf), for the ONE ice the kept cards save most on (keptIce), beside one
 *    for each trojan in the grip that a breaker on the table needs on the ice (openedIce), and
 *  - the walk (WalkBoard.kept), as a way past an ice whose credits are paid and whose card is gone after it. A program of
 *    the grip is such a way too where a card in play installs one during a run (gripUse, WalkBoard.fromGrip: Arissana).
 * The run then plays the planned install at that ice (runner/runInstall.ts).
 *
 * Named approximations: the fetched program is read for this ice alone (it may break ice further in too); it breaks every
 * subroutine the ice has; Simulchip's extra cost is the program whose loss costs least, never one on this server's ice,
 * among those that leave the memory for the fetched one and a way through.
 */

/** What a kept card's use at an ice takes: the program fetched, the installed program trashed for it, the credits of the fetch and the break, and its whole price (those, the counters the break spends and the program trashed). */
export interface KeptUse {
  program: CardInstance;
  trash?: CardInstance;
  credits: number;
  price: number;
  /** The credits of the fetch alone. */
  fetch: number;
  /** What the break is made on: the board with the program down, the fetch paid, and the subroutines still to break (the walk makes its own plans on it, corp/hold.ts passOf). */
  board: GameState;
  left: number;
}

const factOf = (card: CardInstance): KeptInstall | undefined => CARDS[card.cardCode]?.runFacts?.keptInstall;
/** The Runner's installed cards kept for a fetch, in rig order (programs, hardware). */
export const keptCards = (state: GameState): CardInstance[] => [...state.runner.rig.programs, ...state.runner.rig.hardware].filter(factOf);

/** Whether installing `card` can change what `ice` takes: a trojan (it goes on the ice), or a breaker of one of its subtypes. */
export function changesIce(state: GameState, ice: CardInstance, card: CardInstance): boolean {
  if (hasKeyword(card, 'trojan')) return true;
  const types = breakerTypesNow(state, card);
  return types === 'any' || !!types?.some(t => iceSubtypes(ice, state).includes(t));
}

/**
 * The programs a kept card can reach, one of each name. The heap is open to both players. The stack's cards are the
 * Runner's to know as a set; in the Corp's decision the grip's are among them, so its read is the same whichever of the
 * two holds a card.
 */
const reach = (state: GameState, from: 'stack' | 'heap'): CardInstance[] =>
  memo(state, `keptReach:${from}`, () => {
    const { heap, stack, grip } = state.runner;
    const pool = from === 'heap' ? heap : runnerFrame() ? stack : [...stack, ...grip];
    const byName = new Map<string, CardInstance>();
    for (const c of pool) if (cardDef(c).type_code === 'program' && !byName.has(c.cardCode)) byName.set(c.cardCode, c);
    return [...byName.values()].sort((a, b) => a.cardCode.localeCompare(b.cardCode));
  });

/**
 * What a program trashed as the additional cost is worth: the cover it takes along, or its flat worth on the table. Not
 * rigCardLost: a card's own formula may ask what a run gets past (Stowaway), and this is read inside that answer.
 */
const trashPrice = (state: GameState, card: CardInstance): number =>
  memo(state, `trashPrice:${card.instanceId}`, () => coverageLost(state, card) + (isIcebreaker(card) ? 0 : RATES.rigCardScale * (CARD_VALUES[card.cardCode]?.rig ?? P(K.defaultRig))));

const memoryOf = (card: CardInstance): number => cardDef(card).memory_cost ?? 0;
/** The memory the programs among `cards` use (rules 3.9.3a). */
export const memorySum = (cards: CardInstance[]): number => cards.reduce((n, c) => n + memoryOf(c), 0);

/** The installed programs that may be trashed for an install at `ice`, the cheapest to lose first: none on this server's ice. */
function losable(state: GameState, ice: CardInstance): CardInstance[] {
  const route = new Set(findInstalledCorpCard(state, ice.instanceId)?.server.ice.map(i => i.instanceId));
  const byPrice = memo(state, 'losable', () => [...state.runner.rig.programs].sort((a, b) => trashPrice(state, a) - trashPrice(state, b)));
  return byPrice.filter(p => !route.has(p.hostedOnId ?? ''));
}

/** The rig once `cards` are trashed, and what leaves it with them (hosted cards: Muse's programs, a breaker's GAMEDRAGON™ Pro; rules 1.13.13). */
function trashedRig(state: GameState, ...cards: (CardInstance | undefined)[]): { programs: CardInstance[]; hardware: CardInstance[]; gone: CardInstance[] } {
  const { programs, hardware } = state.runner.rig;
  const gone = withHostedInstalled(state, cards.flatMap(c => c ?? []));
  return { programs: programs.filter(p => !gone.includes(p)), hardware: hardware.filter(h => !gone.includes(h)), gone };
}

/** Whether a break spends no counter of a card but `found`. */
const ownCounters = (found: CardInstance) => (spends: PlanSpends): boolean => (!spends.counters || spends.counters.cardId === found.instanceId) && !spends.lowers;

/**
 * Getting past `ice` with `found` installed at it for `fetch` credits, or undefined: it doesn't, or can't be paid for.
 * `spent`: the installed card that fetches it, gone with it; `trashes`: what may be trashed for it, cheapest first: the
 * first that leaves the memory and a way through is taken. Nothing dearer than `most`. `own`: by a break that spends no
 * counter but those `found` comes with. `host`: the memory of a card that comes down with it (Muse).
 */
function useOf(state: GameState, ice: CardInstance, found: CardInstance, fetch: number, trashes: (CardInstance | undefined)[], spent?: CardInstance, most = Infinity, own = false, host = 0): KeptUse | undefined {
  const { rig } = state.runner;
  if (fetch > state.runner.credits) return undefined;
  const free = memoryLimit(state) - state.runner.memoryUnitsUsed - host + (spent && rig.programs.includes(spent) ? memoryOf(spent) : 0);
  const load = CARDS[found.cardCode]?.installLoads;
  const hosted = CARDS[found.cardCode]?.holdFacts?.breaksHostSubroutine;
  const down: CardInstance = { ...found, isRezzed: true, faceUp: true, tokens: load ? { [load.counter]: load.n } : {}, hostedOnId: hasKeyword(found, 'trojan') ? ice.instanceId : undefined };
  const left = Math.max(0, plannedSubroutines(state, ice).length - (hosted ? counters(down, hosted.counter) : 0));
  for (const trash of trashes) {
    if (free + (trash ? memoryOf(trash) : 0) < memoryOf(found) || (rig.programs.includes(found) && trash !== found)) continue;
    const paid = fetch + (trash ? trashPrice(state, trash) : 0);
    if (paid >= most) return undefined;
    const after = trashedRig(state, spent, trash);
    const board: GameState = {
      ...state,
      runner: {
        ...state.runner,
        credits: state.runner.credits - fetch,
        rig: { ...rig, programs: [...after.programs, down], hardware: after.hardware },
      },
    };
    const plan = left ? bestBreakPlan(board, ice, left, own ? ownCounters(found) : undefined) : { credits: 0, value: 0 };
    if (!plan || plan.credits > board.runner.credits) continue;
    return { program: found, ...(trash ? { trash } : {}), credits: fetch + plan.credits, price: paid + plan.credits + plan.value, fetch, board, left };
  }
  return undefined;
}

/** The cheapest use of `card` that gets past `ice`, or undefined: none it can pay for. */
export const keptUse = (state: GameState, ice: CardInstance, card: CardInstance): KeptUse | undefined => keptUses(state, ice, card)[0];

/**
 * keptUse, then the cheapest use whose break spends none of the rig's counters where the first one's does: by the time the
 * run is at the ice they may be gone. Once per board, card name and ice.
 */
export function keptUses(state: GameState, ice: CardInstance, card: CardInstance): KeptUse[] {
  const fact = factOf(card);
  if (!fact || fact.from === 'grip' || !ice.isRezzed) return [];
  const from = fact.from;
  return memo(state, `keptUse:${card.cardCode}:${ice.instanceId}:${iceStrength(state, ice)}`, () => {
    // The additional cost: none once a program was trashed this turn
    const pays = !!fact.trashProgram && !turnFlag(state, TurnFlag.programsTrashed);
    const payable = pays ? losable(state, ice).filter(p => p !== card) : [];
    // The program trashed as the cost is in the heap by the time the card looks there
    const names = new Set(reach(state, from).map(c => c.cardCode));
    const pool = [...reach(state, from), ...payable.filter(p => !names.has(p.cardCode) && !!names.add(p.cardCode))];
    const cheapest = (own: boolean): KeptUse | undefined => {
      let best: KeptUse | undefined;
      for (const found of pool) {
        if (!changesIce(state, ice, found)) continue;
        const fetch = fact.credits + Math.max(0, (cardDef(found).cost ?? 0) - fact.less);
        const use = useOf(state, ice, found, fetch, pays ? payable : [undefined], card, best?.price, own);
        if (use && (!best || use.price < best.price)) best = use;
      }
      return best;
    };
    const first = cheapest(false);
    if (!first) return [];
    const { board, left, program } = first;
    const plan = left ? bestBreakPlan(board, ice, left) : null;
    const free = plan && bestBreakPlan(board, ice, left, ownCounters(program));
    const second = plan && (!free || planCost(free) > planCost(plan)) ? cheapest(true) : undefined;
    return second ? [first, second] : [first];
  });
}

/** The trojans in the grip while a breaker that works only on the ice they are hosted on is installed (Umbrella); the Runner's own view. */
export function handTrojans(state: GameState): CardInstance[] {
  if (!runnerFrame()) return [];
  const hosts = state.runner.rig.programs.flatMap(p => CARDS[p.cardCode]?.runFacts?.breaker?.worksOnIceHosting ?? []);
  return hosts.length ? state.runner.grip.filter(c => cardDef(c).type_code === 'program' && hosts.some(w => hasKeyword(c, w))) : [];
}

/** Getting past `ice` with the program `card` of the grip installed at it, its worth in the hand not in the price. */
const handUse = (state: GameState, ice: CardInstance, card: CardInstance): KeptUse | undefined =>
  memo(state, `handUse:${card.cardCode}:${ice.instanceId}:${iceStrength(state, ice)}`, () => useOf(state, ice, card, cardDef(card).cost ?? 0, [undefined, ...losable(state, ice)]));

/** The installed card or identity that installs a program from the grip during a run, once a turn and for no click (Arissana). */
const installsFromGrip = (state: GameState): CardInstance | undefined => {
  const { identity, rig } = state.runner;
  return [identity, ...rig.programs, ...rig.hardware, ...rig.resources].find(c => factOf(c)?.from === 'grip');
};
/** installsFromGrip, its use of the turn not spent; the Runner's own view. */
export function gripInstaller(state: GameState): CardInstance | undefined {
  const card = runnerFrame() ? installsFromGrip(state) : undefined;
  return card && !loweringSpent(state, card) ? card : undefined;
}
/** The board with the turn's use of `card` spent. */
export const gripUseSpent = (state: GameState, card: CardInstance): GameState => ({ ...state, turnFlags: { ...state.turnFlags, [loweringFlag(card)]: 1 } });

/** The clicks left once the run is over: one fewer where it hasn't begun. */
const clicksAfter = (state: GameState): number => Math.max(0, state.runner.clicks - (state.activeRun ? 0 : 1));
/** The board as it is once the run is over, so a worth read on it is the same planned before the run and at the ice (a draw for each click left is counted only outside a run, damageClock.ts lifeGrip). */
const ended = (state: GameState): GameState => ({ ...state, activeRun: null, runner: { ...state.runner, clicks: clicksAfter(state) } });

/** What the turn's first program install draws (RunFacts.firstInstallDraws, LilyPAD), with one card of the grip installed and the run begun; nothing once a program was installed this turn. */
export function installDraws(state: GameState): number {
  const { rig, grip } = state.runner;
  const cards = rig.hardware.reduce((n, h) => n + (firstsThisTurn(state, h.cardCode) ? 0 : CARDS[h.cardCode]?.runFacts?.firstInstallDraws ?? 0), 0);
  return effectDrawWorth(state, cards, grip.length - 1, clicksAfter(state));
}

/** A program of the grip installed at an ice met in a run. */
export interface GripUse extends KeptUse {
  /**
   * What the board after the run is worth more by it (gripLeft), and installDraws. The lower price of the ice, the
   * program's own entry, the cover it adds and what the program trashed for its memory was worth are all in that one
   * evaluate difference; the credits of the install and of this run's breaks are not: the walk pays those.
   */
  worth: number;
  /** Brought by a search card of the grip (handSearch): the part of `worth` that counts only in a line that reaches the server, so what it leaves behind never pays for a line that stops. */
  ifIn?: number;
  /** It opens the ice on a later run too (opensAgain). */
  again?: true;
}
/** Whether a program installed at an ice in a run passes that ice again when the server is run again: a trojan stays on it (any other is trashed as the run ends, gripLeft), and its breaks spend no counter of its own (Botulus's are gone). */
const opensAgain = (program: CardInstance): boolean => hasKeyword(program, 'trojan') && !CARDS[program.cardCode]?.holdFacts?.breaksHostSubroutine;
/**
 * Whether a run's end gives a program brought by a search card of the hand (handSearch) the worth it has after the run: only
 * where the run gets in. Asked of each end by the walk (walkWorth.ts endParts, GripUse.ifIn) and of the line from the board
 * it leaves by an install weighed at the ice (runner/runInstall.ts).
 */
export const searchedPays = (end: { kind: string } | null): boolean => end?.kind === 'breach';
/** The program of the grip a run's step names (GripUse, WalkBoard.fromGrip). */
export const gripCard = (state: GameState, code: string): CardInstance | undefined => state.runner.grip.find(c => c.cardCode === code);
/** The card of the hand that searches as it is installed (Muse), in a deck built around them: the grip's installer may put it down at an ice. */
const handSearch = (state: GameState): CardInstance | undefined => (searchDeck(state) ? state.runner.grip.find(searcher) : undefined);
/** What it can bring: one program of each name from the stack, the heap and the rest of the hand, itself and its like left out. */
const searchable = (state: GameState): CardInstance[] =>
  memo(state, 'handSearchable', () => {
    const byName = new Map<string, CardInstance>();
    for (const c of [...state.runner.stack, ...state.runner.heap]) if (cardDef(c).type_code === 'program' && !hasKeyword(c, 'daemon') && !byName.has(c.cardCode)) byName.set(c.cardCode, c);
    return [...byName.values()].sort((a, b) => a.cardCode.localeCompare(b.cardCode));
  });
/** The search card of the hand and the program `code` it brings in a run, where the hand holds no such program itself. */
export function handSearched(state: GameState, code: string): { by: CardInstance; found: CardInstance } | undefined {
  const by = handSearch(state);
  const found = by && searchable(state).find(c => c.cardCode === code);
  return by && found ? { by, found } : undefined;
}
/** gripLeft for a program `found` brought by the search card `by` of the hand. */
export function searchedLeft(state: GameState, iceId: string, by: CardInstance, found: CardInstance, trash?: CardInstance): GameState {
  const out = (l: CardInstance[]) => l.filter(c => c.instanceId !== found.instanceId);
  const at: GameState = { ...state, runner: { ...state.runner, stack: out(state.runner.stack), heap: [...out(state.runner.heap), by], grip: [...state.runner.grip.filter(c => c.instanceId !== by.instanceId), found] } };
  return gripLeft(at, iceId, found, trash);
}
/** The board as a program of the grip installed at the ice `iceId` leaves it once the run is over: out of the hand, a trojan on its ice with its memory used (any other is trashed as the run ends), `trash` in the heap and its memory free, the turn's use spent. */
export function gripLeft(state: GameState, iceId: string, program: CardInstance, trash?: CardInstance): GameState {
  const { rig, grip, heap } = state.runner;
  const load = CARDS[program.cardCode]?.installLoads;
  const stays = hasKeyword(program, 'trojan') && !!findInstalledCorpCard(state, iceId);
  const down = stays ? [{ ...program, isRezzed: true, faceUp: true, tokens: load ? { [load.counter]: load.n } : {}, hostedOnId: iceId }] : [];
  const after = trashedRig(state, trash && rig.programs.includes(trash) ? trash : undefined);
  const gone = [...(stays ? [] : [program]), ...after.gone];
  const memoryUnitsUsed = state.runner.memoryUnitsUsed + memorySum(down) - memorySum(after.gone);
  const left: GameState = {
    ...state,
    runner: { ...state.runner, memoryUnitsUsed, grip: grip.filter(c => c.instanceId !== program.instanceId), heap: [...heap, ...gone], rig: { ...rig, programs: [...after.programs, ...down], hardware: after.hardware } },
  };
  const card = installsFromGrip(state);
  return card ? gripUseSpent(left, card) : left;
}
/** The program of the grip that gets past the rezzed `ice` for the least, its worth after the run counted, with gripInstaller's use; undefined: none it can pay for. */
export function gripUse(state: GameState, ice: CardInstance): GripUse | undefined {
  if (!ice.isRezzed || !gripInstaller(state)) return undefined;
  return memo(state, `gripUse:${ice.instanceId}:${iceStrength(state, ice)}`, () => {
    let best: GripUse | undefined;
    // What the installed cards pass it for: an install that saves nothing over that is no step
    const alone = bestBreakPlan(state, ice, plannedSubroutines(state, ice).length);
    const gained = (after: GameState) => evaluate(ended(after), 'runner') - evaluate(ended(state), 'runner');
    const weigh = (use: KeptUse | undefined, left: (trash?: CardInstance) => GameState): boolean => {
      if (!use) return false;
      const worth = gained(left(use.trash)) + installDraws(state);
      // The loss of what is trashed is in the worth
      const price = use.price - (use.trash ? trashPrice(state, use.trash) : 0);
      if ((alone && use.credits >= alone.credits && price - worth >= alone.credits + alone.value) || (best && price - worth >= best.price - best.worth)) return false;
      best = { ...use, price, worth, ...(opensAgain(use.program) ? { again: true as const } : {}) };
      return true;
    };
    const names = new Set<string>();
    for (const card of state.runner.grip) {
      if (cardDef(card).type_code !== 'program' || names.has(card.cardCode) || !names.add(card.cardCode) || !changesIce(state, ice, card)) continue;
      weigh(handUse(state, ice, card), trash => gripLeft(state, ice.instanceId, card, trash));
    }
    const by = handSearch(state);
    if (!by) return best;
    let brought: GameState | undefined;
    for (const found of searchable(state)) {
      if (!changesIce(state, ice, found) || names.has(found.cardCode)) continue;
      const left = (trash?: CardInstance) => searchedLeft(state, ice.instanceId, by, found, trash);
      if (weigh(useOf(state, ice, found, (cardDef(by).cost ?? 0) + (cardDef(found).cost ?? 0), [undefined, ...losable(state, ice)], undefined, Infinity, false, memoryOf(by)), left)) brought = left(best!.trash);
    }
    if (best && brought) {
      // A line that stops is charged for the board without the program it brought
      const { rig } = brought.runner;
      best.ifIn = best.worth - Math.min(0, gained({ ...brought, runner: { ...brought.runner, rig: { ...rig, programs: rig.programs.filter(c => c.instanceId !== best!.program.instanceId) } } }));
    }
    return best;
  });
}

/**
 * The rezzed ice the Runner's cards at hand are read as opening, each with the price of doing it, an ice counted as at
 * most `stop`, against its `standing` price with the rig as it is: one for the kept cards (keptIce), then one for each
 * trojan of the grip (handTrojans), the pair that saves most first. A trojan costs its install, the click and its worth
 * in the hand; one a turn is installed in the run, without the click (installsFromGrip). At least a click is left to run.
 */
export function openedIce(state: GameState, stop: number, standing: (ice: CardInstance) => number): ReadonlyMap<string, number> {
  const hand = handTrojans(state);
  if (!hand.length && !keptCards(state).length) return new Map();
  return memo(state, 'openedIce', () => {
    const out = new Map<string, number>();
    const first = keptIce(state, stop, standing);
    if (first) out.set(first.id, first.price);
    const click = P(K.click);
    const pairs = hand.flatMap(card => {
      const held = heldWorth(state, card, 'runner') + click;
      return Object.values(state.corp.servers).flatMap(v => v.ice).flatMap(ice => {
        if (!ice.isRezzed || out.has(ice.instanceId)) return [];
        const now = standing(ice);
        // The dearer question only where the install alone leaves something to save
        const use = now > held + (cardDef(card).cost ?? 0) ? handUse(state, ice, card) : undefined;
        return use && now > held + use.price ? [{ card, id: ice.instanceId, price: held + use.price, saves: now - held - use.price }] : [];
      });
    }).sort((a, b) => b.saves - a.saves);
    const inRun = installsFromGrip(state) ? 1 : 0;
    const used = new Set<CardInstance>();
    for (const { card, id, price } of pairs) {
      if (used.has(card) || out.has(id) || used.size >= state.runner.clicks - 1 + inRun) continue;
      out.set(id, price - (used.size < inRun ? click : 0));
      used.add(card);
    }
    return out;
  });
}

/**
 * The one rezzed ice the kept cards are read as opening, with the price of doing it: the ice they save most on, an ice
 * counted as at most `stop`, against its `standing` price with the rig as it is. One for all of them, because a card opens
 * one ice and is gone; undefined where they save nothing.
 */
function keptIce(state: GameState, stop: number, standing: (ice: CardInstance) => number): { id: string; price: number } | undefined {
  const cards = keptCards(state);
  if (!cards.length) return undefined;
  return memo(state, 'keptIce', () => {
    let best: { id: string; price: number; saves: number } | undefined;
    for (const server of Object.values(state.corp.servers))
      for (const ice of server.ice) {
        if (!ice.isRezzed) continue;
        // The use first: most ice has none, and the ice's own price is the dearer question
        const price = Math.min(...cards.map(c => (keptUse(state, ice, c)?.price ?? Infinity) + usedUpPrice(state, c)));
        if (stop - price <= (best?.saves ?? 0)) continue;
        const now = standing(ice);
        if (now - price > (best?.saves ?? 0)) best = { id: ice.instanceId, price, saves: now - price };
      }
    return best;
  });
}
