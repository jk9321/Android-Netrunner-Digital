import { CardInstance, GameState, getCardScript } from '../core';
import { boostCostOf, breakableTogether, breakBlocker, breakerScript, breakerStrength, iceScript, iceStrength, iceSubroutines, iceSubtypes, installedIcebreakers, isBioroid, isIcebreaker } from '../core/engine/ice';
import { activeIceScript } from '../core/engine/lostAbilities';
import { availableCredits, counters, stealthCredits } from '../core/engine/cardEffects';
import { damageWorth } from './damageClock';
import { modelling, pricing, withPricing } from './pricing';
import { counterSteps, counterWorth } from './counterValues';
import { isCentral, isStealthCard, runCreditKind } from './walk/runCredits';
import { fitsIce, iceFacts, meets, onceFlag, onceFree, runFactsOf } from './subroutineCosts';

/**
 * The break solver: how the Runner's breakers get past one ice (breakPlans, bestBreakPlan, breakRoom, lowerView), each
 * plan's credits and the rest it spends (planCost), and the credits a run can spend (runBudget, runStealthCredits). It
 * reads no value from runs.ts.
 */

export interface BreakPlan {
  breaker: CardInstance;
  /** Credits paid to break every subroutine in `indices`, boosts included: real credits, the only part checked against the Runner's credits. */
  credits: number;
  /**
   * What the plan costs besides credits, in credits' worth: counters spent (Lobisomem's power
   * counter, Audrey's and Hantu's virus counters), cards discarded (Audrey) and the breaker trashed (Mayfly). Priced
   * once, never compared with the credits the Runner has.
   */
  value: number;
  boostsNeeded: number;
  /** Boost with the breaker's card ability (Hantu's virus counters) instead of BOOST_BREAKER. */
  boostByAbility?: boolean;
  /** Break with the card's ability instead of BREAK_SUBROUTINE (Lobisomem on barriers, Banner). */
  breakByAbility?: boolean;
  /** Which of the card's abilities breaks, when it has another (Matryoshka's second; its first hosts a copy). */
  abilityIndex?: number;
}
/**
 * A plan whose value reads an owner (counterWorth, damageWorth), priced on its first read and kept: the walk's plans
 * (corp/hold.ts planFor) spend the plan's quantities and never read its value, and damageWorth's card (cardRate) is
 * dear on every board the walk asks (the Corp's time on hold-heavy deals). It is priced as if
 * read when the plan was made: on that board (boards are not changed after: RULE-NO-MUTATE-AFTER-LEGALITY) and in
 * that pricing frame (the asker's view of the Runner's cards: a read outside the frame would price another view). The
 * spends are the Runner's choice, so their worth reads the Runner's table as that frame's decision sees it
 * (modelling: a Corp frame's plan choice reads published.runner); the credits stay the
 * asker's.
 */
const valueOnRead = (made: Omit<BreakPlan, 'value'>, worth: () => number): BreakPlan => {
  const frame = pricing();
  let v: number | undefined;
  const runners = (): number => modelling('runner', worth);
  const read = (): number => (v ??= pricing() === frame ? runners() : withPricing(frame, runners));
  return Object.defineProperty(made, 'value', { get: read, enumerable: true }) as BreakPlan;
};
/** A break plan's whole price: its credits and the rest of what it spends, in credits' worth. */
export const planCost = (plan: BreakPlan): number => plan.credits + plan.value;
/**
 * A plan's spends are the Runner's choice, so each is priced as the Runner prices it, in every frame: a
 * counter at its step (counterSteps: the walk's end price of a spent counter, walkWorth.ts endParts), Audrey's discards at
 * damageWorth on their number (the walk's damageMark: discards and damage are one quantity, cards lost). The draw-back:
 * in a run, the Runner's own turn (damageMark's flag); with none, the plan stands for the Runner's run on its own turn
 * (the Corp co-read). On the Corp's turn the flag is inert: drawBackClicks is 0 when the Runner is not the active player
 * (effectValues.ts), so a discard reads about the flatline clock's step there (tests/rd253CountFirst).
 */
const discardDrawBack = (state: GameState): boolean => (state.activeRun ? state.activePlayer === 'runner' : true);
/**
 * Credits for `boosts` strength boosts: none cost nothing, also for a breaker that cannot boost (Slap Vandal, Umbrella:
 * boostCost Infinity, where 0 * Infinity was NaN and made the Corp's whole board value NaN, issue #47).
 */
