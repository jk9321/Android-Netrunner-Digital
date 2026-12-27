import { type CardInstance, type GameState, cardDef, hasKeyword } from '../core';
import { counters, memoryLimit, TurnFlag, turnFlag } from '../core/engine/cardEffects';
import { findInstalledCorpCard } from '../core/engine/helpers';
import { iceStrength, iceSubtypes, isIcebreaker } from '../core/engine/ice';
import { bestBreakPlan } from './breakPlans';
import { CARDS, CARD_VALUES } from './cards';
import type { KeptInstall } from './cards/types';
import { breakerTypesNow, coverageLost } from './evaluate';
import { iceCost, usedUpPrice } from './iceCosts';
import { heldWorth } from './handValues';
import { K } from './params';
import { P, runnerFrame } from './pricing';
import { memo, RATES } from './valueModel';
import { plannedSubroutines } from './subroutineCosts';

/**
 * An installed card kept to fetch a program once the ice is known (RunFacts.keptInstall: Self-modifying Code, Simulchip).
 * This file owns what such a card opens: the program it would fetch for one rezzed ice, and what the fetch and the break
 * after it take. Read by
 *  - the standing ice price (iceValues.ts iceWorthOf), for the ONE ice the kept cards save most on (keptIce), and
 *  - the walk (WalkBoard.kept), as a way past an ice whose credits are paid and whose card is gone after it.
 * The run then plays the planned fetch at that ice (runner/runInstall.ts).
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
const reach = (state: GameState, from: KeptInstall['from']): CardInstance[] =>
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
const trashPrice = (state: GameState, card: CardInstance): number => coverageLost(state, card) + (isIcebreaker(card) ? 0 : RATES.rigCardScale * (CARD_VALUES[card.cardCode]?.rig ?? P(K.defaultRig)));

const memoryOf = (card: CardInstance): number => cardDef(card).memory_cost ?? 0;

/** The cheapest use of `card` that gets past `ice`, or undefined: none it can pay for. Once per board, card name and ice. */
export function keptUse(state: GameState, ice: CardInstance, card: CardInstance): KeptUse | undefined {
  const fact = factOf(card);
  if (!fact || !ice.isRezzed) return undefined;
  return memo(state, `keptUse:${card.cardCode}:${ice.instanceId}:${iceStrength(state, ice)}`, () => {
    const { rig } = state.runner;
    const subs = plannedSubroutines(state, ice).length;
    const free = memoryLimit(state) - state.runner.memoryUnitsUsed + (rig.programs.includes(card) ? memoryOf(card) : 0);
    // The additional cost: none once a program was trashed this turn
    const pays = !!fact.trashProgram && !turnFlag(state, TurnFlag.programsTrashed);
    const route = new Set(findInstalledCorpCard(state, ice.instanceId)?.server.ice.map(i => i.instanceId));
    const payable = pays ? rig.programs.filter(p => p !== card && !route.has(p.hostedOnId ?? '')).sort((a, b) => trashPrice(state, a) - trashPrice(state, b)) : [];
    // The program trashed as the cost is in the heap by the time the card looks there
    const names = new Set(reach(state, fact.from).map(c => c.cardCode));
    const pool = [...reach(state, fact.from), ...payable.filter(p => !names.has(p.cardCode) && !!names.add(p.cardCode))];
    let best: (KeptUse & { price: number }) | undefined;
    for (const found of pool) {
      if (!changesIce(state, ice, found)) continue;
      const fetch = fact.credits + Math.max(0, (cardDef(found).cost ?? 0) - fact.less);
      if (fetch > state.runner.credits) continue;
      const load = CARDS[found.cardCode]?.installLoads;
      const hosted = CARDS[found.cardCode]?.holdFacts?.breaksHostSubroutine;
      const down: CardInstance = { ...found, isRezzed: true, faceUp: true, tokens: load ? { [load.counter]: load.n } : {}, hostedOnId: hasKeyword(found, 'trojan') ? ice.instanceId : undefined };
      const left = Math.max(0, subs - (hosted ? counters(down, hosted.counter) : 0));
      // The first program, cheapest to lose first, that leaves the memory and a way through
      for (const trash of pays ? payable : [undefined]) {
        if (free + (trash ? memoryOf(trash) : 0) < memoryOf(found) || (rig.programs.includes(found) && trash !== found)) continue;
        const paid = fetch + (trash ? trashPrice(state, trash) : 0);
        if (best && paid >= best.price) break;
        const board: GameState = {
          ...state,
          runner: {
            ...state.runner,
            credits: state.runner.credits - fetch,
            rig: { ...rig, programs: [...rig.programs.filter(p => p !== card && p !== trash), down], hardware: rig.hardware.filter(h => h !== card) },
          },
        };
        const plan = left ? bestBreakPlan(board, ice, left) : { credits: 0, value: 0 };
        if (!plan || plan.credits > board.runner.credits) continue;
        const price = paid + plan.credits + plan.value;
        if (!best || price < best.price) best = { program: found, ...(trash ? { trash } : {}), credits: fetch + plan.credits, price };
        break;
      }
    }
    return best;
  });
}

