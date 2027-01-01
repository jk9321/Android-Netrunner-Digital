import { CardInstance, GameState, getCardDefinition, getCardScript, getLegalActions } from '../core';
import { runDestination } from '../core/engine/priority';
import { runnerCannotTrash } from '../core/engine/actions/run';
import { installedRunnerCards } from '../core/engine/damage';
import { iceScript, iceStrength, iceSubtypes, installedIcebreakers } from '../core/engine/ice';
import { counters, threatLevel } from '../core/engine/cardEffects';
import { findInstalledCorpCard, hiddenFromRunner } from '../core/engine/helpers';
import { isRunEvent } from '../core/scripts/cardHelpers';
import { onePool, poolIce, unseenByName } from './hiddenPool';
import { counterWorthOf, runnerEffect } from './effectValues';
import { damageWorth } from './damageClock';
import { clickRate, memo } from './valueModel';
import { modelling, P } from './pricing';
import { CARDS } from './cards';
import { countersWorth } from './counterValues';
import type { BoardWhen, FirstIceBypass, UseCost } from './cards/types';
import { loweringSpent } from './iceTrash';
import { serverApproachTolls } from './walk/tolls';
import { smallestMixes } from './walk/trashMix';
import { K } from './params';
import { approachFacts, BLOCK, BLOCKED, botulusBreaks, cheaper, clickBreaks, encounterSubs, fitsIce, type IcePrice, meets, onceFree, ownRun, plannedSubroutines, runClick, runFactsOf, selfBreakCredits, spendCost, subroutineBlocks, subroutineFacts, tagCost, tankDamage, tankOf, total } from './subroutineCosts';
import { bestBreakPlan, breakPlans, breakRoom, faceupCopies, planCost, type PlanSpends, runBudget, runStealthCredits } from './breakPlans';
import type { RunOptions } from './runs';

/**
 * What an ice and its approach cost the Runner: the price of getting past one ice (icePrice, iceCost; unknownRoutePrice
 * and unrezzedRouteRisk for the ice the Runner can't see), whether the Corp can rez it (corpRezzes, rezzableAside), the
 * credits a run needs for the ice ahead (iceCreditNeed, creditsAhead), approach tolls and bioroid clicks
 * (approachCost, bioroidClicks), and the bypasses a run takes (bypassesAhead, runBypasses). It reads no value from
 * runs.ts.
 */

/**
 * The one "can the Corp rez it" read for a card the Corp has not rezzed, as the Runner's prices and the Corp's steal odds
 * ask it: the Corp's credits (and `income` it gains first) cover `cost`. An unknown ice's default is the measured
 * rich/broke split (K.unknownIceRichAt: the odds re-count measured the pass rates there, effectValues.ts ICE_PASS). Readers
 * whose number differs on purpose pass it in: a known card's own rez cost (poolDamages' pool cards, an Archives
 * grid the Runner knows, the Corp's ice in HQ for digValue), the walk's "the least it can pay" (corpCanRez: 1 + rezTax).
 * The credit slide's broke point (valueModel.ts K.brokeCredits) is not this read: a learned point on a slope, for both sides.
 */
export const corpRezzes = (state: GameState, cost: number = P(K.unknownIceRichAt), income = 0): boolean => state.corp.credits + income >= cost;
export function icePrice(state: GameState, ice: CardInstance): IcePrice {
  // Unrezzed: a guess at the credits it will take (rezzed on approach, 6.9.2c); its damage risk is the route's (unrezzedRouteRisk)
  if (!ice.isRezzed) return { credits: corpRezzes(state) ? P(K.unknownIceCreditsRich) : P(K.unknownIceCreditsBroke), value: 0 };
  const plain = plainIcePrice(state, ice);
  const physarum = physarumCost(state, ice);
  return physarum !== undefined ? cheaper(plain, { credits: physarum, value: 0 }) : plain;
}
/**
 * The ice cards of the Corp's decklist the Runner has not seen: HQ, R&D, facedown Archives and the installed ice it
 * doesn't know (no hand or order read; rule 10.2.2a). The pool an unknown facedown ice is drawn from, read by
 * poolDamages and by a trojan's facedown host (counterValues.ts trojanHostWorth).
 */
export function unseenIcePool(state: GameState): CardInstance[] {
  return poolIce(onePool(state, 'runner'));
}
/**
 * The board an ice's subroutines resolve on: with no credits for the Runner where the ice's threat ability stops any credit
 * being spent while they resolve (holdFacts.resolvingNoSpend, Attini from threat 3; 1.16.11, 9.3.6f), so no "unless the
 * Runner pays" is paid; else the board itself. Read by every tank of a known or pool ice (plainIcePrice, limitedBreak,
 * poolDamages); breaking is not resolving, so a break plan still pays.
 */
function resolvingBoard(state: GameState, code: string): GameState {
  const noSpend = CARDS[code]?.holdFacts?.resolvingNoSpend;
  return noSpend && threatLevel(state) >= noSpend.threatAtLeast ? memo(state, 'resolvingNoSpendBoard', () => ({ ...state, runner: { ...state.runner, credits: 0 } })) : state;
}
/**
 * The damage each ice still unseen in the Corp's decklist (unseenIcePool: HQ, R&D, facedown Archives and installed ice
 * the Runner hasn't seen; no hand or order read) does as this unrezzed ice, rezzed on approach (6.9.2c) by a Corp that
 * can pay its rez cost: the damage its subroutines let through in order (tankDamage) when the Runner can't pay to break
 * them, plus the net damage its rez may do (holdFacts.rezDuringRun.netDamage, Anemone: the Corp trashes a card from HQ,
 * so only while HQ holds one); its tank on resolvingBoard (Attini's threat ability). Rules 9.8.7b, 10.4.4. A seen card
 * is not in the pool: a known or rezzed ice is priced as itself.
 * One list per state: the first unrezzed ice asked about stands for the position (strength bonuses by server aside).
 */