function boostCredits(state: GameState, breaker: CardInstance, boosts: number): number {
  return boosts > 0 ? boosts * boostCostOf(state, breaker) : 0;
}
/**
 * Credits the Runner can spend on a run it is planning, on its ice: what it can spend
 * now, plus, before the run starts, the credits on cards that pay only
 * during runs (Methuselah, Touchstone), which availableCredits leaves out then: on a run on `server` (when given) not
 * a central, not those that pay only during runs on central servers (Cezve; runCreditKind's rule), and not those that
 * pay only once the run is successful (Fencer Fueno, runCreditKind's `success`: no ice is met after 6.9.5a; the access's
 * money adds them, accessCredits). Not read here (a named approximation): the bad publicity
 * fund (6.9.1b) and the money a run brings as it begins (Side Hustle; hold.ts runBegins owns it), which the walk reads.
 */
export function runBudget(state: GameState, server?: string): number {
  const now = availableCredits(state, 'runner');
  if (state.activeRun) return now;
  const rig = [...state.runner.rig.hardware, ...state.runner.rig.programs, ...state.runner.rig.resources];
  const central = server === undefined || isCentral(server);
  return now + rig.filter(c => {
    const script = getCardScript(c.cardCode);
    return script?.paysDuringRuns && (central || !script.paysDuringCentralRunsOnly) && runCreditKind(c, central) !== 'success';
  }).reduce((n, c) => n + counters(c, 'credit'), 0);
}
/**
 * Credits from stealth cards the Runner can spend on a run: during one, those that pay `card`'s stealth-only ability (the
 * engine's abilityPurpose for it, so a program's take the program-only stealth payers too: Trickster Taka, Mantle, rules
 * 1.10.4b), or with no card those that pay any stealth cost; before it starts, what its stealth cards hold.
 */
export function runStealthCredits(state: GameState, card?: CardInstance): number {
  if (state.activeRun) return stealthCredits(state, card);
  const rig = [...state.runner.rig.hardware, ...state.runner.rig.programs, ...state.runner.rig.resources];
  return rig.filter(isStealthCard).reduce((n, c) => n + counters(c, 'credit'), 0);
}
/**
 * What a break plan spends besides credits, as quantities (the hold count's walk shares them along a server;
 * their worth stays in BreakPlan.value): the counters of which card, grip cards, Mayfly's trash, a once
 * per run use, stealth credits.
 */
export interface PlanSpends {
  counters?: { cardId: string; kind: 'virus' | 'power'; n: number };
  gripCards?: number;
  /** The breaker is trashed when the run ends (Mayfly). */
  trashesBreaker?: true;
  /** A run flag the plan sets (Pressure Spike's +9, once per run). */
  oncePerRun?: string;
  /** Credits that must come from stealth cards (Corsair's strength lowering). */
  stealthCredits?: number;
  /**
   * `n` counters of the lowering cards (`cards`, rig order, pooled) spent to lower the ice before the plan
   * (Leech); only under PlanView.lowers. Apart from `counters` (the breaker's own).
   */
  lowers?: { cards: string[]; n: number };
}
/**
 * The cheapest installed icebreaker that can break the given subroutines of
 * this ice, counting strength boosts already bought this encounter: the first of
 * breakPlans' list with the least planCost, of those whose spends `fit`.
 */
export function bestBreakPlan(state: GameState, ice: CardInstance, subCount: number, fit?: (spends: PlanSpends) => boolean): BreakPlan | null {
  let best: BreakPlan | null = null;
  for (const { plan, spends } of breakPlans(state, ice, subCount)) if ((!best || planCost(plan) < planCost(best)) && (!fit || fit(spends))) best = plan;
  return best;
}
/**
 * The asker's view for breakPlans (one owner, two views: the Runner's prices and the hold count read the same plans).
 * `gripCards`: the cards the asker assumes the Runner can come to hold this turn, which bounds a plan's discards
 * (Audrey v2); left out, the grip now. The hold count's walk passes the grip's and the stack's sizes (two public counts,
 * rule 10.2.2a: no card of either is read) and checks the grip itself as it spends (Walk.usable), so a draw before the
 * run (5.2.7c) can pay for the discard.
 */