/**
 * The one rezzed ice the kept cards are read as opening, with the price of doing it: the ice they save most on, an ice
 * counted as at most `stop`. One for all of them, because a card opens one ice and is gone; undefined where they save nothing.
 */
export function openedIce(state: GameState, stop: number): ReadonlyMap<string, number> {
  const kept = keptCards(state).length > 0;
  const hand = runnerFrame() ? handTrojans(state) : [];
  if (!kept && !hand.length) return NONE;
  return memo(state, 'openedIce', () => {
    const out = new Map<string, number>();
    const first = keptIce(state, stop);
    if (first) out.set(first.id, first.price);
    if (!hand.length) return out;
    const all = Object.values(state.corp.servers).flatMap(v => v.ice).filter(i => i.isRezzed && !out.has(i.instanceId));
    const pairs = hand.flatMap(c => all.map(ice => ({ c, ice, saves: Math.min(stop, iceCost(state, ice)) - trojanPrice(state, ice, c) }))).filter(x => x.saves > 0).sort((a, b) => b.saves - a.saves);
    const used = new Set<string>();
    // One a turn is installed during the run, without the click (Arissana)
    const free = [state.runner.identity, ...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources].some(c => CARDS[c.cardCode]?.runFacts?.installsInRun && !factOf(c)) ? 1 : 0;
    for (const { c, ice, saves } of pairs) {
      if (used.has(c.instanceId) || out.has(ice.instanceId) || used.size >= state.runner.clicks - 1 + free) continue;
      out.set(ice.instanceId, Math.min(stop, iceCost(state, ice)) - saves - (used.size < free ? P(K.click) : 0));
      used.add(c.instanceId);
    }
    return out;
  });
}
const NONE: ReadonlyMap<string, number> = new Map();
/** The trojans in hand while a breaker that works on the ice they are hosted on is installed (Umbrella). */
export const handTrojans = (state: GameState): CardInstance[] => {
  const words = state.runner.rig.programs.map(p => CARDS[p.cardCode]?.runFacts?.breaker?.worksOnIceHosting).filter(Boolean) as string[];
  return words.length ? state.runner.grip.filter(c => cardDef(c).type_code === 'program' && words.some(w => hasKeyword(c, w))) : [];
};
export function trojanPrice(state: GameState, ice: CardInstance, card: CardInstance): number {
  const { rig } = state.runner;
  const cost = cardDef(card).cost ?? 0;
  if (cost > state.runner.credits) return Infinity;
  const short = memoryOf(card) - (memoryLimit(state) - state.runner.memoryUnitsUsed);
  const helpers = rig.programs.filter(p => !CARDS[p.cardCode]?.runFacts?.breaker?.worksOnIceHosting && !p.hostedOnId);
  const trash = short > 0 ? helpers.filter(p => memoryOf(p) >= short).sort((a, b) => trashPrice(state, a) - trashPrice(state, b))[0] : undefined;
  if (short > 0 && !trash) return Infinity;
  const down: CardInstance = { ...card, isRezzed: true, faceUp: true, hostedOnId: ice.instanceId };
  const board: GameState = { ...state, runner: { ...state.runner, credits: state.runner.credits - cost, grip: state.runner.grip.filter(c => c !== card), rig: { ...rig, programs: [...rig.programs.filter(p => p !== trash), down] } } };
  return cost + P(K.click) + heldWorth(state, card, 'runner') + (trash ? trashPrice(state, trash) : 0) + iceCost(board, ice);
}
export function keptIce(state: GameState, stop: number): { id: string; price: number } | undefined {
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
        const now = Math.min(stop, iceCost(state, ice));
        if (now - price > (best?.saves ?? 0)) best = { id: ice.instanceId, price, saves: now - price };
      }
    return best;
  });
}