function poolDamages(state: GameState, ice: CardInstance): number[] {
  return memo(state, 'unrezzedIceDamage', () => {
    const byCode = new Map<string, number>();
    return unseenIcePool(state).map(({ cardCode: code }) => {
      let damage = byCode.get(code);
      if (damage === undefined) byCode.set(code, (damage = corpRezzes(state, rezCost(code)) ? damageAs(state, ice, code) : 0));
      return damage;
    });
  });
}
const rezCost = (code: string): number => getCardDefinition(code).cost ?? 0;
interface Way { credits: number; spends: PlanSpends }
/** `ice` read as a `code` the Corp rezzed: the plans that break it, the cheapest first (bestBreakPlan's order), its rez's damage while still to be rezzed, and its subroutines. */
function rezzedAs(state: GameState, ice: CardInstance, code: string): { ways: Way[]; onRez: number; subs: { label: string; i: number }[] } {
  // its own id: the subroutine and strength caches are keyed by instance, and this card is not the installed one
  const as: CardInstance = { ...ice, instanceId: `${ice.instanceId}~${code}`, cardCode: code, isRezzed: true };
  const subs = plannedSubroutines(state, as).map((sub, i) => ({ label: sub.label, i }));
  const onRez = !ice.isRezzed && state.corp.hq.length > 0 ? (CARDS[code]?.holdFacts?.rezDuringRun?.netDamage ?? 0) : 0;
  const ways = breakPlans(state, as, subs.length).sort((a, b) => planCost(a.plan) - planCost(b.plan)).map(({ plan, spends }) => ({ credits: plan.credits, spends }));
  return { ways, onRez, subs };
}
const through = (state: GameState, code: string, subs: { label: string; i: number }[]): number => tankDamage(resolvingBoard(state, code), subs).damage;
/** The damage the unbroken subroutines of the ice encountered do if the Runner lets them resolve. */
export function metDamage(state: GameState): number {
  const met = state.activeRun?.encounter;
  const ice = met && findInstalledCorpCard(state, met.iceId)?.card;
  return ice ? through(state, ice.cardCode, plannedSubroutines(state, ice).flatMap((s, i) => (met.broken[i] ? [] : [{ label: s.label, i }]))) : 0;
}
/** The damage `ice` does where it is a `code` the Corp rezzed, met alone with the whole pool: its subroutines' (poolDamages) and its rez's. */
function damageAs(state: GameState, ice: CardInstance, code: string): number {
  const { ways, onRez, subs } = rezzedAs(state, ice, code);
  return onRez + (ways.length > 0 && ways[0].credits <= state.runner.credits ? 0 : through(state, code, subs));
}
/** What an ice does as it is met (HoldFacts.encounter, 6.9.3a), each part at its worst: the cards and the credits it takes. */
function metAtWorst(state: GameState, ice: CardInstance, code: string): { damage: number; credits: number } {
  const met = CARDS[code]?.holdFacts?.encounter;
  if (!met || threatLevel(state) < (met.threatAtLeast ?? 0) || (met.whileAdvanced && ice.advancementCounters <= 0)) return { damage: 0, credits: 0 };
  return { damage: met.unless?.netDamage ?? 0, credits: (met.loses ?? 0) + (met.toll?.loses ?? 0) };
}
/** Whether a subroutine can trash one of the Runner's programs. */
const takesPrograms = (label: string): boolean => subroutineFacts(label).does.some(e => e.kind === 'trashInstalled' && (e.what === 'card' || e.what === 'program'));
/** The run events the Runner could play now: each leaves the grip before the first ice is met (8.6.5, 8.6.7a), its cost paid. */
const runEventsNow = (state: GameState): CardInstance[] => {
  const playable = new Set(getLegalActions(state, 'runner').flatMap(a => (a.type === 'PLAY_OPERATION_OR_EVENT' ? [a.cardInstanceId] : [])));
  return state.runner.grip.filter(c => playable.has(c.instanceId) && isRunEvent(c));
};
/**
 * Whether the ice still to meet on `server` could take more cards than the grip holds (10.4.4), at its worst: the known
 * ice, and under each facedown ice any card of the unseen list, as far as the Corp's credits pay for them all together. The
 * Runner's credits run down the same way, the outermost ice first: an ice with subroutines is broken while what is left pays
 * for all of them (its breakers' counters and the cards discarded to them too: PlanSpends), else its damage counts and nothing
 * breaks after it (part of it may be broken, with what was left). Behind an ice that can trash a program nothing
 * breaks either: the breaker may be gone, or the credits be spent to keep it. What an ice does as it is met comes
 * first (metAtWorst). Before a run, a run event that could begin it is out of the grip and paid for. Not a chance: the
 * worst case, asked before a guess at one of the ice is trusted (iceGuess.ts), since a wrong guess there could cost the game.
 */
export function iceMayFlatline(state: GameState, server: string): boolean {
  const run = state.activeRun;
  const at = run?.server === server ? run.icePosition : null;
  // In the movement step the ice at the position is passed (6.9.4); in an empty position it is the one just outward (6.2.4)
  const passed = run?.phase === 'movement' || !!run?.positionEmpty;
  const ahead = state.corp.servers[server].ice.filter((_, i) => at === null || i < at || (i === at && !passed)).reverse();
  const counts = new Map<string, number>();
  for (const code of unseenByName(state)) if (getCardDefinition(code).type_code === 'ice') counts.set(code, (counts.get(code) ?? 0) + 1);
  interface Hit { codes: string[]; rez: number; damage: number; drain: number; through: number; ways: Way[]; spoils: boolean }
  const hit = (ice: CardInstance, code: string): Hit => {
    const { ways, onRez, subs } = rezzedAs(state, ice, code);
    const met = metAtWorst(state, ice, code);
    return { codes: [code], rez: ice.isRezzed ? 0 : rezCost(code), damage: onRez + met.damage, drain: met.credits, through: through(state, code, subs), ways: subs.length > 0 ? ways : [{ credits: 0, spends: {} }], spoils: subs.some(s => takesPrograms(s.label)) };
  };
  // Cards that do and cost the same are one choice
  const alike = (hits: Hit[]): Hit[] => {
    const by = new Map<string, Hit>();
    for (const h of hits) {
      const key = [h.rez, h.damage, h.drain, h.through, h.spoils, JSON.stringify(h.ways)].join();
      const same = by.get(key);
      if (same) same.codes.push(...h.codes);
      else by.set(key, h);
    }
    return [...by.values()];
  };
  const hits = ahead.map(ice => alike((hiddenFromRunner(ice) ? [...counts.keys()] : [ice.cardCode]).filter(code => ice.isRezzed || corpRezzes(state, rezCost(code))).map(code => hit(ice, code))));
  const most = hits.map(h => Math.max(0, ...h.map(x => x.damage + Math.max(x.through, ...x.ways.map(w => w.spends.gripCards ?? 0)))));
  const tried = new Set<string>();
  // What the plans before spent besides credits (PlanSpends): each card's counters, stealth credits, once per run uses.
  // Null behind an ice not broken in full, or that can trash a program: nothing breaks any more
  type Spent = Record<string, number> | null;
  const rig = installedRunnerCards(state);
  const fits = ({ counters: used, oncePerRun, stealthCredits = 0, gripCards = 0 }: PlanSpends, spent: Spent, left: number): Spent => {
    if (!spent || gripCards > left) return null;
    const now = { ...spent };
    const take = (key: string, n: number, of: number): boolean => n === 0 || (now[key] = (now[key] ?? 0) + n) <= of;
    const card = used && rig.find(c => c.instanceId === used.cardId);
    const held = !used || !card ? 0 : runFactsOf(card.cardCode)?.breaker?.breakByHostedCopy ? faceupCopies(card) : counters(card, used.kind);
    return take(used?.cardId ?? '', used?.n ?? 0, held) && take('stealth', stealthCredits, runStealthCredits(state)) && take(oncePerRun ?? '', oncePerRun ? 1 : 0, 1) ? now : null;
  };
  const over = (i: number, left: number, corp: number, purse: number, spent: Spent): boolean => {
    if (left < 0) return true;
    if (most.slice(i).reduce((a, b) => a + b, 0) <= left) return false;
    const key = `${i}|${left}|${corp}|${purse}|${JSON.stringify(spent)}|${[...counts.values()].join()}`;
    if (tried.has(key)) return false; // the same place reached another way, with no way over from it
    tried.add(key);
    const unseen = hiddenFromRunner(ahead[i]);
    for (const h of hits[i]) {
      const code = unseen ? h.codes.find(c => counts.get(c)! > 0) : undefined;
      if ((unseen && !code) || h.rez > corp) continue;
      const held = Math.max(0, purse - h.drain);
      // The cheapest plan that what is left still pays for besides credits
      const grip = left - h.damage;
      const way = h.ways.find(w => fits(w.spends, spent, grip));
      const broken = !!way && way.credits <= held;
      if (code) counts.set(code, counts.get(code)! - 1);
      const after = grip - (broken ? way.spends.gripCards ?? 0 : h.through);
      const dead = broken && !h.spoils ? over(i + 1, after, corp - h.rez, held - way.credits, fits(way.spends, spent, grip)) : over(i + 1, after, corp - h.rez, 0, null);
      if (code) counts.set(code, counts.get(code)! + 1);
      if (dead) return true;
    }
    // Left facedown; a rezzed ice is met whatever the Corp does
    return !ahead[i].isRezzed && over(i + 1, left, corp, purse, spent);
  };
  const events = run ? [] : runEventsNow(state);
  const paid = Math.max(0, ...events.map(c => getCardDefinition(c.cardCode).cost ?? 0));
  return over(0, state.runner.grip.length - Math.min(1, events.length), state.corp.credits, Math.max(0, state.runner.credits - paid), {});
}
/**
 * The damage risk of the unknown unrezzed ice on one route, together: each is an independent draw from the unseen pool
 * (poolDamages; drawn with replacement, a stated approximation), the damages summed over the route and priced once by
 * `cost`, so two unknown ice against a small grip read the flatline their sum risks where one by one they did not.
 * `cost(t)`: what the Runner's cards cost with `t` damage from this ice on top of what the way takes already. The risk is
 * what `t` adds, so the clicks that draw cards back are counted once for the whole way. Read by every Runner-view run
 * price of unknown ice: the walk's end price (walkWorth.ts endParts), runRestWorth and the Corp's steal gate
 * (unknownRoutePrice).
 */