export interface PlanView {
  gripCards?: number;
  /**
   * The lowering cards (runFacts.lowerPerCounter: Leech) the asker lets a plan spend,
   * by instance id in rig order, the counters they could spend together and the strength one counter takes off. Only the
   * walk's askers pass it (hold.ts planFor, runner/walkTranslate.ts planOf): the walk carries the counters as quantities
   * and the Runner's end board prices them at counterWorth; bestBreakPlan passes none, so the live
   * prices do not move. With it, each breaker's plans are also worked out at the ice lowered by k counters, k up to the
   * counters and the breaker's shortfall, each variant kept unless another of the same breaker and kind dominates it.
   */
  lowers?: { cards: string[]; counters: number; strength: number };
  /**
   * The faceup hosted copies each copy-breaker holds (BreakerFacts.breakByHostedCopy: Matryoshka), by instance
   * id, as the asker counts them: the walk's start (a fresh turn turns them all faceup, rules 5.7.1). Left out, the board's.
   */
  copies?: Map<string, number>;
  /**
   * The plans are for a run not yet begun (the walk's next turn, or the rest of this one), so the run under way's
   * break limits (Hafrún's flag, Unsmiling Tsarevna's) are not read; left out, the board's run is.
   */
  nextRun?: true;
}
/**
 * How many of the ice's open subroutines `breaker` may break in an encounter with it in this run (the engine's
 * breakableTogether: a blocker's 0, a limit's count), or Infinity where nothing stops it breaking them all.
 */
export function breakRoom(state: GameState, ice: CardInstance, breaker: CardInstance | null): number {
  // An ice with no break limit of its own: all of them, or none while the card is stopped (breakableTogether's own
  // answer, read without listing the subroutines: this is on breakPlans' hot path). Hush only takes abilities away, so
  // the printed script answers first; breakBlocker is asked only where it can stop the card (a printed fracters-only
  // ice, a breaker's run flag, which needs a run, or a Corp card's lock on a bioroid, which holds outside a run too:
  // Trieste Model Bioroids' chosen ice, or a lockdown's that only icebreakers break, which holds until the Corp's next
  // turn begins: NEXT Activation Command, rules 3.5.1c)
  const printed = iceScript(ice);
  if (!printed?.breakRestriction || !activeIceScript(state, ice)?.breakRestriction) {
    const asked = printed?.fracterOnly || (breaker && (state.activeRun || isBioroid(ice))) || (state.corp.lockdown && !(breaker && isIcebreaker(breaker)));
    return asked && breakBlocker(state, ice, breaker) ? 0 : Infinity;
  }
  const room = breakableTogether(state, ice, breaker).length;
  const enc = state.activeRun?.encounter?.iceId === ice.instanceId ? state.activeRun.encounter : null;
  const open = enc ? enc.broken.filter(b => !b).length : iceSubroutines(state, ice).length;
  return room < open ? room : Infinity;
}
/** A copy-breaker's faceup hosted copies on the board (the engine turns a used one facedown, its `facedown` token). */
export const faceupCopies = (breaker: CardInstance): number => (breaker.hostedCards ?? []).filter(h => h.cardCode === breaker.cardCode && !h.tokens?.facedown).length;
/**
 * PlanView.lowers for a rig (in the walk's order: programs, hardware, resources) with each card's virus counters
 * as the asker counts them (the walk's start, or the board as it stands): the cards whose entry has
 * runFacts.lowerPerCounter, one strength (the first card's; Leech is the only one). Undefined with no such card.
 */
export function lowerView(rig: CardInstance[], virus: (c: CardInstance, i: number) => number): PlanView['lowers'] {
  const cards = rig.flatMap((c, i) => {
    const f = runFactsOf(c.cardCode)?.lowerPerCounter;
    return f ? [{ c, i, strength: f.strength }] : [];
  });
  if (!cards.length) return undefined;
  const strength = cards[0].strength;
  const same = cards.filter(x => x.strength === strength);
  return { cards: same.map(x => x.c.instanceId), counters: same.reduce((n, x) => n + virus(x.c, x.i), 0), strength };
}
/**
 * Every installed icebreaker's plan for breaking `subCount` subroutines of this ice (one per breaker, two for Pressure
 * Spike at threat 4: its +9 and its plain boosts), in rig order, each with what it spends besides credits. The owner of
 * "cost to get past one ice" by breaker; bestBreakPlan reads it (the walk picks among the plans,
 * as one plan per ice can spend a counter the ice further in needs).
 */