export function unrezzedRouteRisk(state: GameState, ices: CardInstance[], cost: (t: number) => number): number {
  const before = cost(0);
  return overUnseen(state, ices, t => (t > 0 ? cost(t) - before : 0));
}
/**
 * `worth` averaged over the damage the unknown unrezzed ice on one route may do (routeDamages): the one loop over those
 * chances, for their price (unrezzedRouteRisk) and for the breach behind them, read at the grip they leave (walkWorth.ts
 * endParts, runRestWorth). With none that does damage it is `worth(0)` itself.
 */
export function overUnseen(state: GameState, ices: CardInstance[], worth: (t: number) => number): number {
  const route = routeDamages(state, ices);
  if (route.size === 1 && route.has(0)) return worth(0);
  let sum = 0;
  for (const [t, p] of route) sum += p * worth(t);
  return sum;
}
/** The chance of each total damage from the unknown unrezzed ice on one route (overUnseen). Memoed per state by the number of ice. */
function routeDamages(state: GameState, ices: CardInstance[]): Map<number, number> {
  const none = new Map<number, number>([[0, 1]]);
  if (ices.length === 0) return none;
  return memo(state, `routeDamages:${ices.length}`, () => {
    const damages = poolDamages(state, ices[0]);
    if (damages.length === 0) return none;
    const one = new Map<number, number>();
    for (const d of damages) one.set(d, (one.get(d) ?? 0) + 1 / damages.length);
    let route = none;
    for (let k = 0; k < ices.length; k++) {
      const next = new Map<number, number>();
      for (const [t, p] of route) for (const [d, q] of one) next.set(t + d, (next.get(t + d) ?? 0) + p * q);
      route = next;
    }
    return route;
  });
}
/** The unknown unrezzed ice on one route at icePrice's guess for each, their damage risk apart (unrezzedRouteRisk). */
export function unknownIcePrice(state: GameState, ices: CardInstance[]): IcePrice {
  let credits = 0;
  let value = 0;
  for (const ice of ices) {
    const price = icePrice(state, ice);
    credits += price.credits;
    value += price.value;
  }
  return { credits, value };
}
/**
 * The Runner's price of the unknown unrezzed ice on one route, for a reader with no line: icePrice's credit guess for
 * each, and in its value their damage risk together after `taken` from the known ice, with the draws the known ice's
 * damage reads (ownRun). Read by the Corp's stealOdds gate (effectValues.ts seenWayIn, the Runner's view).
 */
export function unknownRoutePrice(state: GameState, ices: CardInstance[], taken = 0): IcePrice {
  const { credits, value } = unknownIcePrice(state, ices);
  const cost = (t: number) => (taken + t > 0 ? damageWorth(state, taken + t, ownRun(state), undefined, true) : 0);
  return { credits, value: value + unrezzedRouteRisk(state, ices, cost) };
}
/** Estimated cost to get past one piece of ice, as the Runner sees it: icePrice's credits and value together. */
export function iceCost(state: GameState, ice: CardInstance): number {
  return total(icePrice(state, ice));
}
/**
 * Physarum Entangler on this ice: a credit a subroutine bypasses it on every
 * encounter (rules 6.5.8a), unless it is a barrier: its entry's holdFacts.hostBypass, which the walk reads too.
 * Undefined when none is hosted or the Runner can't pay (its budget: the Runner's policy).
 */
export function physarumCost(state: GameState, ice: CardInstance): number | undefined {
  if (!ice.isRezzed) return undefined;
  const bypass = state.runner.rig.programs.map(p => (p.hostedOnId === ice.instanceId ? CARDS[p.cardCode]?.holdFacts?.hostBypass : undefined)).find(b => b);
  if (!bypass || iceSubtypes(ice, state).includes(bypass.unlessSubtype)) return undefined;
  const credits = plannedSubroutines(state, ice).length * bypass.creditsPerSubroutine;
  return credits <= runBudget(state, findInstalledCorpCard(state, ice.instanceId)?.server.id) ? credits : undefined;
}
function plainIcePrice(state: GameState, ice: CardInstance): IcePrice {
  // Botulus breaks the worst subroutines for free; the rest are tanked or broken (the tank on resolvingBoard), or the worst of them broken first by
  // the break cards (cardBreaksOn) at the cards' worth
  const { kept, funhouse } = encounterSubs(resolvingBoard(state, ice.cardCode), ice);
  const plain = keptPrice(state, ice, kept, funhouse);
  const by = cardBreaksOn(state, ice, kept.length);
  if (!by.breaks) return plain;
  const worth = by.cards.reduce((n, c) => n + (runnerEffect(state, c.cardCode, c) ?? 0), 0);
  const rest = keptPrice(state, ice, kept.slice(by.breaks), funhouse);
  const paid = (p: IcePrice): IcePrice => ({ ...p, value: p.value + worth });
  return cheaper(plain, rest.noDamage ? { ...paid(rest), noDamage: paid(rest.noDamage) } : paid(rest));
}
/** The way past an ice whose subroutines `kept` (dearest first) are still to be broken or let through. */
function keptPrice(state: GameState, ice: CardInstance, kept: { cost: number; label: string; i: number }[], funhouse: number): IcePrice {
  const subs = kept.map(p => p.cost);
  if (subs.length === 0) return { credits: 0, value: funhouse };
  const tank = tankOf(resolvingBoard(state, ice.cardCode), kept, funhouse);
  const ways = breakWays(state, ice, subs.length, funhouse);
  const plan = ways.some(w => w.plan);
  const noDamage = ways.map((w): IcePrice => ({ credits: w.credits, value: w.value })).reduce(cheaper, BLOCKED);
  // Under a break limit, the ice's or the breaker's, part broken and the rest let through is a tank of the rest (its damage the rest's)
  const through = plan ? tank : cheaper(tank, limitedBreak(state, ice, kept, funhouse));
  const best = cheaper(through, noDamage);
  return best === through && (through.damage ?? 0) > 0 && total(noDamage) < BLOCK ? { ...through, noDamage } : best;
}
/** The subroutines of `ice` the installed breaker `b` may break in one encounter: the ice's limit (breakRoom) and, on its host, its own (runFacts.breaker.breaksPerEncounter: Slap Vandal's 1). */
const roomOf = (state: GameState, ice: CardInstance, b: CardInstance): number =>
  Math.min(breakRoom(state, ice, b), b.hostedOnId === ice.instanceId ? (runFactsOf(b.cardCode)?.breaker?.breaksPerEncounter ?? Infinity) : Infinity);
/**
 * The way past an ice that a break limit keeps the breakers from breaking all of `kept` of (dearest first): the ice's
 * (breakableTogether: Unsmiling Tsarevna's 1, Hammer's 1 but for killers) or a breaker's own (roomOf). The dearest the
 * roomiest limited breaker may break, broken, and the rest let through at their subroutine price, in printed order
 * (tankDamage; BLOCK where one ends the run or the damage is more than the grip). BLOCKED where no limit is the reason (no
 * breaker at all, or one that breaks none). Asked only where no plan breaks them all.
 */
function limitedBreak(state: GameState, ice: CardInstance, kept: { cost: number; label: string; i: number }[], funhouse: number): IcePrice {
  const room = Math.max(0, ...installedIcebreakers(state).map(b => roomOf(state, ice, b)).filter(n => n < kept.length));
  if (room <= 0) return BLOCKED;
  const plan = bestBreakPlan(state, ice, room);
  if (!plan) return BLOCKED;
  const rest = kept.slice(room);
  const value = rest.reduce((n, p) => n + p.cost, 0);
  const { damage, lethal, tagEnd } = tankDamage(resolvingBoard(state, ice.cardCode), rest);
  return value === BLOCK || lethal !== undefined || tagEnd !== undefined ? BLOCKED : { credits: plan.credits, value: plan.value + value + funhouse, damage };
}
/**
 * Can the Corp rez this installed card on this board, money aside: the engine's own extra rez requirement
 * (`CardScript.rezBlocker`, which the rez action reads in place of "enough credits") asked at a cost of 0. Bloop's
 * additional cost, derezzing another rezzed piece of harmonic ice (rules 1.16.10), is the one such ice requirement
 * today. A rez "ignoring all costs" waives additional costs too (rules 1.16.5c), so free rezzes (freeRez.ts) do not
 * read this. The one owner of the question for the AI's counts (docs/ai-priced-quantities.md): the hold walk's rez
 * sets, the Runner's reading of a known ice's rez, the priced rez's inner ice, the rez budget, placement's bare and
 * thin centrals and evaluate's iced centrals. The board, not a rez set: a set that rezzes an outer harmonic ice first
 * and then derezzes it to pay for Bloop is not seen.
 */
export function rezzableAside(state: GameState, card: CardInstance): boolean {
  return !getCardScript(card.cardCode)?.rezBlocker?.(state, card, 0);
}
/**
 * Credits the Runner must spend to get past this rezzed ice without the
 * run ending: breaking its run-ending subroutines (0 when it has none, or
 * when a bioroid can be broken with the clicks left). Subroutines already
 * broken in `broken` don't count. BLOCK when it can't be got past.
 */
export function iceCreditNeed(state: GameState, ice: CardInstance, broken: boolean[] = []): number {
  const need = plainCreditNeed(state, ice, broken);
  // Physarum Entangler: bypassing costs its credits, before any subroutine is broken
  const physarum = need > 0 && !broken.some(Boolean) ? physarumCost(state, ice) : undefined;
  return physarum !== undefined ? Math.min(need, physarum) : need;
}
// Which subroutines end the run is read from the price rules' own condition (subroutineBlocks), not from the price: a
// tag's worth would be asked here only to learn it. Same answers by construction (tests/subroutineFacts.test.ts)
function plainCreditNeed(state: GameState, ice: CardInstance, broken: boolean[] = []): number {
  const blocking = runEndingSubs(state, ice, broken);
  if (blocking === 0) return 0;
  return breakWays(state, ice, blocking).reduce((n, w) => Math.min(n, w.credits), BLOCK);
}
/**
 * A break of this rezzed ice paid in hosted counters: every breaker plan past its run-ending subroutines that costs no
 * credits spends the breaker's own counters (Revolver: "[trash] or hosted power counter: Break 1 sentry subroutine").
 * Read beside an iceCreditNeed of 0, as clickBreaks is for a bioroid's clicks. False when some creditless plan spends
 * none, or no plan is creditless.
 */