export function breakPlans(state: GameState, ice: CardInstance, subCount: number, view: PlanView = {}): { plan: BreakPlan; spends: PlanSpends }[] {
  if (subCount === 0) return [];
  const types = iceSubtypes(ice, state);
  const iceStr = iceStrength(state, ice);
  const plans: { plan: BreakPlan; spends: PlanSpends }[] = [];
  const low = view.lowers;
  // The engine's break limits for an encounter with this ice in this run (breakableTogether: Hafrún's, Unsmiling
  // Tsarevna's, Hammer's), read ahead of the encounter; a run not yet begun has none of this run's
  const limits = view.nextRun && state.activeRun ? { ...state, activeRun: null } : state;
  for (const breaker of installedIcebreakers(state)) {
    // Banner's use breaks nothing (its subroutines cannot end the run), so no break limit applies to it
    if (subCount > breakRoom(limits, ice, breaker) && !runFactsOf(breaker.cardCode)?.breaker?.noEndRun) continue;
    const base = plansAt(state, ice, breaker, types, iceStr, subCount, view);
    const per = low && low.counters > 0 && low.strength > 0 ? low.strength : 0;
    const most = per ? Math.min(low!.counters, Math.ceil((iceStr - breakerStrength(state, breaker)) / per)) : 0;
    if (most <= 0) {
      plans.push(...base);
      continue;
    }
    // The variants at the ice lowered by k counters, kept unless dominated within their kind
    const all = base.map(p => ({ ...p, k: 0 }));
    for (let k = 1; k <= most; k++) {
      for (const p of plansAt(state, ice, breaker, types, iceStr - k * per, subCount, view)) all.push({ plan: p.plan, spends: { ...p.spends, lowers: { cards: low!.cards, n: k } }, k });
    }
    for (const v of all) if (v.k === 0 || !all.some(u => u !== v && dominates(u, v))) plans.push({ plan: v.plan, spends: v.spends });
  }
  // Gold Farmer: the credits lost for each printed subroutine broken (the plans break printed ones: plannedSubroutines'
  // gains come after them and are left to the ice's own facts)
  const loses = iceFacts(state, ice)?.breakLoses;
  return loses ? plans.map(p => ({ plan: { ...p.plan, credits: p.plan.credits + loses * Math.min(subCount, iceScript(ice)?.subroutines.length ?? subCount) }, spends: p.spends })) : plans;
}
/** A plan's spends besides the lowering, compared one by one (every one, Pressure Spike's once-per-run too). */
const planSpendList = (p: { plan: BreakPlan; spends: PlanSpends }): number[] => [
  p.plan.credits,
  p.spends.counters?.n ?? 0,
  p.spends.gripCards ?? 0,
  p.spends.stealthCredits ?? 0,
  p.spends.oncePerRun ? 1 : 0,
  p.spends.trashesBreaker ? 1 : 0,
];
/** `u` dominates `v`: the same kind (the branch: Pressure Spike's +9 or not), no worse in any spend nor in the lowering, and not the same. */
function dominates(u: { plan: BreakPlan; spends: PlanSpends; k: number }, v: { plan: BreakPlan; spends: PlanSpends; k: number }): boolean {
  if (!!u.spends.oncePerRun !== !!v.spends.oncePerRun || u.k > v.k) return false;
  const a = planSpendList(u);
  const b = planSpendList(v);
  return a.every((x, i) => x <= b[i]) && (u.k < v.k || a.some((x, i) => x < b[i]));
}
/** One breaker's plans for this ice at strength `iceStr` (breakPlans' branches, in their order; the ice lowered or not). */
function plansAt(state: GameState, ice: CardInstance, breaker: CardInstance, types: string[], iceStr: number, subCount: number, view: PlanView): { plan: BreakPlan; spends: PlanSpends }[] {
  const plans: { plan: BreakPlan; spends: PlanSpends }[] = [];
  const script = breakerScript(breaker);
  const strength = breakerStrength(state, breaker);
  // The breaker's own ways (its entry's runFacts.breaker): the branch order is part of the plan
  const facts = runFactsOf(breaker.cardCode)?.breaker;
  // Banner (no break ability): 2 credits and a barrier's subroutines can't end the run; only for barriers whose every subroutine just ends the run
  if (facts?.noEndRun) {
    if (strength >= iceStr && fitsIce(state, ice, facts.noEndRun.fits, types)) {
      plans.push({ plan: { breaker, credits: facts.noEndRun.credits, value: 0, boostsNeeded: 0, breakByAbility: true }, spends: {} });
    }
    return plans;
  }
  // Lobisomem on a barrier: X credits and a power counter break X subroutines (rules: its second interface ability)
  const byCounter = facts?.breakByCounter;
  if (byCounter?.creditsPerSubroutine !== undefined && script && fitsIce(state, ice, byCounter.fits, types) && counters(breaker, byCounter.kind) > 0) {
    const boosts = Math.max(0, Math.ceil((iceStr - strength) / Math.max(1, script.boostAmount(state, breaker))));
    const credits = boostCredits(state, breaker, boosts) + subCount * byCounter.creditsPerSubroutine;
    const plan = valueOnRead({ breaker, credits, boostsNeeded: boosts, breakByAbility: true }, () => counterWorth(state, breaker, byCounter.kind));
    plans.push({ plan, spends: { counters: { cardId: breaker.instanceId, kind: byCounter.kind, n: 1 } } });
    return plans;
  }
  // Penrose: a second subtype it interfaces with now (alsoBreaks: barriers the turn it was installed)
  if (!script || (script.breaks !== 'any' && !types.includes(script.breaks) && !types.includes(script.alsoBreaks?.(state, breaker) ?? ''))) return plans;
  // Matryoshka: X credits and a faceup hosted copy turned facedown break X subroutines, any X of them (the copy
  // a spend the walk carries in the card's power slot, priced 0: it turns faceup next turn); its +1 strength for 1 credit
  const byCopy = facts?.breakByHostedCopy;
  if (byCopy) {
    if ((view.copies?.get(breaker.instanceId) ?? faceupCopies(breaker)) < 1) return plans;
    const amount = script.boostAmount(state, breaker);
    if (strength < iceStr && amount <= 0) return plans;
    const boosts = Math.max(0, Math.ceil((iceStr - strength) / Math.max(amount, 1)));
    const credits = boostCredits(state, breaker, boosts) + subCount * byCopy.creditsPerSubroutine;
    plans.push({ plan: { breaker, credits, value: 0, boostsNeeded: boosts, breakByAbility: true, abilityIndex: byCopy.abilityIndex }, spends: { counters: { cardId: breaker.instanceId, kind: 'power', n: 1 } } });
    return plans;
  }
  // A breaker whose breaks are a card ability its entry does not state (breakMax 0): no plan (a ceil over 0 made every
  // plan NaN)
  if (script.breakMax <= 0) return plans;
  // (Semak-samun's fracters only, Hafrún's flag and the ice's own limits: breakableTogether in breakPlans)
  if (script.canInterface?.(state, breaker, ice)) return plans; // Slap Vandal, Living Mural, Umbrella
  // Slap Vandal: "Interface -> 1 credit: Break 1 subroutine on host ice. Use this ability only once per encounter." One
  // subroutine is all it breaks; a plan for more is another breaker's (the Runner tanks the rest, iceCreditNeed BLOCKs)
  if (facts?.breaksPerEncounter !== undefined && subCount > facts.breaksPerEncounter) return plans;
  if (byCounter && byCounter.creditsPerSubroutine === undefined) {
    // Audrey v2: a virus counter breaks up to 2; a card from the grip is +3 strength. Revolver: a power counter breaks 1;
    // its boost is the script's, in credits
    const uses = Math.ceil(subCount / script.breakMax);
    // An entry with no per-card boost raises its strength by its script's credit boost, or not at all (no
    // assertion: the plan is left out)
    const perCard = facts?.boostPerGripCard?.strength;
    const amount = perCard ? 0 : script.boostAmount(state, breaker);
    const boosts = iceStr <= strength ? 0 : perCard ? Math.ceil((iceStr - strength) / perCard) : amount > 0 ? Math.ceil((iceStr - strength) / amount) : Infinity;
    const discards = perCard ? boosts : 0;
    if (uses > counters(breaker, byCounter.kind) || discards > (view.gripCards ?? state.runner.grip.length)) return plans;
    // Counters and discards (or the script's boost credits)
    const plan = valueOnRead({ breaker, credits: perCard ? 0 : boostCredits(state, breaker, boosts), boostsNeeded: boosts }, () => counterSteps(state, breaker, byCounter.kind, counters(breaker, byCounter.kind) - uses, uses) + (discards > 0 ? damageWorth(state, discards, discardDrawBack(state), undefined, true) : 0));
    plans.push({ plan, spends: { counters: { cardId: breaker.instanceId, kind: byCounter.kind, n: uses }, gripCards: discards } });
    return plans;
  }
  const boostOnce = facts?.boostOnce;
  if (boostOnce && strength < iceStr && meets(state, boostOnce.when) && onceFree(state, breaker, boostOnce.once)) {
    // Pressure Spike at threat 4: +9 for 2 credits once a run (then on to its plain plan below: no continue)
    const boosts = Math.ceil((iceStr - strength) / boostOnce.strength);
    if (boosts === 1) {
      const credits = boostOnce.credits + Math.ceil(subCount / script.breakMax) * script.breakCost(state, breaker);
      plans.push({ plan: { breaker, credits, value: 0, boostsNeeded: 1, boostByAbility: true }, spends: { oncePerRun: onceFlag(boostOnce.once.flag, breaker) } });
    }
  }
  const perCounter = facts?.boostPerCounter;
  if (perCounter) {
    // Hantu, Propeller: boosts by spending hosted counters (+2 each), not credits
    const boosts = Math.max(0, Math.ceil((iceStr - strength) / perCounter.strength));
    if (boosts > counters(breaker, perCounter.kind)) return plans;
    // Its boosts spend counters (each at counterWorth), its breaks credits. The boost is a card ability (USE_ABILITY:
    // Hantu) unless the engine script boosts by a hosted counter itself (boostCounter: Propeller, played as BOOST_BREAKER)
    const credits = Math.ceil(subCount / script.breakMax) * script.breakCost(state, breaker);
    const byAbility = !script.boostCounter;
    const plan = valueOnRead({ breaker, credits, boostsNeeded: boosts, ...(byAbility && { boostByAbility: true }) }, () => (boosts > 0 ? boosts * counterWorth(state, breaker, perCounter.kind) : 0));
    plans.push({ plan, spends: { counters: { cardId: breaker.instanceId, kind: perCounter.kind, n: boosts } } });
    return plans;
  }
  const ownBoost = facts?.boostByOwnAbility;
  if (ownBoost) {
    // Hyperbaric: its own ability buys strength (2 credits a power counter, +1 each, kept), its breaks credits
    const boosts = Math.max(0, Math.ceil((iceStr - strength) / ownBoost.strength));
    const credits = boosts * ownBoost.credits + Math.ceil(subCount / script.breakMax) * script.breakCost(state, breaker);
    plans.push({ plan: { breaker, credits, value: 0, boostsNeeded: boosts, boostByAbility: true }, spends: {} });
    return plans;
  }
  if (facts?.lowerPerStealthCredit) {
    // Corsair: -3 strength on the barrier per stealth credit (its own ability), then 1 credit a subroutine
    const lowers = Math.max(0, Math.ceil((iceStr - strength) / facts.lowerPerStealthCredit.strength));
    if (lowers > runStealthCredits(state, breaker)) return plans;
    const credits = lowers + Math.ceil(subCount / script.breakMax) * script.breakCost(state, breaker);
    plans.push({ plan: { breaker, credits, value: 0, boostsNeeded: lowers, boostByAbility: true }, spends: { stealthCredits: lowers } });
    return plans;
  }
  const amount = script.boostAmount(state, breaker);
  if (strength < iceStr && amount <= 0) return plans;
  const boostsNeeded = Math.max(0, Math.ceil((iceStr - strength) / Math.max(amount, 1)));
  const boost = boostCredits(state, breaker, boostsNeeded);
  // Afterimage, Penrose: strength bought only with stealth credits (boostStealthOnly), a spend the walk shares
  if (script.boostStealthOnly && boost > runStealthCredits(state, breaker)) return plans;
  const credits = boost + breakCredits(state, script, breaker, subCount);
  const value = facts?.trashedWhenRunEnds ? 2 : 0; // Mayfly is trashed after the run (2: a price; a named split until the known card is priced)
  const spends: PlanSpends = { ...(facts?.trashedWhenRunEnds && { trashesBreaker: true as const }), ...(script.boostStealthOnly && boost > 0 && { stealthCredits: boost }) };
  plans.push({ plan: { breaker, credits, value, boostsNeeded }, spends });
  return plans;
}
/**
 * Credits a breaker's break abilities take for `subCount` subroutines: its printed ability's uses, or its cheaper second
 * ability where the script offers one now (altBreak: Euler's 0 the turn it is installed, Odore's 0 with 3 virtual
 * resources), whichever costs less.
 */
function breakCredits(state: GameState, script: NonNullable<ReturnType<typeof breakerScript>>, breaker: CardInstance, subCount: number): number {
  const printed = Math.ceil(subCount / script.breakMax) * script.breakCost(state, breaker);
  const alt = script.altBreak?.(state, breaker);
  return alt && alt.max > 0 ? Math.min(printed, Math.ceil(subCount / alt.max) * alt.cost) : printed;
}