export function counterBreaks(state: GameState, ice: CardInstance): boolean {
  const blocking = runEndingSubs(state, ice);
  if (blocking === 0) return false;
  const creditless = breakPlans(state, ice, blocking).filter(({ plan }) => plan.credits === 0);
  return creditless.length > 0 && creditless.every(({ spends }) => (spends.counters?.n ?? 0) > 0);
}
/** An installed Runner card used up as a cost (trashed or removed): its rig worth (runnerEffect) with the counters it holds (countersWorth, as addRigCard sums); BLOCK without a runner formula. */
export function usedUpPrice(state: GameState, card: CardInstance): number {
  const fx = runnerEffect(state, card.cardCode, card);
  return fx === undefined ? BLOCK : fx + countersWorth(state, card, 'credit') + countersWorth(state, card, 'virus') + countersWorth(state, card, 'power');
}
/**
 * The ice of `ices` the Runner's trashers take, each with its price (RunFacts.trashIce: Arruaceiras Crew, helped by
 * lowerForTrash, its own -2 for a tag and Devil Charm's -6, and by Leech): the credits, and as `value` the tags, the
 * counters and the cards used up at their owners' prices. A trasher takes one ice, so a reader that adds up ice asks once
 * with all of it: the ice with the largest `saving` first (what the reader's own sum loses by this trash, in its unit; 0 or
 * less: not taken), so an ice with no other way past before any other. An ice the reader leaves out (bypassed) is not
 * to be in the list, which runs inward first as a server's does. `met`: the ice being encountered, past Devil Charm's
 * moment. `creditsOnly`: a reader of credits alone, `value` 0 and no price asked (a tag's price reads the steals, which read
 * these credits): each trash by the mix with the fewest counters. The walk has the same option on its own state
 * (walk/traversal.ts trashMixes); both read walk/trashMix.ts. Empty without a trasher, before any price is asked.
 */
export function iceTrashOn(state: GameState, ices: CardInstance[], saving: (ice: CardInstance, trash: IcePrice) => number, met?: CardInstance | null, creditsOnly = false): Map<string, IcePrice> {
  const out = new Map<string, IcePrice>();
  if (!ices.length) return out;
  const rig = installedRunnerCards(state);
  const crews = rig.filter(c => runFactsOf(c.cardCode)?.trashIce);
  if (!crews.length) return out;
  const { credits, atStrength } = runFactsOf(crews[0].cardCode)!.trashIce!;
  const own = runFactsOf(crews[0].cardCode)?.lowerForTrash?.strength ?? 0;
  const charms = rig.filter(c => runFactsOf(c.cardCode)?.lowerForTrash?.pay === 'removed');
  const lowering = rig.filter(c => runFactsOf(c.cardCode)?.lowerPerCounter);
  let fresh = crews.filter(c => !loweringSpent(state, c)).length;
  let left = lowering.reduce((n, c) => n + counters(c, 'virus'), 0);
  type Way = IcePrice & { lowers: number; counters: number; charm: boolean };
  // An ice is met with the ice trashed outward of it gone (Scatter Field left alone gets its +4)
  const strengthMet = (ice: CardInstance, trashed: (id: string) => boolean): number => {
    const outer = new Set(ices.slice(ices.indexOf(ice) + 1).flatMap(i => (trashed(i.instanceId) ? [i.instanceId] : [])));
    if (!outer.size) return iceStrength(state, ice);
    const servers = Object.fromEntries(Object.entries(state.corp.servers).map(([id, sv]) => [id, { ...sv, ice: sv.ice.filter(i => !outer.has(i.instanceId)) }]));
    return iceStrength({ ...state, corp: { ...state.corp, servers } }, ice);
  };
  const value = (lowers: number, spent: number, charm?: CardInstance): number =>
    spendCost(state, credits) - credits + usedUpPrice(state, crews[0]) + (lowers ? tagCost(state, lowers) : 0) + (spent ? spent * counterWorthOf(state, lowering[0].cardCode, 'virus') : 0) + (charm ? usedUpPrice(state, charm) : 0);
  const cheapest = (ice: CardInstance): Way | undefined => {
    if (out.size && ices.some(i => out.has(i.instanceId) && strengthMet(i, id => out.has(id) || id === ice.instanceId) > strengthMet(i, id => out.has(id)))) return undefined;
    const over = strengthMet(ice, id => out.has(id)) - atStrength;
    const ways = [undefined, ...(ice === met ? [] : charms.slice(0, 1))].flatMap(charm =>
      smallestMixes(over, own, fresh, left, charm ? runFactsOf(charm.cardCode)!.lowerForTrash!.strength : 0).map(m => ({ ...m, charm: !!charm, credits, value: creditsOnly ? 0 : value(m.lowers, m.counters, charm) }))
    );
    const least = (w: Way) => (creditsOnly ? w.counters : w.value);
    return ways.reduce<Way | undefined>((best, w) => (!best || least(w) < least(best) ? w : best), undefined);
  };
  // No trash once the encountered ice's subroutines resolve (6.9.3c)
  const resolving = state.activeRun?.encounter?.resolvingIndex != null;
  const open = ices.filter(i => i.isRezzed && !runnerCannotTrash(i) && !(resolving && i === met));
  while (crews.length && open.length) {
    let pick: { ice: CardInstance; way: Way; saves: number } | undefined;
    for (const ice of open) {
      const way = cheapest(ice);
      const saves = way ? saving(ice, way) : 0;
      if (way && saves > 0 && (!pick || saves > pick.saves)) pick = { ice, way, saves };
    }
    if (!pick) break;
    const { ice, way } = pick;
    out.set(ice.instanceId, { credits: way.credits, value: way.value });
    open.splice(open.indexOf(ice), 1);
    // The trasher that lowered is the one trashed, or one whose own lowering is used; a fresh one goes only when all are
    fresh -= way.lowers || (fresh === crews.length ? 1 : 0);
    crews.shift();
    left -= way.counters;
    if (way.charm) charms.shift();
  }
  return out;
}
/** What `ices` still ask of the Runner's credits, each ice's need by id (iceCreditNeed, `need`), an ice its trashers take at the trash's credits (`trashed`). */
export function creditNeeds(state: GameState, ices: CardInstance[], need = (ice: CardInstance) => iceCreditNeed(state, ice), met?: CardInstance | null): { needs: Map<string, number>; trashed: Set<string> } {
  const needs = new Map(ices.map(ice => [ice.instanceId, need(ice)] as const));
  const trashed = iceTrashOn(state, ices, (ice, t) => needs.get(ice.instanceId)! - t.credits, met, true);
  for (const [id, t] of trashed) needs.set(id, t.credits);
  return { needs, trashed: new Set(trashed.keys()) };
}
/**
 * Credits to keep for the rezzed ice the Runner still has to pass further
 * in on this run, from the position it is at now (BLOCK: some of it can't
 * be got past). Breaker boosts bought for the current encounter don't
 * carry over, so the ice ahead is costed without them. `now`: the ice being
 * approached or encountered and the credits it still needs, added to the sum
 * (the Runner's trashers take one ice each, of all of these).
 */
export function creditsAhead(state: GameState, now?: { ice: CardInstance; need: number }): number {
  const run = state.activeRun;
  const server = run ? state.corp.servers[run.server] : undefined;
  if (!run || !server || run.icePosition === null) return 0;
  const { ahead: ice, current, trashed } = iceCreditsAhead(state, now);
  // Manegarm Skunkworks: 5 credits on approach unless the clicks cover it. The server the run will
  // approach (runDestination: HQ's tolls on a Maintenance Access run, not Archives', 6.9.4g)
  // A toll is paid from what is left once the ice is paid for (runBudget, 1.16.1: a cost that can't be paid in full is not
  // paid); one the Runner can pay neither way ends the run there, so the ice ahead can't be got past
  const inner = server.ice.slice(0, run.icePosition).filter(c => !trashed?.has(c.instanceId));
  const approach = approachCost(state, runDestination(run), state.runner.clicks - bioroidClicks(state, inner), runBudget(state) - ice, true);
  return approach ? ice + approach.credits + current : BLOCK + current;
}
/** creditsAhead without the server's approach costs: just the rezzed ice further in (`ahead`; `current`: `now`'s need; `trashed`: the ice the Runner's trashers take, creditNeeds). */
export function iceCreditsAhead(state: GameState, now?: { ice: CardInstance; need: number }): { ahead: number; current: number; trashed?: Set<string> } {
  const run = state.activeRun;
  const server = run ? state.corp.servers[run.server] : undefined;
  if (!run || !server || run.icePosition === null) return { ahead: 0, current: now?.need ?? 0 };
  const outside: GameState = { ...state, activeRun: { ...run, encounter: null } };
  const inner = server.ice.slice(0, run.icePosition);
  const skip = bypassesAhead(outside, inner, !!run.encounter);
  const ices = inner.filter(ice => ice.isRezzed && !skip.has(ice.instanceId));
  const { needs, trashed } = creditNeeds(state, now ? [...ices, now.ice] : ices, ice => (ice === now?.ice ? now.need : iceCreditNeed(outside, ice)), run.encounter ? now?.ice : null);
  return { ahead: ices.reduce((sum, ice) => sum + needs.get(ice.instanceId)!, 0), current: now ? needs.get(now.ice.instanceId)! : 0, trashed };
}
/** The entry that declares a first-ice option (exactly one each; tests/runnerFacts.test.ts), read when first asked (load order). */
const firstIceByOption = new Map<FirstIceBypass['option'], FirstIceBypass>();
function firstIceOf(option: FirstIceBypass['option']): FirstIceBypass | undefined {
  if (!firstIceByOption.size) for (const e of Object.values(CARDS)) if (e.runFacts?.firstIce) firstIceByOption.set(e.runFacts.firstIce.option, e.runFacts.firstIce);
  return firstIceByOption.get(option);
}
/**
 * During a run, the ice further in that the Runner's bypasses will skip
 * (rules 6.5.8a): the run's S-Dobrado or Alarm Clock while their encounter is still to
 * come, and rig bypasses not used yet. The current ice, if rezzed and not yet
 * encountered, counts as the next encounter (it is approached first, 6.9.2c).
 */
export function bypassesAhead(state: GameState, inner: CardInstance[], encountering: boolean): Set<string> {
  const run = state.activeRun;
  if (!run || run.icePosition === null) return new Set();
  const current = state.corp.servers[run.server]?.ice[run.icePosition];
  // Approaching (or just past) rezzed ice not being encountered: counted as encountered, to be safe
  const encounters = (run.runFlags?.encounters ?? 0) + (current?.isRezzed && !encountering ? 1 : 0);
  const options: RunOptions = {
    // The run's card (its event, its run effect's card) declares the option in its entry's runFacts.firstIce
    bypassFirst: runFactsOf(run.eventCode)?.firstIce?.option === 'bypassFirst',
    alarmClock: run.runEffects.some(r => runFactsOf(r.cardCode)?.firstIce?.option === 'alarmClock'), // outlives the card (9.6.13, 9.10.1)
  };
  return runBypasses(state, run.server, options, { ice: [...inner].reverse(), encounters }).ids;
}
/**
 * The run under way's first-ice uses, for the walk, where bypassesAhead reads them: the
 * run's event declares bypassFirst (S-Dobrado: "The first time you encounter a piece of ice during that run, bypass it",
 * a rule of the run, `forced`; at threat 4 the second encounter for a click, an option), or its run effects include an
 * Alarm Clock (the first encounter for 2 clicks, an option). `at`: the run's encounter count with that encounter counted
 * (the engine's RunFlag.encounters, bumped as each encounter begins). `begun`: a run not under way, read in its place (the
 * run a rig card begins at turn start, a planned run event's), by the two fields that declare the uses.
 */
export interface RunBegun {
  eventCode: string | null;
  runEffects: readonly { cardCode: string }[];
}
export function runFirstIceUses(state: GameState, begun?: RunBegun): { at: number; clicks: number; forced: boolean }[] {
  const run = begun ?? state.activeRun;
  if (!run) return [];
  const out: { at: number; clicks: number; forced: boolean }[] = [];
  const first = runFactsOf(run.eventCode)?.firstIce;
  if (first?.option === 'bypassFirst') {
    out.push({ at: 1, clicks: first.clicks, forced: true });
    if (first.next && meets(state, first.next.when)) out.push({ at: 2, clicks: first.next.clicks, forced: false });
  }
  for (const r of run.runEffects) {
    const f = runFactsOf(r.cardCode)?.firstIce;
    // The use is a delayed conditional ability the run created: it stays if the card is trashed during the run (9.6.13, 9.10.1)
    if (f?.option === 'alarmClock') out.push({ at: 1, clicks: f.clicks, forced: false });
  }
  return out;
}
/**
 * The approach tolls of this server's rezzed root cards (rules 6.9.4g), from the one collector (walk/tolls.ts
 * serverApproachTolls: `thisRun`, the run under way, drops a toll already paid), as the clicks and credits of each
 * `unless` (alternatives, the Runner's choice, 1.16.11b). The shape these readers can express (the run ends unless the
 * Runner spends `clicks` or pays `credits`) is pinned over CARDS by tests/approachFacts.test.ts.
 */
export function approachTolls(state: GameState, serverId: string, thisRun = false): { clicks: number; credits: number }[] {
  return serverApproachTolls(state, serverId, thisRun, approachFacts).map(a => ({ clicks: a.unless?.clicks ?? Infinity, credits: a.unless?.credits ?? Infinity }));
}
/**
 * What the rezzed cards in this server's root charge the Runner on
 * approaching it (rules 6.9.4g; approachTolls). Manegarm Skunkworks: "end the run unless
 * they either spend 2 clicks or pay 5 credits", a nested cost (rules
 * 1.16.11b) the Runner pays to keep the run going. `clicks` and `credits`
 * are what the Runner will have left by then. The cheaper way in, in
 * the run prices' units (a click 1, a credit 0.6), and the credits it takes;
 * null when the Runner can pay neither. Greedy a copy (one of three toll formulas). Read by the access's purse
 * when serverValue gets none (accessCredits), directly and, during a run on the server, through creditsAhead; and
 * by runRestWorth as a gate only (a way in the Runner can't pay is none); the walk prices the toll elsewhere.
 */
export function approachCost(state: GameState, serverId: string, clicks: number, credits: number, thisRun = false): { cost: number; credits: number } | null {
  let cost = 0;
  let paid = 0;
  for (const toll of approachTolls(state, serverId, thisRun)) {
    const byClicks = clicks >= toll.clicks ? toll.clicks * runClick(state) : Infinity;
    const byCredits = credits - paid >= toll.credits ? spendCost(state, paid + toll.credits) - spendCost(state, paid) : Infinity;
    if (byClicks === Infinity && byCredits === Infinity) return null;
    if (byClicks <= byCredits) clicks -= toll.clicks;
    else paid += toll.credits;
    cost += Math.min(byClicks, byCredits);
  }
  return { cost, credits: paid };
}
/** Clicks the Runner must spend on these rezzed bioroids' run-ending subroutines, having no breaker for them. */
export function bioroidClicks(state: GameState, ice: CardInstance[]): number {
  let clicks = 0;
  for (const card of ice) {
    if (!card.isRezzed || !clickBreaks(state, card)) continue;
    const blocking = runEndingSubs(state, card);
    if (blocking > 0 && !bestBreakPlan(state, card, blocking)) clicks += bioroidBreakClicks(card, blocking);
  }
  return clicks;
}
/** Clicks a bioroid's own ability takes to break `subCount` subroutines: one each, or the ice's own rate (Ansel 2.0: 2 clicks for up to 2). */
export function bioroidBreakClicks(ice: CardInstance, subCount: number): number {
  const own = iceScript(ice)?.clickBreak;
  return own ? Math.ceil(subCount / own.max) * own.clicks : subCount;
}
/**
 * Breaking the ice with its own ability: credits (N-Pot), or a click per subroutine (bioroids) at clickRate, the flat
 * CLICK, in every frame. Not runClick: its worth reads the grip's cards, whose run
 * worths read this price (a value loop, met by guardLoop on a Corp-frame board, tests/rd253CountFirst), and in the
 * Corp's frame it reads the grip's cards (a dealt guess in play, corpDecisionView; RULE-HIDDEN-INFO). The flat click where clickPrice owns, in the Runner's
 * own frame, is a known split. A cost that can't be paid in full can't be used (rule 1.16.1): on the Runner's
 * own turn the bioroid's clicks must be clicks it still has (after the run's own click, before a run), so with the last
 * click gone there is no click-break. On the Corp's turn the Runner's
 * next turn is priced, so its clicks are not counted.
 */
/** One way to break `subCount` of an ice's subroutines (breakWays): its credits and value; `plan` on the breaker plan's. */
interface BreakWay extends IcePrice {
  plan?: true;
}
/**
 * The one owner of "how can the Runner break this many of an ice's subroutines" (the ways past one ice; its two views are
 * icePrice, the cheapest total of all its kept subroutines broken or let through, and iceCreditNeed, the fewest credits
 * for its run-ending ones): the best breaker plan (bestBreakPlan), then the ice's own break, by credits (N-Pot,
 * selfBreakCredits) or else by clicks (a bioroid, while clickBreaks and within breakClicksLeft), a click at clickRate,
 * the flat CLICK, in every frame. Not runClick: its worth reads the grip's cards, whose run worths read this price (a
 * value loop, met by guardLoop on a Corp-frame board, tests/rd253CountFirst), and in the Corp's frame the grip is a dealt
 * guess. `toll`, Funhouse's encounter toll (encounterSubs), is paid on every way that breaks.
 */
function breakWays(state: GameState, ice: CardInstance, subCount: number, toll = 0): BreakWay[] {
  const ways: BreakWay[] = [];
  const plan = bestBreakPlan(state, ice, subCount);
  if (plan) ways.push({ credits: plan.credits, value: plan.value + toll, plan: true });
  const credits = selfBreakCredits(state, ice);
  if (credits !== undefined) ways.push({ credits: subCount * credits, value: toll });
  else if (clickBreaks(state, ice)) {
    const clicks = bioroidBreakClicks(ice, subCount);
    if (clicks > breakClicksLeft(state)) return ways;
    // The break clicks are the Runner's spend, at the Runner's table as this decision sees it (as a plan's value: valueOnRead)
    ways.push({ credits: 0, value: modelling('runner', () => clicks * clickRate()) + toll });
  }
  return ways;
}
/**
 * The clicks the Runner has for an ice's click break (breakWays): on its turn the clicks left, less the run's own click
 * when no run is under way yet; on the Corp's turn its next turn's, not tested.
 */
const breakClicksLeft = (state: GameState): number => (state.activePlayer !== 'runner' ? Infinity : state.activeRun ? state.runner.clicks : state.runner.clicks - 1);
/**
 * The run-ending subroutines of an ice not yet broken (`broken`), less those Botulus breaks for free and those the
 * break cards break for no credits (cardBreaksOn): the subroutines iceCreditNeed and bioroidClicks must break (the price
 * rules' own condition, subroutineBlocks).
 */
function runEndingSubs(state: GameState, ice: CardInstance, broken: boolean[] = []): number {
  const subs = plannedSubroutines(state, ice);
  const left = Math.max(0, subs.filter((s, i) => !broken[i] && subroutineBlocks(state, s.label, ice)).length - botulusBreaks(state, ice));
  return left - cardBreaksOn(state, ice, left).breaks;
}
/**
 * Of `count` subroutines, those the Runner's break cards may break on this ice with no first break and no credits, and
 * the cards that break them, in rig order: RunFacts.cardBreaks paid by trashing the card (the walk's break source too,
 * WalkBoard.breakCards: Boomerang on its chosen ice), each card asked with itself against the ice's break limit (breakRoom;
 * the engine's Trieste and Hafrún locks). Under a limit a card counts only when it breaks all `count` alone (the walk's
 * bound, WalkIce.room). Not counted: a card that needs a first break (Poison Vial: a break plan here breaks all the
 * subroutines, so none comes first) and one paid by counters with no first break (none in the card pool).
 */
function cardBreaksOn(state: GameState, ice: CardInstance, count: number): { breaks: number; cards: CardInstance[] } {
  let breaks = 0;
  let cards: CardInstance[] | undefined;
  const { programs, hardware, resources } = state.runner.rig;
  for (const list of [programs, hardware, resources])
    for (const c of list) {
      const f = CARDS[c.cardCode]?.runFacts?.cardBreaks;
      if (!f || breaks >= count || f.afterFirst || f.pay !== 'trash' || (f.chosenIce && c.chosenCardId !== ice.instanceId)) continue;
      const room = breakRoom(state, ice, c);
      if (room === Infinity || Math.min(f.per, room) >= count) {
        breaks += f.per;
        (cards ??= []).push(c);
      }
    }
  return { breaks: Math.min(breaks, count), cards: cards ?? [] };
}
/** The ice on a run the Runner bypasses (rules 6.5.8a: no subroutines resolve), and what the bypasses cost it in credits' worth. */
export interface Bypasses {
  ids: Set<string>;
  price: number;
}
/**
 * The bypasses the Runner would use on a run on this server:
 * S-Dobrado's on the first ice encountered, which is the outermost rezzed
 * ice (unrezzed ice is only encountered if rezzed on approach, 6.9.2c), and
 * at threat 4 a click for the next; then each bypass card in the rig on the
 * rezzed ice it fits where it saves more than it costs, greediest first.
 * Rig bypasses fit only rezzed ice: the Runner can't see what unrezzed ice is.
 * Physarum Entangler is in iceCost (it bypasses its host on every encounter).
 */
export function runBypasses(state: GameState, serverId: string, options: RunOptions = {}, ahead?: { ice: CardInstance[]; encounters: number }): Bypasses {
  const out: Bypasses = { ids: new Set(), price: 0 };
  const server = state.corp.servers[serverId];
  if (!server) return out;
  // Before the run: all of its ice; during it, the ice still ahead (outermost first) after the encounters so far
  const outward = ahead?.ice ?? [...server.ice].reverse();
  const done = ahead?.encounters ?? 0;
  const rezzed = outward.filter(ice => ice.isRezzed);
  // The click S-Dobrado or Alarm Clock spends; before the run the play's click is spent too
  const clicks = state.runner.clicks - (ahead ? 0 : 1);
  // S-Dobrado's run (its policy: the first ice is taken free, even unrezzed before the run, with no saving test), the
  // numbers from the entry that declares the option (runFacts.firstIce; its first-ice clicks are 0)
  const sDobrado = options.bypassFirst ? firstIceOf('bypassFirst') : undefined;
  if (options.bypassFirst) {
    if (done === 0) {
      const first = rezzed[0] ?? (ahead ? undefined : outward[0]);
      if (first) out.ids.add(first.instanceId);
    }
    // Threat 4: the second ice encountered, for a click
    const next = sDobrado?.next;
    const second = done === 0 ? rezzed[1] : done === 1 ? rezzed[0] : undefined;
    if (next && second && (done === 1 || rezzed[0]) && meets(state, next.when) && clicks >= next.clicks && iceCost(state, second) > next.clicks * runClick(state)) {
      out.ids.add(second.instanceId);
      out.price += next.clicks * runClick(state);
    }
  }
  // Alarm Clock's run (its policy: a rezzed first ice, the clicks, and the saving test): the first ice encountered, for 2 clicks
  const alarm = options.alarmClock ? firstIceOf('alarmClock') : undefined;
  if (alarm && done === 0 && rezzed[0] && clicks >= alarm.clicks && iceCost(state, rezzed[0]) > alarm.clicks * runClick(state)) {
    out.ids.add(rezzed[0].instanceId);
    out.price += alarm.clicks * runClick(state);
  }
  // Rig bypasses (bypassModes): rig order, programs then resources; of a card's modes the first whose condition and cost
  // apply on this board and that fits an ice of the run (rules 1.17.1a, 6.5.8a: Malandragem at threat
  // 4 holding a counter, with no ice of strength 3 or less, removes itself to bypass)
  const uses: { fits: (ice: CardInstance) => boolean; price: number; uses: number }[] = [];
  const modes = bypassModes(state, rezzed);
  for (const card of [...state.runner.rig.programs, ...state.runner.rig.resources]) {
    const mode = modes.find(m => m.id === card.instanceId && m.met && (!m.cost.counter || m.held >= m.cost.counter.n) && m.free && m.fits.length > 0);
    if (!mode) continue;
    const counter = mode.cost.counter;
    // A counter use is priced at its counters' worth (counterWorthOf); a trashed or removed card used up (usedUpPrice:
    // every such entry has a runner formula, tests/runnerFacts.test.ts; without one the use is not taken)
    const price = counter ? counter.n * counterWorthOf(state, card.cardCode, counter.kind) : usedUpPrice(state, card);
    // Once a run or turn, or used up on use: one use; else as many as the counters pay for (Curupira: 3 a use)
    const n = counter && !mode.cost.once ? Math.floor(mode.held / counter.n) : 1;
    const fit = new Set(mode.fits);
    uses.push({ fits: ice => fit.has(ice.instanceId), price, uses: n });
  }
  for (const use of uses) {
    for (let n = 0; n < use.uses; n++) {
      let best: { ice: CardInstance; saving: number } | undefined;
      for (const ice of outward) {
        if (!ice.isRezzed || out.ids.has(ice.instanceId) || !use.fits(ice)) continue;
        const cost = iceCost(state, ice);
        const saving = (cost === BLOCK ? 100 : cost) - use.price;
        if (saving > 0 && (!best || saving > best.saving)) best = { ice, saving };
      }
      if (!best) break;
      out.ids.add(best.ice.instanceId);
      out.price += use.price;
    }
  }
  return out;
}
/**
 * One mode of a rig bypass card (its entry's runFacts.bypass) as facts (the one mode-and-fit function):
 * its card and place in the entry, its condition and whether the board meets it (`met`), its cost, the counters of the
 * cost's kind the card holds (`held`), whether its once flag is free on the board, and the asked ice it fits (by id).
 */
export interface BypassMode { id: string; code: string; mode: number; when?: BoardWhen; met: boolean; cost: UseCost; held: number; free: boolean; fits: string[] }
/**
 * Every mode of every rig bypass card, in order (rig order, programs then resources; a card's modes in its entry's
 * order), each with its fit over `ice`. It chooses nothing: the reader picks (runBypasses the first mode whose condition
 * and cost apply on its board and that fits an ice of the run; the walk, every mode that applies on the state it carries
 * and fits the ice, each its own option). Fit with mode on both sides (rules 1.17.1a, 6.5.8a, 9.3.6f).
 */
export function bypassModes(state: GameState, ice: CardInstance[]): BypassMode[] {
  return [...state.runner.rig.programs, ...state.runner.rig.resources].flatMap(card =>
    (runFactsOf(card.cardCode)?.bypass ?? []).map((m, mode) => ({
      id: card.instanceId,
      code: card.cardCode,
      mode,
      when: m.when,
      met: meets(state, m.when),
      cost: m.cost,
      held: m.cost.counter ? counters(card, m.cost.counter.kind) : 0,
      free: onceFree(state, card, m.cost.once),
      fits: ice.filter(i => fitsIce(state, i, m.fits)).map(i => i.instanceId),
    }))
  );
}
/** Rezzed ice the Runner gets through for this much or less is worth trashing to make room. */
const weakIce = (): number => P(K.weakIce);
/** The rezzed ice on a server that is cheapest for the Runner to get through, if it is weak enough to trash. */
export function weakestIce(state: GameState, serverId: string): CardInstance | undefined {
  const rezzed = (state.corp.servers[serverId]?.ice ?? []).filter(ice => ice.isRezzed).map(ice => ({ ice, cost: iceCost(state, ice) }));
  rezzed.sort((a, b) => a.cost - b.cost);
  return rezzed[0] && rezzed[0].cost <= weakIce() ? rezzed[0].ice : undefined;
}
