import { CardInstance, GameState, activePrompt, cardDef, findCardAnywhere, getCardDefinition, getCardScript, locateCorpCard, type RdKnownCard } from '../core';
import { runDestination } from '../core/engine/priority';
import type { PromptChoice } from '../core/types/prompts';
import { boostCostOf, breakableTogether, breakBlocker, breakerScript, breakerStrength, iceScript, iceStrength, iceSubroutines, iceSubtypes, installedIcebreakers, isBioroid, isIcebreaker, encounteredIce } from '../core/engine/ice';
import { activeIceScript } from '../core/engine/lostAbilities';
import { RunFlag, runFlagOf } from '../core/engine/flags';
import { availableCredits, counters, stealthCredits, trashCost } from '../core/engine/cardEffects';
import { STEAL_COST_STEP, additionalRunCost, cannotStealOrTrash, stealCost } from '../core/engine/actions/run';
import { certainInArchives, findInstalledCorpCard, forgetInHand, hiddenFromRunner, iceAtPosition, isAdvanceable, isAdvanceableCode, runnerRootKinds, seenInHand, sureInHand } from '../core/engine/helpers';
import { rdOddsMarks } from '../core/engine/rdKnowledge';
import { firstsThisTurn } from '../core/engine/triggers';
import { HiddenPool, anyPlacerSeen, archivesAgendaShare, hqMix, onePool, poolAgendas, poolIce, poolTraps, rootAgendaBelief, rootAgendaChance, rootCounts, sureHqCodes, zoneAgendaOdds } from './hiddenPool';
import { advancesFrom, corpNextTurn } from './nextTurnMoney';
import { averagedCardValue, corpCardValue } from './evaluate';
import { AccessZone, accessDamage, accessHit, agendaOdds, coreStep, counterWorthOf, damageWorth, flatlineOdds, lifeGrip, placedBeforeAccess, runnerEffect, stealDamage } from './effectValues';
import { heldWorth } from './handValues';
import { cardRate, clickRate, flatlineWorth, memo, pointValue, progress, stealWinWorth, stealWins } from './valueModel';
import { modelling, P, plan, pricing, withPricing } from './pricing';
import { CARDS, abilityBreachOf, arrangeInsteadOf, breachAccessOf, countersOneUsePlaces, stolenPointsOf } from './cards';
import { counterWorth, countersWorth } from './counterValues';
import type { AccessToll, BoardWhen, FirstIceBypass, RedirectFacts, UseCost } from './cards/types';
import { serverApproachTolls } from './walk/tolls';
import { isCentral, isStealthCard, runCreditKind, successCredits } from './walk/runCredits';
import { K } from './params';
import { approachFacts, BLOCK, BLOCKED, botulusBreaks, cheaper, clickBreaks, creditCost, encounterSubs, fitsIce, iceFacts, type IcePrice, meets, onceFlag, onceFree, payOrTank, plannedSubroutines, rigCardTrashCost, runClick, runFactsOf, selfBreakCredits, spendCost, subroutineBlocks, tagCost, tankDamage, tankOf, total } from './subroutineCosts';

/**
 * What the Runner AI knows about runs. It only reads public information:
 * rezzed ice, rezzed cards and advancement counters. Unrezzed ice and
 * unrezzed root cards are guesses.
 */

export interface BreakPlan {
  breaker: CardInstance;
  /** Credits paid to break every subroutine in `indices`, boosts included: real credits, the only part checked against the Runner's credits. */
  credits: number;
  /**
   * What the plan costs besides credits, in credits' worth (RUNNER-BUDGET-UNITS): counters spent (Lobisomem's power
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
 * dear on every board the walk asks (co-read C3: the Corp's time on hold-heavy deals). It is priced as if
 * read when the plan was made: on that board (boards are not changed after: RULE-NO-MUTATE-AFTER-LEGALITY) and in
 * that pricing frame (the asker's view of the Runner's cards: a read outside the frame would price another view). The
 * spends are the Runner's choice (R-253 C1), so their worth reads the Runner's table as that frame's decision sees it
 * (modelling: a Corp frame's plan choice reads published.runner, learned round 1 part 1 review R1); the credits stay the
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
 * A plan's spends are the Runner's choice, so each is priced as the Runner prices it, in every frame (brief rev 2
 * C1): a counter at counterWorth (the walk's end price of a spent counter, walkWorth.ts endParts), Audrey's discards at
 * damageWorth on their number (the walk's damageMark: discards and damage are one quantity, cards lost). The draw-back:
 * in a run, the Runner's own turn (damageMark's flag); with none, the plan stands for the Runner's run on its own turn
 * (the Corp co-read). On the Corp's turn the flag is inert: drawBackClicks is 0 when the Runner is not the active player
 * (effectValues.ts), so a discard reads about the flatline clock's step there (tests/rd253CountFirst, C1 follow-up 1).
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
 * breakPlans' list with the least planCost.
 */
export function bestBreakPlan(state: GameState, ice: CardInstance, subCount: number): BreakPlan | null {
  let best: BreakPlan | null = null;
  for (const { plan } of breakPlans(state, ice, subCount)) if (!best || planCost(plan) < planCost(best)) best = plan;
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
const faceupCopies = (breaker: CardInstance): number => (breaker.hostedCards ?? []).filter(h => h.cardCode === breaker.cardCode && !h.tokens?.facedown).length;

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
    const plan = valueOnRead({ breaker, credits: perCard ? 0 : boostCredits(state, breaker, boosts), boostsNeeded: boosts }, () => uses * counterWorth(state, breaker, byCounter.kind) + (discards > 0 ? damageWorth(state, discards, discardDrawBack(state), undefined, true) : 0));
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
  const value = facts?.trashedWhenRunEnds ? 2 : 0; // Mayfly is trashed after the run (2: a price; a named split until R-257 prices the known card, R-253 item 4)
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

/**
 * The one "can the Corp rez it" read for a card the Corp has not rezzed, as the Runner's prices and the Corp's steal odds
 * ask it: the Corp's credits (and `income` it gains first) cover `cost`. An unknown ice's default is the measured
 * rich/broke split (K.unknownIceRichAt: the odds re-count measured the pass rates there, effectValues.ts ICE_PASS). Readers
 * whose number differs on purpose pass it in: a known card's own rez cost (unrezzedDamageRisk's pool cards, an Archives
 * grid the Runner knows, the Corp's ice in HQ for digValue), the walk's "the least it can pay" (corpCanRez: 1 + rezTax).
 * The credit slide's broke point (valueModel.ts K.brokeCredits) is not this read: a learned point on a slope, for both sides.
 */
export const corpRezzes = (state: GameState, cost: number = P(K.unknownIceRichAt), income = 0): boolean => state.corp.credits + income >= cost;

export function icePrice(state: GameState, ice: CardInstance): IcePrice {
  // Unrezzed: a guess at the credits it will take (rezzed on approach, 6.9.2c); its damage risk is the run's (unrezzedDamageRisk)
  if (!ice.isRezzed) return { credits: corpRezzes(state) ? P(K.unknownIceCreditsRich) : P(K.unknownIceCreditsBroke), value: 0 };
  const plain = plainIcePrice(state, ice);
  const physarum = physarumCost(state, ice);
  return physarum !== undefined ? cheaper(plain, { credits: physarum, value: 0 }) : plain;
}

/**
 * The ice cards of the Corp's decklist the Runner has not seen: HQ, R&D, facedown Archives and the installed ice it
 * doesn't know (no hand or order read; rule 10.2.2a). The pool an unknown facedown ice is drawn from, read by
 * unrezzedDamageRisk and by a trojan's facedown host (counterValues.ts trojanHostWorth).
 */
export function unseenIcePool(state: GameState): CardInstance[] {
  return poolIce(onePool(state, 'runner'));
}

/**
 * The damage an unrezzed ice may do: each ice still unseen in the Corp's decklist (HQ, R&D, facedown Archives and
 * installed ice the Runner hasn't seen; no hand or order read), as if it were this one rezzed on approach (6.9.2c) by a
 * Corp that can pay its rez cost, does the damage its subroutines let through in order (tankDamage) when the Runner
 * can't pay to break them; priced by damageWorth at the grip, averaged over the pool. Rules 9.8.7b, 10.4.4. Replaces
 * the 0 the flat guess gave (RUNNER-UNREZZED-FLAT: Karunā's 2 net on 1 card, Empiricist and Doomscroll on 2). Read by
 * the Runner's run prices (runRestWorth, and unknownIcePrice for the walk's outside price and the Corp's steal gate), not by
 * icePrice, which the Corp's own ice valuations also read.
 * Priced once per state: the first unrezzed ice asked about stands for the position (strength bonuses by server aside).
 */
export function unrezzedDamageRisk(state: GameState, ice: CardInstance): number {
  const damages = memo(state, 'unrezzedIceDamage', () => {
    const pool = unseenIcePool(state);
    const byCode = new Map<string, number>();
    return pool.map(c => {
      const known = byCode.get(c.cardCode);
      if (known !== undefined) return known;
      // its own id: the subroutine and strength caches are keyed by instance, and this card is not the installed one
      const as: CardInstance = { ...ice, instanceId: `${ice.instanceId}~${c.cardCode}`, cardCode: c.cardCode, isRezzed: true };
      const subs = plannedSubroutines(state, as).map((sub, i) => ({ label: sub.label, i }));
      const plan = bestBreakPlan(state, as, subs.length);
      const rezzable = corpRezzes(state, getCardDefinition(c.cardCode).cost ?? 0);
      const damage = !rezzable || (plan && plan.credits <= state.runner.credits) ? 0 : tankDamage(state, subs).damage;
      byCode.set(c.cardCode, damage);
      return damage;
    });
  });
  if (damages.length === 0) return 0;
  return damages.reduce((n, d) => n + (d > 0 ? damageWorth(state, d, false, undefined, true) : 0), 0) / damages.length;
}

/**
 * The Runner's price of an unknown unrezzed ice: icePrice's credit guess, and in its value the run's damage risk
 * (unrezzedDamageRisk). Read by the walk's outside price (walkWorth.ts outsidePrice) and the Corp's stealOdds gate
 * (effectValues.ts seenWayIn, the Runner's view).
 */
export function unknownIcePrice(state: GameState, ice: CardInstance): IcePrice {
  const price = icePrice(state, ice);
  return { credits: price.credits, value: price.value + unrezzedDamageRisk(state, ice) };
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
  // Botulus breaks the worst subroutines for free; the rest are tanked or broken
  const { kept, funhouse } = encounterSubs(state, ice);
  const subs = kept.map(p => p.cost);
  if (subs.length === 0) return { credits: 0, value: funhouse };
  const tank = tankOf(state, kept, funhouse);
  const ways = breakWays(state, ice, subs.length, funhouse);
  const plan = ways.some(w => w.plan);
  const noDamage = ways.map((w): IcePrice => ({ credits: w.credits, value: w.value })).reduce(cheaper, BLOCKED);
  // Under a break limit, part broken and the rest let through is a tank of the rest (its damage the rest's)
  const through = plan ? tank : cheaper(tank, limitedBreak(state, ice, kept, funhouse));
  const best = cheaper(through, noDamage);
  return best === through && (through.damage ?? 0) > 0 && total(noDamage) < BLOCK ? { ...through, noDamage } : best;
}

/**
 * The way past an ice whose break limit (breakableTogether: Unsmiling Tsarevna's 1, Hammer's 1 but for killers)
 * stops every breaker short of all of `kept` (dearest first): the dearest the best breaker may break, broken, and the rest
 * let through at their subroutine price, in printed order (tankDamage; BLOCK where one ends the run or the damage is more
 * than the grip). BLOCKED where no limit is the reason (no breaker at all, or one that breaks none).
 */
function limitedBreak(state: GameState, ice: CardInstance, kept: { cost: number; label: string; i: number }[], funhouse: number): IcePrice {
  const room = Math.max(0, ...installedIcebreakers(state).map(b => breakRoom(state, ice, b)));
  if (room <= 0 || room >= kept.length) return BLOCKED;
  const plan = bestBreakPlan(state, ice, room);
  if (!plan) return BLOCKED;
  const rest = kept.slice(room);
  const value = rest.reduce((n, p) => n + p.cost, 0);
  const { damage, lethal, tagEnd } = tankDamage(state, rest);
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
 * Credits to keep for the rezzed ice the Runner still has to pass further
 * in on this run, from the position it is at now (BLOCK: some of it can't
 * be got past). Breaker boosts bought for the current encounter don't
 * carry over, so the ice ahead is costed without them.
 */
export function creditsAhead(state: GameState): number {
  const run = state.activeRun;
  const server = run ? state.corp.servers[run.server] : undefined;
  if (!run || !server || run.icePosition === null) return 0;
  const ice = iceCreditsAhead(state);
  // Manegarm Skunkworks: 5 credits on approach unless the clicks cover it. R-211: the server the run will
  // approach (runDestination: HQ's tolls on a Maintenance Access run, not Archives', 6.9.4g)
  // A toll is paid from what is left once the ice is paid for (runBudget, 1.16.1: a cost that can't be paid in full is not
  // paid); one the Runner can pay neither way ends the run there, so the ice ahead can't be got past
  const approach = approachCost(state, runDestination(run), state.runner.clicks - bioroidClicks(state, server.ice.slice(0, run.icePosition)), runBudget(state) - ice, true);
  return approach ? ice + approach.credits : BLOCK;
}

/** creditsAhead without the server's approach costs: just the rezzed ice further in. */
export function iceCreditsAhead(state: GameState): number {
  const run = state.activeRun;
  const server = run ? state.corp.servers[run.server] : undefined;
  if (!run || !server || run.icePosition === null) return 0;
  const outside: GameState = { ...state, activeRun: { ...run, encounter: null } };
  const inner = server.ice.slice(0, run.icePosition);
  const skip = bypassesAhead(outside, inner, !!run.encounter);
  return inner.reduce((sum, ice) => sum + (ice.isRezzed && !skip.has(ice.instanceId) ? iceCreditNeed(outside, ice) : 0), 0);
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
 * run a rig card begins at turn start, a planned run event's: R-237, R-158), by the two fields that declare the uses.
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
 * serverApproachTolls, R-139: `thisRun`, the run under way, drops a toll already paid), as the clicks and credits of each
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
 * CLICK, in every frame (R-253 item 5, R-D ruling rev 3). Not runClick: its worth reads the grip's cards, whose run
 * worths read this price (a value loop, met by guardLoop on a Corp-frame board, tests/rd253CountFirst), and in the
 * Corp's frame it reads the grip's cards (a dealt guess in play, corpDecisionView; RULE-HIDDEN-INFO). The flat click where clickPrice owns, in the Runner's
 * own frame, is tracker R-256. A cost that can't be paid in full can't be used (rule 1.16.1): on the Runner's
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
 * The run-ending subroutines of an ice not yet broken (`broken`), less those Botulus breaks for free: the subroutines
 * iceCreditNeed and bioroidClicks must break (the price rules' own condition, subroutineBlocks).
 */
function runEndingSubs(state: GameState, ice: CardInstance, broken: boolean[] = []): number {
  const subs = plannedSubroutines(state, ice);
  return Math.max(0, subs.filter((s, i) => !broken[i] && subroutineBlocks(state, s.label, ice)).length - botulusBreaks(state, ice));
}

/** Cards the Runner has already accessed (instance id -> card code), so it doesn't keep checking them. */
export type RunnerMemory = Map<string, string>;

/** Corp assets that punish the Runner for accessing or leaving them (the cards an empty-looking remote bluffs with). */
export function isTrap(code: string): boolean {
  const def = getCardDefinition(code);
  return def.type_code === 'asset' && /ambush|hostile/i.test(def.keywords ?? '') && !runFactsOf(code)?.hostileNotTrap; // Idiosyncresis isn't sprung by access
}

/**
 * A trap that springs when the Runner accesses it (Urtica Cipher, Byte!, Esca), not one that fires on the Corp's turn
 * (Clearinghouse): once seen, never worth coming back to access.
 */
export const accessTrap = (code: string): boolean => isTrap(code) && /when the runner accesses this/i.test(getCardDefinition(code).stripped_text ?? '');

/**
 * How likely an unknown installed Corp card is a trap rather than an
 * agenda, counted from the Corp's decklist: the traps still unaccounted for
 * against the traps and agendas still unaccounted for. Unaccounted for
 * means in HQ, R&D, facedown in Archives or installed facedown, and not
 * known to the Runner: a card seen in a hidden zone counts by the marks while
 * it is surely still there, an installed one by what the Runner saw of it.
 */
export function trapOdds(state: GameState): number {
  const { traps, agendas } = unseenTraps(state);
  return traps.length + agendas > 0 ? traps.length / (traps.length + agendas) : 0;
}

/**
 * The traps that spring on access (accessTrap; codes) and agendas (count) still unaccounted for, as trapOdds counts them: the Runner's hidden-card pool
 * (hiddenPool.ts: the decklist less what is public or surely known by the engine's marks; an installed card
 * the Runner accessed is known by its runnerKnows mark, run.ts, so the Runner AI's own map adds nothing).
 */
const unseenTraps = (state: GameState): { traps: string[]; agendas: number } => poolTraps(onePool(state, 'runner'), accessTrap);

/**
 * What accessing an unknown installed card costs the Runner if it is a trap: the cost of each trap still unseen in the
 * decklist (trapCost: its access damage, tags and credits lost), averaged. With advancement counters on it, only the traps
 * that can be advanced fit. Rules 10.4.4 (more damage than the grip flatlines). Replaces the flat 2 + advancements guess
 * (Byte! does 3, ai-runner-fixes round 2).
 */
export function trapHit(state: GameState, advancements: number, grip: number, purse?: BreachPurse, placed = 0): number {
  const pool = fittingTraps(state, advancements);
  if (pool.length === 0) return 0;
  return pool.reduce((n, c) => n + trapCost(state, c, advancements + (placed > 0 && isAdvanceableCode(c) ? placed : 0), 'remote', grip, purse), 0) / pool.length;
}

/**
 * The one price of what accessing a card does to the Runner (accessHit: card text, the zone it is accessed in): the
 * damage by damageWorth at the grip at the access, a tag by accessTag on the walk's purse (tagCost without one, as BANGUN's
 * tag), credits lost on the purse's pool (the engine's loseCredits takes them from the pool only) on the credit slide.
 * Damage over the grip flatlines (10.4.4): then the game's end is the whole price. Read by trapHit (an unknown remote root
 * card), centralTraps (HQ and R&D) and serverWorth's rezzed root cards (Angelique Garza Correa).
 */
function trapCost(state: GameState, code: string, advancements: number, zone: AccessZone, grip: number, purse?: BreachPurse): number {
  const hit = accessHit(state, code, advancements, zone);
  if (hit.damage === 0 && hit.tags === 0 && hit.credits === 0) return 0;
  const damage = hit.damage > 0 ? damageWorth(state, hit.damage, false, grip, true) : 0;
  if (hit.damage > grip) return damage;
  const tags = hit.tags > 0 ? hit.tags * (purse ? accessTag(state, purse, purse.pool) : tagCost(state)) : 0;
  const credits = hit.credits > 0 ? (purse ? creditCost(spentBoard(state, purse), Math.min(hit.credits, purse.pool)) : creditCost(state, Math.min(hit.credits, state.runner.credits))) : 0;
  return damage + tags + credits;
}

/**
 * What one access in HQ or R&D costs the Runner in traps, worked out once per serverWorth call.
 * `unseen`: an access to a place the Runner knows nothing of: each trap still unaccounted for (unseenTraps, the same hidden
 * pool as the agenda odds) that springs in the zone, at its cost (trapCost), over the unseen count agendaOdds divides by,
 * so the agenda share and the trap share of one access come from one pool (a trap that does nothing in the zone, Urtica
 * in a central, still counts in that pool, at 0). Deck-aware (as the remote root's trap share). `known`: a card the Runner knows is there (an R&D mark, a sure HQ trap), at
 * its own cost, as a remembered remote trap is. `hq`: one random HQ access, the sure traps at their share of the hand and the
 * rest at the unseen price, as hqAgendaOdds counts agendas (hqKnown; the sure traps are inside its sure non-agendas, so
 * they are not counted twice). Named approximations: under a breach a trap already accessed is
 * still in the sure part, priced on the whole hand; an R&D share whose card may have left is priced by its mark and is
 * also in the pool; each access is priced on the same Corp credits and grip, so a second Byte! is charged as if the
 * Corp could pay 4 again and as if the first had not cut the grip.
 */
interface CentralTraps {
  unseen: number;
  known: (code: string) => number;
  hq: () => number;
}

function centralTraps(state: GameState, zone: 'hq' | 'rd', grip: number, purse?: BreachPurse): CentralTraps {
  const costs = new Map<string, number>();
  const known = (code: string): number => {
    let c = costs.get(code);
    if (c === undefined) costs.set(code, (c = isTrap(code) ? trapCost(state, code, 0, zone, grip, purse) : 0));
    return c;
  };
  const { unseen: count } = agendaOdds(state);
  const unseen = count > 0 ? unseenTraps(state).traps.reduce((n, c) => n + known(c), 0) / count : 0;
  const hq = (): number => hqMix(state, () => sureHqTraps(state).reduce((n, c) => n + known(c), 0), rest => rest * unseen);
  return { unseen, known, hq };
}

/**
 * The traps the Runner surely knows are in HQ, by code: sureInHand's count of the seen ones, the least damaging in HQ first
 * (the sure part prices the mildest copy, a worse one stays in the shared pool). Read by the HQ access price
 * (centralTraps). The pool (hiddenPool.ts sureHqCodes) takes the sure HQ cards out by class, in seen order; where the two
 * pick different seen traps of one class, a trap can be in both (named approximation).
 */
const sureHqTraps = (state: GameState): string[] =>
  seenInHand(state, 'corp')
    .map(e => e.code)
    .filter(isTrap)
    .sort((a, b) => accessDamage(state, a, 0, 'hq') - accessDamage(state, b, 0, 'hq'))
    .slice(0, sureInHand(state, 'corp', isTrap));

const fittingTraps = (state: GameState, advancements: number): string[] =>
  unseenTraps(state).traps.filter(c => advancements === 0 || isAdvanceableCode(c));


/**
 * Run scoring in the model's units (Jeff's rule): stealing p points is
 * worth what they add to the Runner's score on the point clock, plus a share
 * of what they would have added to the Corp's (an agenda stolen is one the
 * Corp doesn't score). The share is larger in a remote, where the Corp is
 * about to score it. The shares: the entries denyRemote and denyCentral. `taken`: the points the steal adds to the
 * Runner's score now (stolenPointsOf: Project Vacheron's 0), `points` the printed ones the Corp is denied.
 */

function stealWorth(state: GameState, points: number, deny: number, taken = points): number {
  if (stealWins(state, taken)) return stealWinWorth(state, 'runner');
  const runnerAt = progress(state, 'runner');
  const corpAt = progress(state, 'corp');
  const runner = pointValue(runnerAt + taken) - pointValue(runnerAt);
  const corp = pointValue(corpAt + points) - pointValue(corpAt);
  return runner + deny * corp;
}

/** One steal of a set (stealSet): the card, whether it wins, its worth (stealWorth, or the winning one's marginal worth) and its net through the steal's owner (accessSteal). */
export interface StealStep { card: CardInstance; wins: boolean; worth: number; net: number }
/** A steal set's answer: `taken` the points, `purse` and `grip` what its steps leave, `value` the nets' sum. */
export interface StealSet { won: boolean; taken: number; steps: StealStep[]; purse: BreachPurse; grip: number; flatlined: boolean; value: number }
/** Known agendas stealSet searches the orders of (5: 326 ordered picks); over it, the caller's order only. */
const STEAL_SET_SEARCH = 5;

/**
 * The one owner of the steals of one breach as a set,
 * read by Archives (serverWorth) and by the Corp's certainWin. Each step reads the tax on the purse and the grip the steps
 * before it left (1.16.10: the additional costs paid to steal; 10.4.4: "when stolen" damage past the grip flatlines before
 * the next access). The steal that reaches 7 wins (10.3.1c) before its own damage resolves (10.3.1a), at its marginal worth
 * (the game less the set before it); no step after it is taken. `won`: SOME order wins (7.3.2: the Runner picks the order;
 * 1.16.10a: it may decline a payable cost), searched depth-first from the caller's order for up to STEAL_SET_SEARCH
 * cards. With no win, the caller's order: each step taken if forced (1.17.3d) or worth its tax and damage (accessSteal's
 * decline), up to and with a flatline. `from`: points already taken this breach. No purse: the Runner's board (accessCredits).
 */
export function stealSet(state: GameState, serverId: string, cards: CardInstance[], purse0: BreachPurse | undefined, grip0: number, from = 0, tolled0?: ReadonlySet<string>): StealSet {
  const purse: BreachPurse = purse0 ?? accessPurseOf(state, serverId);
  const points = (c: CardInstance) => stolenPointsOf(c.cardCode, serverId);
  // A step's purse after its additional cost and the `unless` toll it pays (stealHit's spend)
  const pay = (at: BreachPurse, c: CardInstance, hit: StealHit): BreachPurse => {
    const cost = stealCost(state, c);
    const { after } = purseSpend(at, cost.credits);
    const paid = { ...after, clicks: after.clicks - cost.clicks };
    return hit.spend ? spendOn(paid, hit.spend) : paid;
  };
  // The fact: an order that wins (the cards taken in it), else null
  const search = (taken: number, at: BreachPurse, grip: number, left: CardInstance[], path: CardInstance[], tolled: ReadonlySet<string> | undefined): CardInstance[] | null => {
    const tried = new Set<string>(); // a card like one tried at this step is the same branch
    for (let i = 0; i < left.length; i++) {
      const c = left[i];
      if (tried.has(c.cardCode)) continue;
      tried.add(c.cardCode);
      if (stealTax(state, serverId, c, at) === null) continue;
      if (stealWins(state, taken + points(c))) return [...path, c];
      const hit = stealHit(state, serverId, c, grip, at, { tolled });
      if (hit.damage > grip) continue;
      const won = search(taken + points(c), pay(at, c, hit), grip - hit.damage, [...left.slice(0, i), ...left.slice(i + 1)], [...path, c], useTolls(tolled, hit));
      if (won) return won;
    }
    return null;
  };
  const winning = cards.length <= STEAL_SET_SEARCH && !stealWins(state, from) ? search(from, purse, grip0, cards, [], tolled0) : null;
  // The price, along the winning order (each step taken) or the caller's
  const steps: StealStep[] = [];
  let at = purse;
  let grip = grip0;
  let taken = from;
  let before = 0;
  let flatlined = false;
  let tolled = tolled0;
  for (const c of winning ?? cards) {
    if (stealWins(state, taken)) break;
    const tax = stealTax(state, serverId, c, at);
    if (tax === null) continue;
    const p = points(c);
    const wins = stealWins(state, taken + p);
    const hit = stealHit(state, serverId, c, grip, at, { tolled });
    const d = wins ? 0 : hit.damage;
    const worth = wins ? stealWinWorth(state, 'runner') - before : stealWorth(state, cardDef(c).agenda_points ?? 1, 0, p);
    const { net } = accessSteal(state, serverId, c, worth, hit, at, wins);
    const cost = stealCost(state, c);
    if (!winning && !wins && net <= 0 && (cost.clicks || cost.credits)) continue; // declined (1.16.10a)
    steps.push({ card: c, wins, worth, net });
    // 10.4.4: a forced steal's damage past the grip flatlines (its net carries it: damageWorth's flatlineWorth); no step after
    if (d > grip) { flatlined = true; break; }
    taken += p;
    before += worth;
    at = pay(at, c, wins ? NO_STEAL_HIT : hit);
    if (!wins) tolled = useTolls(tolled, hit);
    grip -= d;
  }
  return { won: stealWins(state, taken), taken: taken - from, steps, purse: at, grip, flatlined, value: steps.reduce((n, x) => n + x.net, 0) };
}

/**
 * The Runner's deny share for a steal from a facedown remote root card, by what it can see: an advanced card is read as
 * an agenda the Corp is about to score (K.denyRemote), an unadvanced one at the central share (K.denyCentral). Read by
 * serverValue's root loop and the Corp's run gate (effectValues.ts runnerBreachWorth, through serverValue).
 */
export const rootDeny = (card: Pick<CardInstance, 'advancementCounters'>): number => (card.advancementCounters > 0 ? P(K.denyRemote) : P(K.denyCentral));

/**
 * Chance an unseen card in a remote's root is an agenda, as the price of a run on it: hiddenPool.ts rootAgendaChance's
 * check view, with this file's live-threat test (bareLiveThreat) for a remote with no ice. Read by the Runner's own
 * decisions (serverWorth, corpBoardValue's Runner leaf) and the Corp's run gate. An unadvanced card behind ice reads the
 * pool's share, times the measured iced-remote factor behind 2 or more ice (hiddenPool.ts ICED_REMOTE_AGENDA_FACTOR).
 */
export function remoteAgendaOdds(state: GameState, server: { ice: CardInstance[] }, card: CardInstance): number {
  const p = onePool(state, 'runner');
  return rootAgendaChance(state, p, card, 'check', server.ice.length === 0 && bareLiveThreat(state, p));
}

/**
 * An advanced unseen root card's shares, as the price of checking it: only agendas and the cards whose text says they
 * can be advanced can carry advancement counters (rule 1.18.3), so the card is one of the pool's agendas (A) or its
 * advanceable non-agenda root codes, assets and upgrades, never ice (N): an agenda at A / (A + N) (hiddenPool.ts
 * rootCounts' check view), a trap at the advanceable traps over A + N (rootTrapShare's split). With neither in the pool
 * the card is an agenda. Counters an any-card placer put on a card that cannot be advanced (rule 1.18.2) move the BELIEF
 * only (rootCounts): the check keeps A / (A + N), so an advanced card stays worth checking. The engine's isAdvanceable is
 * the one owner of "can be advanced".
 */
export function advancedShares(state: GameState): { agenda: number; trap: number } {
  const agenda = rootCounts(state, onePool(state, 'runner')).advanced.check;
  return { agenda, trap: (1 - agenda) * trapSplit(state).advanced };
}

/**
 * The share of a facedown root card's non-agenda chance that is a trap that springs on access (accessTrap, an asset; a
 * hostile asset whose effect comes at another time, Clearinghouse's or Reaper Function's turn start, is in the rest, an
 * asset to trash, as trapHit prices only the access), one
 * denominator with its agenda share (rootCounts): an unadvanced card is any asset or upgrade of the pool, so traps over
 * the pool's assets and upgrades; an advanced one in the check view (and in the belief while no any-card placer is
 * seen) only an advanceable one, so the advanceable traps over the advanceable assets and upgrades. Memoised per position.
 */
function trapSplit(state: GameState): { all: number; advanced: number } {
  return memo(state, 'trapSplit', () => {
    const p = onePool(state, 'runner');
    const { assets, upgrades, advAssets, advUpgrades } = rootCounts(state, p).pool;
    const traps = p.codes.filter(accessTrap);
    const advTraps = traps.filter(isAdvanceableCode).length;
    return { all: assets + upgrades > 0 ? traps.length / (assets + upgrades) : 0, advanced: advAssets + advUpgrades > 0 ? advTraps / (advAssets + advUpgrades) : 0 };
  });
}

/**
 * A facedown remote root card's trap share, given its agenda share in `view` (the check: remoteAgendaOdds; the belief:
 * hiddenPool.ts rootAgendaBelief): the rest (1 - agenda) split by the kinds the card can be (trapSplit), so agenda,
 * trap and the rest come from one denominator. None where the root allows only an upgrade (runnerRootKinds).
 */
export function rootTrapShare(state: GameState, card: CardInstance, agenda: number, view: 'check' | 'belief'): number {
  if (runnerRootKinds(state, card)?.upgradeOnly) return 0;
  const split = trapSplit(state);
  const advanceable = card.advancementCounters > 0 && !(view === 'belief' && anyPlacerSeen(state));
  return (1 - agenda) * (advanceable ? split.advanced : split.all);
}

/**
 * Whether the Corp could score an agenda from an unadvanced card on its next turn: the advances its next turn pays for
 * (nextTurnMoney.ts corpNextTurn, bonus clicks and known turn-start income included; advancesFrom, 5.2.6a, f), or one click spent on the
 * operation in the Runner's unseen pool that places counters (Seamless Launch: 2, its printed cost paid first), reach the
 * lowest printed advancement requirement among the pool's agendas. The requirement is the printed one and the
 * operation's own play conditions are not read, so it errs toward a threat. A function of the board alone.
 */
export function bareLiveThreat(state: GameState, p: HiddenPool): boolean {
  return memo(state, 'bareLiveThreat', () => liveThreat(state, p));
}
function liveThreat(state: GameState, p: HiddenPool): boolean {
  const needs = poolAgendas(p).map(code => getCardDefinition(code).advancement_cost ?? Infinity);
  if (!needs.length) return false;
  return advanceReach(state, p, corpNextTurn(state)) >= Math.min(...needs);
}

/**
 * The most advancement counters a Corp turn of `clicks` and `credits` can put on one card already installed: its
 * advances (advancesFrom, 5.2.6a, f), or one click spent on an operation in the Runner's unseen pool that places
 * counters (Seamless Launch: 2, its printed cost paid first) and the rest on advances. The operation's own play
 * conditions are not read, so it errs toward a threat. Read by liveThreat and the damage clock's scorable test
 * (effectValues.ts agendaScorable).
 */
export function advanceReach(state: GameState, p: HiddenPool, { clicks, credits }: { clicks: number; credits: number }): number {
  let reach = advancesFrom(clicks, credits);
  for (const code of p.codes) {
    const def = getCardDefinition(code);
    const places = def.type_code === 'operation' ? countersOneUsePlaces(code, state) : 0;
    const rest = places > 1 && clicks > 0 ? advancesFrom(clicks - 1, credits - (def.cost ?? 0)) : -1;
    if (rest >= 0) reach = Math.max(reach, rest + places);
  }
  return reach;
}

/**
 * The R&D accesses priced card by card from what the Runner remembers (rules
 * 7.4.7a: R&D is accessed from the top down): a remembered card counts by
 * the share of its possible places this position is, the rest of each place
 * by the odds for an unseen card. Remembered non-agendas are worth nothing
 * here, so a second run on the same top cards is not worth making; a remembered
 * trap costs what it does there, and an unseen place costs the unseen trap
 * price (`traps`: centralTraps, R-181).
 */
function rdWorth(state: GameState, accesses: number, odds: number, central: number | ((k: number) => number), from = 0, grip = state.runner.grip.length, traps?: CentralTraps, purse?: BreachPurse, noSteal = false, tolled?: ReadonlySet<string>): number {
  let value = 0;
  eachRdPlace(
    state,
    from,
    accesses,
    (e, share, i) => {
      const def = getCardDefinition(e.code);
      // A marked agenda through the steal's owner, its additional cost on the purse (rules 1.16.10a-b); one
      // that wins pays it at no price and takes no 'when stolen' damage (10.3.1a, c)
      // An access after others of this breach reads a steal toll on what they may have spent (prior)
      const agenda = { instanceId: e.id ?? '', cardCode: e.code } as CardInstance;
      if (def.type_code === 'agenda') value += noSteal ? 0 : share * accessSteal(state, 'rd', agenda, stealWorth(state, def.agenda_points ?? 1, P(K.denyCentral), stolenPointsOf(e.code, 'rd')), stealHit(state, 'rd', agenda, grip, purse, { tolled, prior: i - from }), purse, stealWins(state, stolenPointsOf(e.code, 'rd'))).net;
      // A remembered trap at this place costs its share of what it does here (Byte! seen on top)
      else if (traps) value -= share * traps.known(e.code);
    },
    (i, seen) => {
      value += Math.max(0, 1 - seen) * (odds * (typeof central === 'number' ? central : central(i - from)) - (traps?.unseen ?? 0));
    },
  );
  return value;
}

/**
 * The chance an R&D breach's accesses steal a winning agenda, place by place as rdWorth prices them: 1 less
 * the chance no place does. A known agenda counts only where its additional cost is payable (1.16.10b). `counts`: which
 * known agendas count (bestOfRdWorth counts every agenda, unseenWin then the unseen agenda odds).
 */
function rdWin(state: GameState, accesses: number, unseenWin: number, from = 0, purse?: BreachPurse, counts = (code: string) => knownWins(state, 'rd', code, purse)): number {
  let miss = 1;
  let win = 0;
  eachRdPlace(
    state,
    from,
    accesses,
    (e, share) => {
      if (getCardDefinition(e.code).type_code === 'agenda' && counts(e.code)) win += share;
    },
    (_, seen) => {
      miss *= 1 - Math.min(1, win + Math.max(0, 1 - seen) * unseenWin);
      win = 0;
    },
  );
  return 1 - miss;
}

/**
 * R&D's places `from` .. `from + accesses - 1` (rules 7.4.7a: top down), read against the Runner's marks for R&D's odds
 * (rdOddsMarks: a card seen before a shuffle is in R&D at 1 / n0 a place, not where an exact mark is; a placed mark that
 * may have left prices as unseen, a share keeps its odds). For each place, `onMark` for every mark that can hold it with
 * its share there, then `onPlace` with the place's seen share (the sum of those shares). The one place loop of rdWorth
 * and rdWin.
 */
export function eachRdPlace(state: GameState, from: number, accesses: number, onMark: (e: RdKnownCard, share: number, i: number) => void, onPlace: (i: number, seen: number) => void): void {
  const marks = rdOddsMarks(state);
  const exact = new Set(marks.filter(e => !e.n0 && e.lo === e.hi).map(e => e.lo));
  for (let i = from; i < Math.min(from + accesses, state.corp.rd.length); i++) {
    let seen = 0;
    for (const e of marks) {
      if (i < e.lo || i > e.hi || (e.n0 && exact.has(i))) continue;
      const share = 1 / (e.n0 ?? e.hi - e.lo + 1);
      seen += share;
      onMark(e, share, i);
    }
    onPlace(i, seen);
  }
}

/**
 * Worth of one access chosen from the top `seen` cards of R&D, all seen first (Khusyuk sets them aside faceup): an unseen
 * agenda's steal as a central access prices it (unseenSteal) at the chance some place holds an agenda, place by place as
 * rdWin reads them (a marked agenda at its share). The Runner takes the agenda where there is one, so the other cards'
 * traps cost nothing; 0 seen is no access.
 */
export function bestOfRdWorth(state: GameState, seen: number): number {
  if (seen <= 0 || state.corp.rd.length === 0) return 0;
  const any = rdWin(state, seen, zoneAgendaOdds(state).rd, 0, undefined, () => true);
  return any * Math.max(0, unseenSteal(state, 'rd', P(K.denyCentral), undefined, state.runner.grip.length));
}

/**
 * A rig card's breach ability used now (CardAI.abilityBreach: Cataloguer's "[click], hosted power counter: Breach R&D"):
 * a breach with no run, so no ice is passed and no run ability applies (rule 6.9.5; the engine's breachOutsideRun), priced
 * by the breach owner (serverValueWin, with the breach-time accesses of breachAccesses) on `paid`, the board with the
 * ability's cost paid. An earlier successful run there this turn is the repeat serverValue reads (the same top card, unless
 * it changed); a top card the Runner has seen is priced as what it is (R&D marks).
 */
export function abilityBreachWorth(paid: GameState, server: string, memory?: RunnerMemory): { value: number; win: number } {
  const extra = breachAccesses(paid, server);
  const priced = serverValueWin(paid, server, extra.accesses, memory);
  return { value: priced.value - extra.cost, win: priced.win };
}

/**
 * The arrange-then-breach line (CardAI.arrangeInstead with the same card's abilityBreach on `server`): on a successful run
 * there the card spends a counter to see and arrange the top `seen` cards of R&D instead of breaching, then its click
 * ability spends another and breaches R&D, accessing the card put on top: the best of those seen (bestOfRdWorth, the
 * owner of "one access chosen from the top X"), less the ability's clicks (runClick) and the two counters (counterWorth).
 * Undefined when no rig card offers it, or the breach after can't be paid (`clicks` left after the run, the counters):
 * then an arrange is worth only itself and the breach is taken. Read by the walk's breach end and the arrange prompt's
 * answer (accessAnswer) alike, so the plan and the answer agree.
 */
export function arrangeLineWorth(state: GameState, server: string, clicks: number): number | undefined {
  if (server !== 'rd') return undefined;
  let best: number | undefined;
  for (const card of [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources]) {
    const arrange = arrangeInsteadOf(card.cardCode);
    const breach = abilityBreachOf(card.cardCode);
    if (!arrange || !breach || arrange.server !== server || breach.server !== server) continue;
    const need = getCardScript(card.cardCode)?.abilities?.[breach.ability]?.clicks ?? 0;
    const paid = arrange.counter === breach.counter ? counters(card, arrange.counter) >= 2 : counters(card, arrange.counter) >= 1 && counters(card, breach.counter) >= 1;
    if (clicks < need || !paid) continue;
    const worth = bestOfRdWorth(state, arrange.seen) - need * runClick(state) - counterWorth(state, card, arrange.counter) - counterWorth(state, card, breach.counter);
    best = best === undefined ? worth : Math.max(best, worth);
  }
  return best;
}

/** serverValue in credits. */
/** Stands in for an agenda the Runner can't see: only other cards' additional costs to steal count (Magistrate Revontulet). */
const UNSEEN_AGENDA = { instanceId: '', cardCode: '' } as CardInstance;

/**
 * The additional costs to steal an agenda on this server (rules 1.16.10a-b;
 * the engine's stealCost: Méliès City Luxury Line's click, only once the
 * Runner knows the card, and Magistrate Revontulet's 3 credits), priced for
 * what the Runner will have left at the access: its clicks after the run's
 * own, and its credits after the rezzed ice. Null: it can't pay them all, so
 * it can't steal.
 */
export function stealTax(state: GameState, serverId: string, agenda: CardInstance = UNSEEN_AGENDA, purse?: BreachPurse, cost = stealCost(state, agenda)): number | null {
  const programs = cost.programs ?? 0;
  if (!cost.clicks && !cost.credits && !programs) return 0;
  const clicks = purse ? purse.clicks : accessClicks(state, serverId);
  if (clicks < cost.clicks || (purse ? purseCredits(state, purse) : accessCredits(state, serverId)).left < cost.credits) return null;
  // SDS Drone Deployment: installed programs trashed to steal (the engine's STEAL_PROGRAMS_STEP: the Runner's choice, so
  // the ones it can best spare), none payable with fewer installed (1.16.1)
  if (programs > state.runner.rig.programs.length) return null;
  // On the walk's purse the fund pays first and costs nothing (purseSpend)
  const paid = purse ? purseSpend(purse, cost.credits) : { slide: cost.credits, cards: 0 };
  return cost.clicks * clickRate() + creditCost(state, paid.slide) + paid.cards + cheapestPrograms(state, programs);
}

/** The `n` installed programs the Runner can best spare, trashed (rigCardTrashCost each; 0 for none). */
function cheapestPrograms(state: GameState, n: number): number {
  if (n <= 0) return 0;
  return state.runner.rig.programs.map(rigCardTrashCost).sort((a, b) => a - b).slice(0, n).reduce((x, y) => x + y, 0);
}

/** The Runner's clicks at the access of a run on this server: now during a run, else after the run's own click and the bioroids' clicks. */
function accessClicks(state: GameState, serverId: string): number {
  // Before the run: its own click, the additional clicks to run the server (6.9.1a: Cold Site Server) and the bioroids'
  return state.activeRun ? state.runner.clicks : state.runner.clicks - 1 - additionalRunCost(state, serverId).clicks - bioroidClicks(state, state.corp.servers[serverId]?.ice ?? []);
}

/**
 * The credits the Runner has left at the access of a run on this
 * server, for a trash of `trash` (else for a steal's additional costs), and the credit pool's part of them. The one owner
 * of "the credits left at the access": stealTax and trashNet read it. A stopgap: R-14l (the walk's end board) replaces it.
 *  - The spend. Before the run (or at its initiation): icePrice's credits over the server's rezzed ice, plus the approach
 *    toll (approachCost) at the clicks then. The tank is priced 0 credits there though the encounter may break
 *    (encounterAction breaks every subroutine priced 1 or more; the Tithe board is pinned under R-14l).
 *    During the run on this server: creditsAhead (the rezzed ice further in, the toll), plus what the ice being
 *    approached or encountered still needs (iceCreditNeed, its broken subroutines left out).
 *  - The purse: runBudget (the credits that pay only during runs count before one: Methuselah, Touchstone, Trick
 *    Shot), plus, for a trash, the credits that pay only a trash (Azimat's paysFor; Bahia Bands' during a run): the
 *    engine's spendCredits pays the ice from the run-only and hosted credits first, then the pool, and the trash from
 *    its own sources first. Plus, after the ice, the credits that pay once the run is successful (walk/runCredits.ts
 *    successCredits: Fencer Fueno before the success; once it is successful, runBudget's availableCredits holds them).
 *    Before a run the bad publicity fund is not counted (runBudget's named approximation).
 */
function accessCredits(state: GameState, serverId: string, trash?: CardInstance): { left: number; pool: number } {
  const server = state.corp.servers[serverId];
  const run = state.activeRun;
  let spend = 0;
  // The run that breaches this server (breachedServer: Maintenance Access's HQ on its
  // Archives run, Eru's R&D), its ice ahead the attacked server's (creditsAhead)
  if (run && breachedServer(run) === serverId && run.phase !== 'initiation') {
    const at = iceAtPosition(state);
    const now = encounteredIce(state);
    const current = run.encounter && now ? iceCreditNeed(state, now, run.encounter.broken) : run.phase === 'approach_ice' && at?.isRezzed ? iceCreditNeed(state, at) : 0;
    spend = creditsAhead(state) + current;
  } else if (server) {
    const ice = server.ice.reduce((n, c) => n + (c.isRezzed ? icePrice(state, c).credits : 0), 0);
    // Before the run, its additional credits to run the server too (6.9.1a: Cold Site Server, Reduced Service)
    spend = ice + additionalRunCost(state, serverId).credits + (approachCost(state, serverId, accessClicks(state, serverId), runBudget(state, serverId) - ice)?.credits ?? 0);
  }
  const budget = runBudget(state, serverId);
  const only = trash ? availableCredits(state, 'runner', { kind: 'trash', card: trash }) - availableCredits(state, 'runner') : 0;
  const pool = state.runner.credits - Math.max(0, spend - Math.max(0, budget - state.runner.credits));
  return { left: Math.max(0, budget - spend) + only + successCredits(state, isCentral(serverId)), pool: Math.max(0, pool) };
}

/**
 * The chance a random HQ access is an agenda, counting the cards the Runner knows are in HQ (accessed there,
 * or revealed) at what they are and only the rest at `odds`, an unseen HQ card's (hiddenPool.ts zoneAgendaOdds).
 */
export function hqAgendaOdds(state: GameState, odds: number): number {
  // The seen cards surely still there, agendas and the rest (hiddenPool.ts hqKnown; 10.2.2b, 1.12.3)
  return hqMix(state, k => Math.min(k.agendas, k.known), unseen => unseen * odds, odds);
}
const isAgendaCode = (code: string) => getCardDefinition(code).type_code === 'agenda';

/**
 * What is still to come in a breach under way (rules 7.3.4: candidates are chosen one at a time until none is left),
 * as counts and the cards the Runner has seen, never which unseen card comes next: the root cards not chosen yet, how
 * many more cards the zone gives (7.3.5: the random access limit is set when the breach begins; 7.3.5c: a chosen
 * candidate counts toward it) and, for R&D, how far down the next one is (7.4.1c, 7.4.7: top down).
 */
export interface BreachRest {
  /** The breach under way (breachRest): its root cards not chosen yet, its zone's accesses left, the cards chosen. */
  under?: { root: Set<string>; zoneLeft: number; chosen: Set<string> };
  /** The walk's end board's purse at the access, read in place of accessCredits and accessClicks. */
  purse?: BreachPurse;
  /**
   * The walk's end that cannot steal or trash (its row 19, "the Runner cannot
   * steal or trash"): every steal and trash worth 0, an unseen root card's asset term 0, a known trap priced by what it does
   * (the access still happens), the rezzed cards' hits and BANGUN's kept (runner/walkWorth.ts endParts: min(0, that)).
   */
  noSteal?: boolean;
  /** The first-each-turn tolls (by card code) this breach has already used: none charged again. */
  tolled?: ReadonlySet<string>;
}

/**
 * What the walk's line leaves the Runner at the access: the pool, the run-only credits that may still
 * pay (the fund, the hosted and stealth credits: they pay any cost during the run, 10.6.3a), and the clicks. stealTax and
 * trashNet stay the access's owners with it as their input, so the line's spend is charged once (in the walk's worth),
 * not again by accessCredits' per-ice subtraction. Absent (every other reader): today's accessCredits, unchanged.
 */
export interface BreachPurse {
  pool: number;
  runOnly: number;
  /**
   * The part of `runOnly` that vanishes as the run ends: the bad publicity fund (rules 10.6.2, 10.6.3b:
   * returned to the bank at step 6.9.6b) and a run event's bonus credits (Overclock); also an event's hosted credits
   * that go back as the run ends (Aircheck, Trick Shot). The rest of `runOnly` (credits a run payer keeps after the run,
   * Methuselah, Touchstone) is priced by keptRates.
   */
  fund: number;
  clicks: number;
  /**
   * The worth of each kept credit of `runOnly` (not the fund's), in the order they pay (cardCredits.ts: the
   * engine's), each its card's counterWorth: one entry per kept credit (runOnly - fund).
   */
  keptRates: number[];
}

/** accessCredits' two numbers from a purse: what can pay at the access (and a trash's own credits), and the pool's part. */
function purseCredits(state: GameState, purse: BreachPurse, trash?: CardInstance): { left: number; pool: number; only: number } {
  const only = trash ? availableCredits(state, 'runner', { kind: 'trash', card: trash }) - availableCredits(state, 'runner') : 0;
  return { left: purse.pool + purse.runOnly + only, pool: purse.pool, only };
}

/**
 * `credits` paid at the access from a purse, in spendCredits' order (cardEffects.ts
 * autoSpendCredits): the credits only this cost can use (`only`: a trash's own hosted credits) first, then the run-only
 * credits that vanish as the run ends (the fund), then the hosted run payers, then the pool. `slide`: the credits priced on
 * the pool's slide (the pool's part and `only`'s), none of the fund's, which would go back to the bank unspent (rules
 * 10.6.2, 10.6.3b). The kept credits are priced as the walk's money part prices them
 * (walkWorth.ts endParts): each at its card's counterWorth (`cards`, from keptRates). `after`: the purse that is left.
 */
function purseSpend(purse: BreachPurse, credits: number, only = 0): { slide: number; cards: number; after: BreachPurse } {
  const fromOnly = Math.min(only, credits);
  const fromFund = Math.min(purse.fund, credits - fromOnly);
  const fromKept = Math.min(purse.runOnly - purse.fund, credits - fromOnly - fromFund);
  const fromPool = credits - fromOnly - fromFund - fromKept;
  const cards = purse.keptRates.slice(0, fromKept).reduce((n, r) => n + r, 0);
  const after: BreachPurse = { pool: purse.pool - fromPool, runOnly: purse.runOnly - fromFund - fromKept, fund: purse.fund - fromFund, clicks: purse.clicks, keptRates: purse.keptRates.slice(fromKept) };
  return { slide: fromOnly + fromPool, cards, after };
}

/**
 * A tag the Runner takes at the access the purse is for (Public Access Plaza's trash, BANGUN), priced
 * by tagCost with `credits` and the purse's clicks. The purse's clicks are already net of the run's own click on a planning
 * ask (walkView: a run still to start), and tagCost takes that click off a board with no run under way, so it is put back
 * there: the tag is priced with the clicks the Runner has at the access, as the access decision itself prices it.
 */
export function accessTag(state: GameState, purse: BreachPurse, credits: number): number {
  const clicks = state.activeRun ? purse.clicks : purse.clicks + 1;
  return memo(state, `accessTag:${purse.pool}:${purse.runOnly}:${purse.fund}:${purse.clicks}:${credits}`, () => tagCost({ ...state, runner: { ...state.runner, credits, clicks } }));
}

function breachRest(state: GameState): BreachRest | undefined {
  const run = state.activeRun;
  if (!run?.breached || !run.breach) return undefined;
  // The card a prompt is about is being accessed now: not still to come
  const prompt = activePrompt(state);
  const current = prompt && 'cardInstanceId' in prompt ? prompt.cardInstanceId : undefined;
  return {
    under: {
      root: new Set(run.breach.root.filter(id => id !== current)),
      zoneLeft: run.breach.zoneLeft,
      chosen: new Set([...run.breach.chosen, ...(current ? [current] : [])]),
    },
  };
}

/**
 * What a steal does to the Runner: `price`, in the model's units; `damage`, the damage it takes (the flatline test
 * and the grip a steal set's next step holds); `spend`, the clicks and credits an `unless` toll is paid with (spent from
 * the purse with the steal); `used`, the first-each-turn tolls it uses (a breach's `tolled`).
 */
export interface StealHit { price: number; damage: number; spend?: { clicks: number; credits: number }; used?: string[] }
const NO_STEAL_HIT: StealHit = { price: 0, damage: 0 };
/** Where a steal is priced: the breach's used tolls; `prior`, the accesses of this breach before this one, each counted as a steal that paid an `unless` toll where it could (red team F2, the cautious side). */
export interface StealAt { tolled?: ReadonlySet<string>; prior?: number }

/** The steal tolls a steal to come fires (tollCards less the first-each-turn ones already used). */
const freshStealTolls = (state: GameState, tolled?: ReadonlySet<string>): TollCard[] => tollCards(state, 'stealToll').filter(t => tollFresh(state, t, tolled));
/** Red team F3: the breach's used first-each-turn tolls after a steal (Phật fires on the turn's first steal only). */
const useTolls = (tolled: ReadonlySet<string> | undefined, hit: StealHit): ReadonlySet<string> | undefined => (hit.used?.length ? new Set([...(tolled ?? []), ...hit.used]) : tolled);
/** A purse for a no-purse steal read that spends a toll: the access's clicks and credits (stealTax's no-purse read). */
const accessPurseOf = (state: GameState, serverId: string): BreachPurse => ({ pool: accessCredits(state, serverId).left, runOnly: 0, fund: 0, clicks: accessClicks(state, serverId), keptRates: [] });
const spendOn = (purse: BreachPurse, spend: { clicks: number; credits: number }): BreachPurse => {
  const { after } = purseSpend(purse, spend.credits);
  return { ...after, clicks: after.clicks - spend.clicks };
};

/**
 * The one owner of what stealing `agenda` does to the Runner (registry "What a steal does to the Runner"): the
 * agenda's own damage (stealDamage: Fujii Asset Retrieval's "When this agenda is scored or stolen, do 2 net damage") plus
 * the active steal tolls (cards/types.ts AccessToll: Thule Subsea's 1 core damage unless the Runner spends [click] and
 * 2[credit], rules 1.16.11b; Phật Gioan Baotixita's 1 net plus up to 2 counters, the first steal each turn), at the grip
 * it holds then. An accessed agenda must be stolen (1.17.3d), and damage more than the grip flatlines (10.4.4): priced by
 * hurtPrice (damageWorth, no draw-back: no click comes between the ice and the access; coreStep). An `unless`
 * toll is paid or taken, whichever is cheaper; paid only where its cost and the steal's own can all be paid (1.16.1;
 * stealTax on the purse, or the access's clicks and credits with none). A steal that wins takes none of it
 * (accessSteal's `wins`: 10.3.1a, c). `cost`: the steal's own additional cost (stealCost; the stand-in's for an unseen one).
 */
export function stealHit(state: GameState, serverId: string, agenda: CardInstance, grip: number, purse?: BreachPurse, at: StealAt = {}, cost0?: ReturnType<typeof stealCost>): StealHit {
  const own = agenda.cardCode ? stealDamage(agenda.cardCode, state) : 0;
  const tolls = freshStealTolls(state, at.tolled);
  if (!tolls.length) return own > 0 ? { price: damageWorth(state, own, false, grip, true), damage: own } : NO_STEAL_HIT;
  fire('toll');
  const cost = cost0 ?? stealCost(state, agenda);
  let n = own;
  let core = 0;
  let tags = 0;
  const used: string[] = [];
  const unless: { d: number; core: boolean; spend: { clicks: number; credits: number } }[] = [];
  for (const t of tolls) {
    const d = tollDamage(t);
    if (t.toll.firstEachTurn) used.push(t.code);
    if (t.toll.unless) {
      unless.push({ d, core: t.toll.damage?.kind === 'core', spend: t.toll.unless });
      continue;
    }
    n += d;
    if (t.toll.damage?.kind === 'core') core += d;
    tags += t.toll.tags ?? 0;
  }
  // Red team F2: the earlier accesses of this breach, each a steal that paid where it could, else took the damage
  let g = grip;
  let p = purse;
  for (let j = 0; j < (at.prior ?? 0) && unless.length; j++) {
    for (const u of unless) {
      const q = p ?? accessPurseOf(state, serverId);
      if (stealTax(state, serverId, UNSEEN_AGENDA, q, { ...cost, clicks: u.spend.clicks, credits: u.spend.credits, gripToBottom: 0 }) !== null) p = spendOn(q, u.spend);
      else g -= u.d;
    }
  }
  const ownTax = stealTax(state, serverId, agenda, p, cost) ?? 0;
  let best: StealHit | undefined;
  // Each `unless` toll paid or taken (one in the card pool, Thule: an identity)
  for (let mask = 0; mask < 1 << unless.length; mask++) {
    let dn = n;
    let dc = core;
    const spend = { clicks: 0, credits: 0 };
    unless.forEach((u, i) => {
      if (mask & (1 << i)) {
        spend.clicks += u.spend.clicks;
        spend.credits += u.spend.credits;
      } else {
        dn += u.d;
        if (u.core) dc += u.d;
      }
    });
    let pay = 0;
    if (mask) {
      const tax = stealTax(state, serverId, agenda, p, { ...cost, clicks: cost.clicks + spend.clicks, credits: cost.credits + spend.credits });
      if (tax === null) continue;
      pay = tax - ownTax;
    }
    const price = pay + hurtPrice(state, dn, dc, tags, g, () => tagCost(state));
    if (!best || price < best.price) best = { price, damage: dn, ...(mask ? { spend } : {}), used };
  }
  return best!;
}
/**
 * An unseen agenda's steal hit, averaged over the agendas still in the Runner's hidden-card pool (unseenAgendas: a scored
 * or known agenda is not in its average), each through stealHit; a steal that wins takes none (10.3.1a, c). Price only.
 */
function unseenStealHit(state: GameState, serverId: string, grip: number, purse: BreachPurse | undefined, at: StealAt): StealHit {
  const { codes, each } = unseenAgendas(state);
  if (codes.length === 0) return NO_STEAL_HIT;
  const cost = freshStealTolls(state, at.tolled).length ? stealCost(state, UNSEEN_AGENDA) : undefined;
  const price = codes.reduce((n, c, i) => n + (stealWins(state, each[i]) ? 0 : stealHit(state, serverId, { instanceId: '', cardCode: c } as CardInstance, grip, purse, at, cost).price), 0) / codes.length;
  return { price, damage: 0 };
}
/** A known agenda (by code) in a central whose steal wins and whose additional cost the breach can pay (1.16.10b). */
const knownWins = (state: GameState, serverId: string, code: string, purse?: BreachPurse): boolean =>
  stealWins(state, stolenPointsOf(code, serverId)) && stealTax(state, serverId, { instanceId: '', cardCode: code } as CardInstance, purse) !== null;
/**
 * The agendas still in the Runner's hidden-card pool (hiddenPool.ts; the decklist less
 * what is public and what the engine's marks hold certain): their mean points (the decklist's mean, agendaOdds' `points`,
 * with none left), each one's code and points. The Runner view's central reads (serverWorth's unseen central and
 * Archives card, unseenStealHit) price an unseen agenda by these, so a scored or known agenda is not in its average.
 */
function unseenAgendas(state: GameState): { points: number; codes: string[]; each: number[] } {
  return memo(state, 'unseenAgendas', () => {
    const codes = poolAgendas(onePool(state, 'runner'));
    const points = codes.length ? codes.reduce((n, c) => n + (getCardDefinition(c).agenda_points ?? 0), 0) / codes.length : agendaOdds(state).points;
    return { points, codes, each: codes.map(c => getCardDefinition(c).agenda_points ?? 0) };
  });
}

/**
 * The share of the Corp's gain a steal on `serverId` also denies (stealWorth's `deny`): none from Archives (an agenda
 * there is out of the Corp's reach already), the remote share for a remote, the central share for HQ and R&D.
 */
export function serverDeny(state: GameState, serverId: string): number {
  if (serverId === 'archives') return 0;
  return state.corp.servers[serverId]?.isRemote ? P(K.denyRemote) : P(K.denyCentral);
}

/** An unseen agenda's steal worth: by the pool's whole-point agendas where one of them wins (1.17.1, 10.3.1c), else at their mean points. */
export function unseenStealWorth(state: GameState, deny: number, points = unseenAgendas(state).points): number {
  const { each } = unseenAgendas(state);
  if (!each.some(p => stealWins(state, p))) return stealWorth(state, points, deny);
  return each.reduce((n, p) => n + stealWorth(state, p, deny), 0) / each.length;
}

/**
 * One random HQ access to an agenda, in the steal's worth: the agendas the Runner surely knows are there each at its own
 * points and steal damage (as rdWorth prices a marked R&D agenda), the cards it doesn't know at the
 * unseen odds times `central` (hqKnown's counts, 10.2.2b, 1.12.3).
 */
function hqAgendaWorth(state: GameState, odds: number, central: number, grip: number, purse?: BreachPurse, at: StealAt = {}): number {
  // Each sure agenda through the steal's owner, its additional cost on the purse (rules 1.16.10a-b)
  const sure = (k: { agendas: number }) =>
    sureHqCodes(state).filter(isAgendaCode).slice(0, k.agendas).reduce((n, c) => {
      const agenda = { instanceId: '', cardCode: c } as CardInstance;
      return n + accessSteal(state, 'hq', agenda, stealWorth(state, getCardDefinition(c).agenda_points ?? 1, P(K.denyCentral), stolenPointsOf(c, 'hq')), stealHit(state, 'hq', agenda, grip, purse, at), purse, stealWins(state, stolenPointsOf(c, 'hq'))).net;
    }, 0);
  return hqMix(state, sure, unseen => unseen * odds * central);
}

/**
 * The one owner of a steal at an access, read by
 * the walk (serverWorth, rdWorth, hqAgendaWorth) and by the access decision (the steal-cost prompt). `worth` is the
 * steal's worth, an input (stealWorth, or a set's marginal worth); `hit` its damage. With no additional cost the steal is
 * forced (rule 1.17.3d): worth less the hit, below 0 if the damage costs more. With one (stealCost: clicks or credits;
 * Daniela's grip cost is tracker R-213) the Runner pays all of it at once or none (1.16.10b) and may decline it
 * (1.16.10a): none where it can't be paid (stealTax null) or where the steal is not worth its cost and its damage
 * (declining saves both). `after`: the purse the steal leaves (spent only when the steal is taken). `wins` (the caller's
 * stealWins on the agenda's points): the steal ends the game, so no damage and its payable cost at no price.
 */
export function accessSteal(state: GameState, serverId: string, agenda: CardInstance, worth: number, hit: StealHit, purse?: BreachPurse, wins = false, cost: ReturnType<typeof stealCost> = stealCost(state, agenda)): { net: number; after?: BreachPurse } {
  // A steal that wins ends the game at the checkpoint (10.3.1c) before its 'when stolen' damage and tolls
  // resolve (10.3.1a), and its additional cost, payable, buys the game: priced 0 (an unpayable one stays unpayable)
  if (wins) fire('winSteal'); // the lockstep's `winSteal` tag: a winning steal through the owner
  const damage = wins ? 0 : hit.price;
  // An `unless` toll paid (Thule's click and 2 credits) leaves the purse with the steal
  const tolled = (p: BreachPurse | undefined) => (p && hit.spend && !wins ? spendOn(p, hit.spend) : p);
  if (!cost.clicks && !cost.credits && !cost.programs) return { net: worth - damage, after: tolled(purse) };
  fire('tax');
  const tax = stealTax(state, serverId, agenda, purse, cost);
  const net = tax === null ? 0 : worth - (wins ? 0 : tax) - damage;
  if (net <= 0) return { net: 0, after: purse };
  if (!purse) return { net };
  const { after } = purseSpend(purse, cost.credits);
  return { net, after: tolled({ ...after, clicks: after.clicks - cost.clicks }) };
}

/** Can the Runner pay every additional cost to steal `agenda` here (rules 1.16.10b)? From a plain state with no purse. */
export const canPaySteal = (state: GameState, serverId: string, agenda: CardInstance = UNSEEN_AGENDA, purse?: BreachPurse): boolean => stealTax(state, serverId, agenda, purse) !== null;

/**
 * An unseen agenda's steal. The cost, the decline and the damage are each agenda's own, averaged
 * over the agendas still in the Runner's hidden-card pool (unseenAgendas' codes): Méliès City Luxury Line's click counts for
 * Méliès's share. The worth: the pool's mean points for every agenda (today's price), or each agenda's own points where one
 * of them wins (unseenStealWorth: 1.17.1, 10.3.1c), each winning share through accessSteal's `wins`. Where no agenda there wins or adds a cost of its own, every agenda
 * pays the same (the stand-in's: Magistrate Revontulet's), so it is the stand-in's steal at the pool's mean damage
 * (stealHit).
 */
function unseenSteal(state: GameState, serverId: string, deny: number, purse: BreachPurse | undefined, grip: number, at: StealAt = {}): number {
  const { codes, each, points: mean } = unseenAgendas(state);
  const anyWins = each.some(p => stealWins(state, p));
  const own = codes.map(c => ({ instanceId: '', cardCode: c }) as CardInstance);
  if (!codes.length || (!anyWins && !memo(state, 'ownStealCost', () => own.some(c => ownStealCost(state, c))))) {
    return accessSteal(state, serverId, UNSEEN_AGENDA, unseenStealWorth(state, deny, mean), unseenStealHit(state, serverId, grip, purse, at), purse, !codes.length && stealWins(state, mean)).net;
  }
  // The board's part once (every card's but the agenda's own, stealCost's sum), each agenda's own part added
  const board = stealCost(state, UNSEEN_AGENDA);
  const costOf = (c: CardInstance) => {
    const mine = getCardScript(c.cardCode)?.stealCost?.(state, c, c);
    return { clicks: board.clicks + (mine?.clicks ?? 0), credits: board.credits + (mine?.credits ?? 0), gripToBottom: board.gripToBottom + (mine?.gripToBottom ?? 0), programs: (board.programs ?? 0) + (mine?.programs ?? 0) };
  };
  const flat = stealWorth(state, mean, deny);
  return own.reduce((n, c, i) => n + accessSteal(state, serverId, c, anyWins ? stealWorth(state, each[i], deny) : flat, stealHit(state, serverId, c, grip, purse, at, costOf(c)), purse, anyWins && stealWins(state, each[i]), costOf(c)).net, 0) / own.length;
}
/**
 * The agenda adds an additional cost to steal itself (Méliès City Luxury Line's click), beyond the board's (the stand-in's):
 * its own script's part of the engine's stealCost (which sums every card's), read without the board's scan.
 */
function ownStealCost(state: GameState, agenda: CardInstance): boolean {
  const own = getCardScript(agenda.cardCode)?.stealCost?.(state, agenda, agenda);
  return !!(own?.clicks || own?.credits || own?.programs);
}

/**
 * The active Corp cards with a steal or trash toll (cards/types.ts AccessToll): the identity, and the
 * installed cards (rezzed where the fact says) while the board meets `when`; memoised per board. The trashed card's own
 * `self` toll is read by trashHit from the card itself.
 */
type TollCard = { code: string; card: CardInstance; toll: AccessToll };
function tollCards(state: GameState, kind: 'stealToll' | 'trashToll'): TollCard[] {
  return memo(state, `tollCards:${kind}`, () => {
    const out: TollCard[] = [];
    const add = (card: CardInstance) => {
      const toll = runFactsOf(card.cardCode)?.[kind];
      if (!toll || (kind === 'trashToll' && (toll as { of?: string }).of !== 'anyInstalled')) return;
      if ((toll.rezzed && !card.isRezzed) || !meets(state, toll.when)) return;
      out.push({ code: card.cardCode, card, toll });
    };
    add(state.corp.identity);
    for (const server of Object.values(state.corp.servers)) for (const card of [...server.root, ...server.ice]) add(card);
    return out;
  });
}
/** A first-each-turn toll still to fire at a steal or trash to come: the engine has not counted its condition this turn and this breach has not used it. */
const tollFresh = (state: GameState, t: TollCard, tolled?: ReadonlySet<string>): boolean =>
  !t.toll.firstEachTurn || (firstsThisTurn(state, t.code) === 0 && !tolled?.has(t.code));
/** A toll's damage: its `n` plus the hosted counters the Corp may add (Phật: up to 2 power counters). */
const tollDamage = (t: { card: CardInstance; toll: AccessToll }): number =>
  (t.toll.damage?.n ?? 0) + (t.toll.damage?.plusCounters ? Math.min(t.toll.damage.plusCounters.max, counters(t.card, t.toll.damage.plusCounters.kind)) : 0);
/**
 * What `n` damage (`core` of it core damage) and `tags` tags cost the Runner at `grip`: damageWorth (a flatline past the
 * grip, rule 10.4.4), the core damage's hand size at the grip it leaves (coreStep), each tag at `tag`.
 */
function hurtPrice(state: GameState, n: number, core: number, tags: number, grip: number, tag: () => number): number {
  return (n > 0 ? damageWorth(state, n, false, grip, true) : 0) + (core > 0 ? coreStep(state, core, grip - n) : 0) + (tags > 0 ? tags * tag() : 0);
}

/** What a trash does to the Runner: its price and the first-each-turn tolls it uses (a breach's `tolled`). */
export interface TrashHit { price: number; used: string[] }
/**
 * The one owner of what trashing `card` does to the Runner (registry "What a trash does to the Runner"): the
 * card's own `self` toll (Public Access Plaza's tag while rezzed at threat 2) and, for an installed card, every active
 * `anyInstalled` toll (Hostile Architecture's 2 meat, each rezzed copy; the first trash each turn only: 9.3.2b, the
 * engine's count), priced by hurtPrice at `grip` (rules 10.4.4, 1.7.2b), the tags at `tag` (the caller's: accessTag on a
 * purse, tagCost after the trash's credits without). Read by accessTrash and trashNetNoPurse.
 */
function trashHit(state: GameState, card: CardInstance, grip: number, tag: () => number, tolled?: ReadonlySet<string>): TrashHit {
  let n = 0;
  let core = 0;
  let tags = 0;
  const used: string[] = [];
  const own = runFactsOf(card.cardCode)?.trashToll;
  if (own?.of === 'self' && !(own.rezzed && !card.isRezzed) && meets(state, own.when)) tags += own.tags ?? 0;
  const installed = Object.values(state.corp.servers).some(s => s.root.some(c => c.instanceId === card.instanceId) || s.ice.some(c => c.instanceId === card.instanceId));
  if (installed) {
    for (const t of tollCards(state, 'trashToll')) {
      if (!tollFresh(state, t, tolled)) continue;
      const d = tollDamage(t);
      if (t.toll.damage?.kind === 'core') core += d;
      n += d;
      tags += t.toll.tags ?? 0;
      if (t.toll.firstEachTurn) used.push(t.code);
    }
  }
  if (!n && !tags) return { price: 0, used };
  fire('toll');
  return { price: hurtPrice(state, n, core, tags, grip, tag), used };
}

/**
 * A trash of this accessed root card: its worth as left (RUNNER-ASSET-TRASH, corpCardValue's `left`) less the engine's
 * trash cost on the Runner's slide, less what the trash does to the Runner (trashHit: a tag priced by tagCost after the
 * trash is paid, a toll's damage at `grip`); never below 0, and 0 where the engine offers no trash (offerMidAccess: the
 * cost, the credits that can pay it, cannotStealOrTrash, the grip cost): a trash is the Runner's choice (rules 1.19.2, 7.1.5).
 */
function trashNet(state: GameState, card: CardInstance, serverId: string, at: BreachPurse | undefined, grip: number, tolled?: ReadonlySet<string>): number {
  return at ? accessTrash(state, card, at, grip, tolled)?.net ?? 0 : trashNetNoPurse(state, card, serverId, grip, tolled);
}

/** trashNet without a purse (runRestWorth and accessCredits: no purse). */
function trashNetNoPurse(state: GameState, card: CardInstance, serverId: string, grip: number, tolled?: ReadonlySet<string>): number {
  const cost = trashCost(state, card);
  if (cost == null || cannotStealOrTrash(state, card)) return 0;
  // The credits left at the access, after the run's ice (accessCredits), not the purse before the run
  const { left: purse, pool } = accessCredits(state, serverId, card);
  if (purse < cost || state.runner.grip.length < (getCardScript(card.cardCode)?.trashGripCost ?? 0)) return 0;
  fire('trash');
  // Inside a draw's average the trashed card at its listed keep (averagedCardValue: the board price would loop there)
  const net = averagedCardValue(card, state, 'runner', true) - creditCost(state, cost);
  // The pool pays what the other credits that can pay a trash do not (spendCredits pays those first); the ice took its part first
  const left = pool - Math.max(0, cost - Math.max(0, purse - pool));
  const tag = () => memo(state, `tagAfterTrash:${left}`, () => tagCost({ ...state, runner: { ...state.runner, credits: left } }));
  return Math.max(0, net - trashHit(state, card, grip, tag, tolled).price);
}

/**
 * The Corp's loss when the Runner trashes this accessed card, read
 * from the owner of the zone the card is in (where it is, not the run's server: an Archives run can breach R&D). Installed:
 * its installed worth as left (V11, corpCardValue). In HQ: a hand card (V3's card input heldWorth, this card only: the rest
 * of the hand is a guess and the hand's limit and core terms belong to a side's own hand). In R&D: it would be drawn and
 * held, and the Corp draws the next card in its place on a later turn (V3 less V4, cardRate; under plan.oracle.rd, a
 * measurement switch, the Corp's reply reads R&D's top card, the accessed card itself, so it prices about 0). The deciding
 * Runner reads both on its dealt view (runner/prompt.ts honestPromptView). Rule 7.1.5b: no card in Archives can be trashed.
 */
function trashedWorth(state: GameState, card: CardInstance): number {
  const zone = locateCorpCard(state, card.instanceId)?.zone;
  if (zone !== state.corp.hq && zone !== state.corp.rd) return corpCardValue(card, state, 'runner', true);
  fire('zone');
  const held = heldWorth(state, card, 'corp');
  return zone === state.corp.hq ? held : Math.max(0, held - cardRate(state, 'corp', 'later'));
}

/**
 * The damage clock's step (registry V18: flatlineOdds x flatlineWorth) of trashing `card` from HQ: the clock as it stands
 * less the clock with the card gone from HQ and from the Runner's knowledge of it (the engine's forgetInHand), read as
 * creditClock reads it (corpTurn off, lifeGrip without draws at `grip`). Only an operation whose entry states its own-turn
 * damage moves it (Measured Response, Complete Image), as certainHit counts it from HQ: a hand card's worth (heldWorth)
 * does not price the hit. An installed card's worth is its entry's (corpCardValue; Reaper Function, Clearinghouse price
 * their damage with damageWorth), so it takes no step here; an R&D card is no certain hit. The walk's end board keeps
 * the accessed card (runner/read.ts runOutcome), so the playout's leaf does not read the drop a second time.
 */
export function trashClockStep(state: GameState, card: CardInstance, grip = state.runner.grip.length): number {
  if (cardDef(card).type_code !== 'operation' || CARDS[card.cardCode]?.corpTurnDamage === undefined) return 0;
  if (!state.corp.hq.some(c => c.instanceId === card.instanceId)) return 0;
  const gone: GameState = { ...state, corp: { ...state.corp, hq: state.corp.hq.filter(c => c.instanceId !== card.instanceId) } };
  forgetInHand(gone, 'corp', [card]);
  const odds = (b: GameState) => flatlineOdds(b, lifeGrip(b, grip, false), false);
  return flatlineWorth(state) * Math.max(0, odds(state) - odds(gone));
}

/**
 * trashNet on the walk's purse: the net, never below 0, and the purse the trash leaves; undefined where the engine offers
 * no trash or the purse can't pay it. Only the part of the cost that is not the fund's is priced on the slide (purseSpend).
 * The tag after the trash is priced at the access's clicks (accessTag). The one owner of a trash at an access, read by the
 * walk (purseTrashes) and by the access decision (accessAnswer); the card's worth by its zone (trashedWorth).
 */
export function accessTrash(state: GameState, card: CardInstance, at: BreachPurse, grip = state.runner.grip.length, tolled?: ReadonlySet<string>): { net: number; after: BreachPurse; used: string[] } | undefined {
  const cost = trashCost(state, card);
  if (cost == null || cannotStealOrTrash(state, card)) return undefined;
  const { left: purse, only } = purseCredits(state, at, card);
  if (purse < cost || state.runner.grip.length < (getCardScript(card.cardCode)?.trashGripCost ?? 0)) return undefined;
  fire('trash');
  const { slide, cards, after } = purseSpend(at, cost, only);
  const net = trashedWorth(state, card) + trashClockStep(state, card, grip) - creditCost(state, slide) - cards;
  const hit = trashHit(state, card, grip, () => accessTag(state, at, after.pool), tolled);
  return { net: Math.max(0, net - hit.price), after, used: hit.used };
}

/** The walk's end board after the access spent part of its purse: the pool's credits are the board's. */
const spentBoard = (state: GameState, purse: BreachPurse): GameState => (purse.pool === state.runner.credits ? state : { ...state, runner: { ...state.runner, credits: purse.pool } });

/**
 * The trashes of one breach on one purse, spent once. The best net trash first (each priced
 * on the board its purse leaves), then the best of the rest on what that one leaves, until none is worth a credit or none
 * can be paid. The steal taxes were spent before (serverWorth: a steal is forced, rule 1.17.3d). The credits only a trash
 * of one card can use are read for each card as the engine has them (purseCredits), not spent from the purse.
 */
function purseTrashes(state: GameState, cards: CardInstance[], purse: BreachPurse, grip: number, tolled0?: ReadonlySet<string>): number {
  let value = 0;
  let left = cards;
  let board = spentBoard(state, purse);
  let at = purse;
  // A first-each-turn toll (Hostile Architecture) is charged on the first trash taken, not on every one after
  let tolled = tolled0;
  while (left.length) {
    let best: { card: CardInstance; net: number; after: BreachPurse; used: string[] } | undefined;
    for (const card of left) {
      const t = accessTrash(board, card, at, grip, tolled);
      if (t && t.net > 0 && (!best || t.net > best.net)) best = { card, ...t };
    }
    if (!best) break;
    value += best.net;
    if (best.used.length) tolled = new Set([...(tolled ?? []), ...best.used]);
    at = best.after;
    board = spentBoard(state, at);
    left = left.filter(c => c !== best.card);
  }
  return value;
}

/** The share of the Runner's unseen agendas (its pool, whole points: 1.17.1) whose steal wins; the mean's when the pool is empty. */
const winFrac = (state: GameState, points: number): number => {
  const { each } = unseenAgendas(state);
  if (!each.length) return stealWins(state, points) ? 1 : 0;
  return each.filter(p => stealWins(state, p)).length / each.length;
};
/** Where serverWorth writes the chance its breach steals the game (10.3.1c), for serverValueWin. */
interface BreachWin {
  win: number;
}
function serverWorth(state: GameState, serverId: string, extraAccesses: number, memory: RunnerMemory | undefined, repeat: number, rest?: BreachRest, grip = state.runner.grip.length, out?: BreachWin): number {
  const server = state.corp.servers[serverId];
  const odds = serverId === 'hq' ? zoneAgendaOdds(state).hq : serverId === 'rd' ? zoneAgendaOdds(state).rd : agendaOdds(state).odds; // by zone (hiddenPool.ts zoneAgendaOdds); facedown Archives the pool's
  const { points } = unseenAgendas(state);
  const under = rest?.under;
  const purse = rest?.purse;
  const tolled = rest?.tolled;
  const noSteal = !!rest?.noSteal;
  if (noSteal) fire('noSteal');
  // The chance the breach steals the game, 1 less the chance no steal does; `fw` the share of
  // the unseen agendas whose steal wins where the stand-in's additional cost can be paid (none on an end that cannot steal)
  const fw = noSteal || !canPaySteal(state, serverId, UNSEEN_AGENDA, purse) ? 0 : winFrac(state, points);
  let miss = 1;
  const central = noSteal ? 0 : unseenSteal(state, serverId, P(K.denyCentral), purse, grip, { tolled });
  // With a steal toll on the board, a central's k-th access reads it after k earlier steals (StealAt.prior)
  const tolls = !noSteal && freshStealTolls(state, tolled).length > 0;
  const centralAt = (k: number) => (k === 0 ? central : unseenSteal(state, serverId, P(K.denyCentral), purse, grip, { tolled, prior: k }));
  let value = 0;
  if (serverId === 'rd') {
    // In a breach: the cards left to the random access limit, from below the ones already chosen (a count only)
    const traps = centralTraps(state, 'rd', grip, purse);
    const c = tolls ? centralAt : central;
    value = under ? rdWorth(state, under.zoneLeft, odds, c, state.corp.rd.filter(c => under.chosen.has(c.instanceId)).length, grip, traps, purse, noSteal, tolled) : rdWorth(state, 1 + extraAccesses, odds, c, 0, grip, traps, purse, noSteal, tolled);
    if (!noSteal) miss = 1 - rdWin(state, under ? under.zoneLeft : 1 + extraAccesses, odds * fw, under ? state.corp.rd.filter(c => under.chosen.has(c.instanceId)).length : 0, purse);
  }
  else if (serverId === 'hq') {
    const unchosen = under ? state.corp.hq.filter(c => !under.chosen.has(c.instanceId)).length : state.corp.hq.length;
    const accesses = under ? under.zoneLeft : 1 + extraAccesses;
    // Each access less what a trap there would do (centralTraps), outside the hqRepeat debt's factor
    const traps = unchosen === 0 ? 0 : centralTraps(state, 'hq', grip, purse).hq();
    const repeatFactor = plan().runnerDebts.hqRepeat ? 0.5 ** repeat : 1;
    if (tolls && unchosen > 0) {
      // Each access priced after the ones before it (StealAt.prior)
      value = 0;
      for (let k = 0; k < Math.min(accesses, unchosen); k++) value += hqAgendaWorth(state, odds, centralAt(k), grip, purse, { tolled, prior: k }) * repeatFactor - traps;
    } else {
      const steals = noSteal ? 0 : hqAgendaWorth(state, odds, central, grip, purse, { tolled });
      value = unchosen === 0 ? 0 : Math.min(accesses, unchosen) * (steals * repeatFactor - traps);
    }
    if (unchosen > 0 && !noSteal) {
      const win = hqMix(state, k => sureHqCodes(state).filter(isAgendaCode).slice(0, k.agendas).filter(c => knownWins(state, 'hq', c, purse)).length, rest => rest * odds * fw);
      miss = (1 - Math.min(1, win)) ** Math.min(accesses, unchosen);
    }
  }
  else if (serverId === 'archives') {
    if (repeat > 0 || noSteal) return 0;
    const faceUp = state.corp.archives.faceUp.filter(c => cardDef(c).type_code === 'agenda' && !under?.chosen.has(c.instanceId));
    // Facedown cards are ones the Corp chose to put there (discards,
    // Hansei Review); a Corp rarely chooses an agenda, with or without ice there
    const share = archivesAgendaShare(state);
    // A facedown card the Runner surely knows is what it is (a known agenda a sure steal), the rest unseen
    const known = certainInArchives(state).map(([code, n]) => ({ n, def: getCardDefinition(code), c: { instanceId: '', cardCode: code } as CardInstance }));
    const unseen = state.corp.archives.faceDown.length - known.reduce((n, k) => n + k.n, 0);
    // The agendas it surely steals here are one set (Archives is accessed whole, 7.3.2), priced by the
    // set's owner (stealSet): each step on the purse and grip the steps before it left; where some order reaches 7
    // (10.3.1c) the unseen ones add nothing, else they add their odds
    const knownAgendas = known.filter(k => k.def.type_code === 'agenda');
    // M4: the order stealSet tries first: the cheapest additional costs first, then the most points (an unpayable one last)
    const sureCards = [...faceUp, ...knownAgendas.flatMap(k => Array<CardInstance>(k.n).fill(k.c))]
      .map(c => ({ c, tax: stealTax(state, serverId, c, purse) ?? Infinity }))
      .sort((x, y) => x.tax - y.tax || (cardDef(y.c).agenda_points ?? 1) - (cardDef(x.c).agenda_points ?? 1))
      .map(x => x.c);
    const set = stealSet(state, serverId, sureCards, purse, grip, 0, tolled);
    miss = set.won ? 0 : (1 - Math.min(1, share * fw)) ** Math.min(P(K.archivesUnseenCap), unseen);
    value = set.value + (set.won ? 0 : Math.min(P(K.archivesUnseenCap), unseen) * share * unseenSteal(state, serverId, 0, purse, grip, { tolled }));
  }
  if (repeat > 0 && server.isRemote) return 0;
  // Counters the Corp may still place on an advanceable root card before the access (Pravdivost, Vasilisa, Syailendra,
  // Akhet); a placing subroutine is broken where the Runner has a plan for one subroutine of that ice
  const placed = placedBeforeAccess(state, serverId, ice => bestBreakPlan(state, ice, 1) !== null);
  const placedOn = (card: CardInstance) => card.advancementCounters + (placed > 0 && isAdvanceable(card) ? placed : 0);
  // On the walk's purse, one purse spent once over the root. A known steal's additional cost is paid
  // first, because the steal is forced unless the Runner declines that cost (rules 1.17.3d, 1.16.10a); the trashes are
  // priced after the loop on what the steals leave (purseTrashes). `at` and `board`: the purse left and its board.
  // The purse is spent only by a steal the Runner takes (accessSteal: a declined one leaves it)
  let at = purse;
  let board = state;
  const trashes: CardInstance[] = [];
  // A steal that wins (10.3.1c) is the game: its cost paid at no price where payable, no damage (accessSteal's
  // `wins`), and the breach's win chance is 1 where it is taken
  // The root's steals read the tolls this breach has not used (red team F3)
  let rootTolled = tolled;
  const steal = (card: CardInstance, worth: number): { net: number } => {
    if (noSteal) return { net: 0 };
    const wins = stealWins(state, stolenPointsOf(card.cardCode, serverId));
    const hit = stealHit(state, serverId, card, grip, at, { tolled: rootTolled });
    const taken = accessSteal(at ? board : state, serverId, card, worth, hit, at, wins);
    if (!wins && hit.used?.length) {
      const cost = stealCost(state, card);
      if (taken.net > 0 || (!cost.clicks && !cost.credits)) rootTolled = useTolls(rootTolled, hit);
    }
    if (wins && taken.net > 0) miss = 0;
    if (at && taken.after && taken.after !== at) {
      at = taken.after;
      board = spentBoard(board, at);
    }
    return taken;
  };
  for (const card of server.root) {
    if (under && !under.root.has(card.instanceId)) continue;
    if (card.faceUp && cardDef(card).type_code === 'agenda') {
      // A faceup agenda: a sure steal, public to both sides. Under BANGUN it costs 2 meat damage and a tag;
      // installed faceup by its own text (Sacrifice Zone Expansion, rules 3.2.3a) it costs nothing extra
      const bangun = runFactsOf(state.corp.identity.cardCode)?.faceupAgendaAccess;
      if (bangun && grip < bangun.meatDamage) return 0; // the grip after the ice's damage, as below (rule 10.4.4)
      const stolen = steal(card, stealWorth(state, cardDef(card).agenda_points ?? 1, P(K.denyRemote), stolenPointsOf(card.cardCode, serverId)));
      // On the purse, BANGUN's tag is priced at the access's clicks and the credits the steal left. BANGUN hits on the access, so whether the steal is taken, declined or can't be paid
      const tag = bangun ? (at ? accessTag(board, at, at.pool) : tagCost(state)) : 0;
      value += stolen.net - (bangun ? damageWorth(state, bangun.meatDamage, false, grip, true) + bangun.tags * tag : 0);
      continue;
    }
    // Seen by the engine's mark too (hiddenFromRunner: runnerKnows, set on access), as the one hidden-card
    // pool counts it, so a reader without the Runner AI's map (a Corp model of the Runner, a test) never prices a known
    // card as unknown while the pool has taken it out
    if (!card.isRezzed && (memory?.has(card.instanceId) || !hiddenFromRunner(card))) {
      // Seen it: only worth coming back to trash it, and never into a known trap. On an end that cannot steal
      // or trash the access is already made, so the trap is priced by what it does
      if (accessTrap(card.cardCode)) {
        if (!noSteal) return 0;
        value -= trapCost(state, card.cardCode, placedOn(card), 'remote', grip, purse);
        continue;
      }
      // An agenda left behind (its additional cost to steal unpaid, Méliès City Luxury Line): back for it when it can pay
      if (cardDef(card).type_code === 'agenda') {
        value += steal(card, stealWorth(state, cardDef(card).agenda_points ?? 1, P(K.denyRemote), stolenPointsOf(card.cardCode, serverId))).net;
        continue;
      }
      if (noSteal) continue;
      if (purse) trashes.push(card);
      else value += trashNet(state, card, serverId, undefined, grip, tolled);
    } else if (!card.isRezzed) {
      const agenda = remoteAgendaOdds(state, server, card);
      // Not an agenda: a trap (Urtica: 2 net damage plus its counters) or an asset to trash; none where the root
      // holds only an upgrade (runnerRootKinds; a trap is an asset, isTrap)
      const trapShare = rootTrapShare(state, card, agenda, 'check');
      if (!noSteal) miss *= 1 - Math.min(1, agenda * fw);
      const steal = noSteal ? 0 : unseenSteal(state, serverId, rootDeny(card), purse, grip, { tolled: rootTolled });
      value += agenda * steal - trapShare * trapHit(state, card.advancementCounters, grip, purse, placed) + (noSteal ? 0 : 1 - agenda - trapShare);
    } else {
      // A rezzed card that hurts on access (Angelique Garza Correa: 2 meat if the Corp pays 2) costs
      // what it does (trapCost; it is public). Its trash is offered only after its damage (7.3.4), so none after a flatline
      // (10.4.4)
      value -= trapCost(state, card.cardCode, placedOn(card), 'rezzed', grip, purse);
      if (accessDamage(state, card.cardCode, placedOn(card), 'rezzed') > grip || noSteal) continue;
      if (purse) trashes.push(card);
      else value += trashNet(state, card, serverId, undefined, grip, tolled);
    }
  }
  if (out) out.win = Math.min(1, Math.max(0, 1 - miss));
  return at ? value + purseTrashes(board, trashes, at, grip, tolled) : value;
}

/** What accessing this server is worth to the Runner right now. */
export function serverValue(state: GameState, serverId: string, extraAccesses = 0, memory?: RunnerMemory, rest?: BreachRest, grip?: number): number {
  return priceServer(state, serverId, extraAccesses, memory, rest, grip);
}

/**
 * What accessing one root card of `serverId` is worth to the Runner outside a breach of that server, where an agenda can be
 * neither stolen nor trashed (Pinhole Threading: "access 1 card in the root of another server"). serverWorth's root-card
 * reads, priced per card with no purse: a seen trap or a rezzed card at what it does (trapCost); a seen non-agenda at its
 * trash net (trashNet) on the credits left after the ice of `runServer`, the server actually run; an unseen card at its
 * shares (the belief, rootAgendaBelief; rootTrapShare): an agenda adds nothing, a trap costs trapHit, the rest is an asset to trash.
 */
export function rootCardAccess(state: GameState, serverId: string, card: CardInstance, runServer: string, grip = state.runner.grip.length): number {
  const server = state.corp.servers[serverId];
  if (!server || (cardDef(card).type_code === 'agenda' && (card.faceUp || card.isRezzed || !hiddenFromRunner(card)))) return 0;
  if (card.isRezzed) {
    const hit = trapCost(state, card.cardCode, card.advancementCounters, 'rezzed', grip);
    return accessDamage(state, card.cardCode, card.advancementCounters, 'rezzed') > grip ? -hit : trashNet(state, card, runServer, undefined, grip) - hit;
  }
  if (!hiddenFromRunner(card)) {
    return accessTrap(card.cardCode) ? -trapCost(state, card.cardCode, card.advancementCounters, 'remote', grip) : trashNet(state, card, runServer, undefined, grip);
  }
  // Where the agendas are (the belief): an agenda here is neither stolen nor trashed, so its chance only thins the trash
  const agenda = rootAgendaBelief(state, onePool(state, 'runner'), card);
  const trapShare = rootTrapShare(state, card, agenda, 'belief');
  return 1 - agenda - trapShare - trapShare * trapHit(state, card.advancementCounters, grip);
}

function priceServer(state: GameState, serverId: string, extraAccesses: number, memory: RunnerMemory | undefined, rest: BreachRest | undefined, grip: number | undefined, out?: BreachWin): number {
  const server = state.corp.servers[serverId];
  if (!server) return 0;
  // The run in progress is already listed (as not yet successful): only earlier runs count
  const earlier = state.activeRun ? state.runsThisTurn.slice(0, -1) : state.runsThisTurn;
  // RULE-REPLACE-DONT-STACK: a run that failed here earlier this turn does not zero the server: the walk prices what ended it on the board it left (the ice it rezzed, a stopper
  // spent). A repeat is an earlier successful run only: a failed run accessed nothing
  const repeat = earlier.filter(r => r.server === serverId && r.successful).length;
  if (earlier.some(r => r.server === serverId && !r.successful)) fire('failed');
  // Priced in credits on the point clock
  return serverWorth(state, serverId, extraAccesses, memory, repeat, rest, grip, out);
}

/**
 * serverValue and the chance its breach wins the game (1 less the chance no steal wins, each access and root card taken
 * apart, so in [0, 1]). Read by the walk's end worth (walkWorth.ts endParts), which charges a line's
 * spends only in the share that does not win.
 */
export function serverValueWin(state: GameState, serverId: string, extraAccesses = 0, memory?: RunnerMemory, rest?: BreachRest, grip?: number): { value: number; win: number } {
  const out: BreachWin = { win: 0 };
  const value = priceServer(state, serverId, extraAccesses, memory, rest, grip, out);
  return { value, win: out.win };
}

/** The lockstep scripts' tags (scripts/runner-rework/rd2a/lockstep.ts, rd2g/lockstep.ts): what fired in one decision; counted only while a script turns it on. `instead`, an access answer on a run that breaches another server; `zone`, an accessed HQ or R&D card's trash priced by its zone (trashedWorth). */
export const accessFires = { on: false, trash: 0, tax: 0, noSteal: 0, answer: 0, winSteal: 0, instead: 0, zone: 0, stopper: 0, failed: 0, rerun: 0, tao: 0, toll: 0, walkCoarse: 0, walkJack: 0 };
const fire = (k: 'trash' | 'tax' | 'noSteal' | 'answer' | 'winSteal' | 'instead' | 'zone' | 'stopper' | 'failed' | 'rerun' | 'tao' | 'toll' | 'walkCoarse' | 'walkJack') => void (accessFires.on && accessFires[k]++);
/**
 * The run-stopper branches, for the lockstep: `stopper`, a Runner question gathered with a Corp run stopper
 * (runner/walkView.ts); `failed`, a server priced after a failed run there this turn (priceServer);
 * `rerun`, a line that ran the server again after a stopper's end (the walk's rerun, traversal.ts `ended`; runner/runLine.ts);
 * `tao`, Tāo Salonga's swap read (cards/systemGateway.ts taoSwap: the swap reads the walk's worth);
 * `walkCoarse`, a Runner question over its memo budget answered with no rerun after a stop, `walkJack` by the
 * jack-out line after that (runner/runLine.ts WALK_BUDGET).
 */
export const runFire = (k: 'stopper' | 'failed' | 'rerun' | 'tao' | 'walkCoarse' | 'walkJack') => fire(k);

/**
 * The Runner's answer at an access,
 * from the owners the walk prices the breach with, on the access board's purse (`purseOf`: runner/walkWorth.ts accessPurse,
 * through runnerPorts; asked only at those two prompts). The trash (an access_trash prompt with a trash cost and no
 * alternatives; rules 1.19.2, 7.1.5) or the additional cost to steal (the engine's STEAL_COST_STEP prompt; 1.16.10a-b, 1.17.3d) is taken iff its net plus the
 * rest of the breach on the purse it leaves beats the rest of the breach on the purse as it is: `rest` is breachRest, the
 * card answered already chosen, so a spend that leaves a better card unpaid is declined. Undefined for any
 * other prompt (a trash with alternatives, Carnivore's or Gourmand's, stays on the generic chain).
 */
export function accessAnswer(state: GameState, purseOf: (state: GameState) => BreachPurse, memory?: RunnerMemory): PromptChoice | undefined {
  const prompt = activePrompt(state);
  const run = state.activeRun;
  if (!prompt || !run) return undefined;
  const trash = prompt.kind === 'access_trash' && prompt.trashCost !== null && !prompt.alternatives?.length;
  // A steal toll's own prompt (Thule Subsea: spend [click] and 2[credit], or take 1 core damage), ids pay and no
  const toll = prompt.kind === 'effect_choice' && prompt.source.step !== STEAL_COST_STEP ? runFactsOf(prompt.source.cardCode)?.stealToll : undefined;
  const tollAsk = !!toll?.unless && prompt.kind === 'effect_choice' && TOLL_OPTIONS.every(id => prompt.options.some(o => o.id === id));
  // A rig card's "arrange instead of breaching" ask (CardAI.arrangeInstead), yes or no
  const arrangeAsk = prompt.kind === 'effect_choice' && !!arrangeInsteadOf(prompt.source.cardCode) && prompt.options.some(o => o.id === 'yes') && prompt.options.some(o => o.id === 'no');
  if (!trash && !tollAsk && !arrangeAsk && !(prompt.kind === 'effect_choice' && prompt.source.step === STEAL_COST_STEP)) return undefined;
  const purse = purseOf(state);
  fire('answer');
  const rest = breachRest(state);
  const breached = breachedServer(run);
  if (breached !== run.server) fire('instead');
  const restWorth = (p: BreachPurse, tolled?: ReadonlySet<string>) => serverValue(state, breached, run.extraAccesses, memory, { ...rest, purse: p, ...(tolled?.size ? { tolled } : {}) });
  const takes = (net: number, after: BreachPurse, used?: string[]) => net > 0 && net + restWorth(after, used?.length ? new Set(used) : undefined) > restWorth(purse);
  if (arrangeAsk) {
    // The walk's breach end (walkWorth.ts endParts) against the same line: the breach as it prices it, on this purse
    const extra = breachAccesses(state, breached);
    const breach = serverValueWin(state, breached, run.extraAccesses + extra.accesses, memory, { ...rest, purse }).value - extra.cost;
    const line = arrangeLineWorth(state, breached, purse.clicks);
    return { kind: 'effect_choice', optionId: line !== undefined && line > breach ? 'yes' : 'no' };
  }
  if (prompt.kind === 'access_trash' && prompt.trashCost !== null && !prompt.alternatives?.length) {
    const card = findCardAnywhere(state, prompt.cardInstanceId);
    const trash = card && accessTrash(state, card, purse);
    return { kind: 'access_trash', trash: !!trash && takes(trash.net, trash.after, trash.used) };
  }
  if (prompt.kind === 'effect_choice' && prompt.source.step === STEAL_COST_STEP) {
    const agenda = findCardAnywhere(state, prompt.source.instanceId);
    if (!agenda) return undefined;
    const deny = serverDeny(state, breached);
    const points = cardDef(agenda).agenda_points ?? 1;
    const taken = stolenPointsOf(agenda.cardCode, breached);
    const hit = stealHit(state, run.server, agenda, state.runner.grip.length, purse);
    const steal = accessSteal(state, run.server, agenda, stealWorth(state, points, deny, taken), hit, purse, stealWins(state, taken));
    return { kind: 'effect_choice', optionId: takes(steal.net, steal.after ?? purse, hit.used) ? 'steal' : 'no' };
  }
  if (tollAsk && toll?.unless && prompt.kind === 'effect_choice') {
    const source = findCardAnywhere(state, prompt.source.instanceId);
    if (!source) return undefined;
    return { kind: 'effect_choice', optionId: tollPays(state, run.server, source, toll, purse, (p, g) => (g < 0 ? 0 : serverValue(state, breached, run.extraAccesses, memory, { ...rest, purse: p }, g))) ? 'pay' : 'no' };
  }
  return undefined;
}

/** A steal toll's prompt ids (the engine's Thule Subsea flow, parhelion/corp/identities.ts): pay its `unless`, or take its hit. tests/rd246StealToll.test.ts pins them. */
export const TOLL_OPTIONS = ['pay', 'no'] as const;

/**
 * Pay an `unless` steal toll (Thule) or take it, at its prompt. The prompt comes before the rest of
 * this steal's hit resolves: the engine resolves the identity's ability first, then the installed cards', then the
 * agenda's own "when stolen" (rules 9.2.8d: the Corp's order; the engine's activeCards order), and has already counted
 * this steal for every first-each-turn condition. So both answers are priced on the whole pending hit: the stolen agenda's
 * own damage (the last card the Runner scored) and every other active steal toll, a first-each-turn one pending iff this
 * steal is the turn's first (its count exactly 1). Pay: the click and credits (stealTax on the purse; 1.16.1, the engine
 * asks only when all of it can be paid) and the pending hit; take: the pending hit and the toll's own, each with the rest
 * of the breach at the grip it leaves (`rest`). Pays on a tie.
 */
function tollPays(state: GameState, serverId: string, source: CardInstance, toll: AccessToll, purse: BreachPurse, rest: (p: BreachPurse, grip: number) => number): boolean {
  const unless = toll.unless!;
  const grip = state.runner.grip.length;
  const stolen = state.runner.scoreArea[state.runner.scoreArea.length - 1];
  let n = stolen ? stealDamage(stolen.cardCode, state) : 0;
  let core = 0;
  let tags = 0;
  for (const t of tollCards(state, 'stealToll')) {
    if (t.card.instanceId === source.instanceId || (t.toll.firstEachTurn && firstsThisTurn(state, t.code) !== 1)) continue;
    const d = tollDamage(t);
    n += d;
    if (t.toll.damage?.kind === 'core') core += d;
    tags += t.toll.tags ?? 0;
  }
  const own = tollDamage({ card: source, toll });
  const ownCore = toll.damage?.kind === 'core' ? own : 0;
  const tag = () => tagCost(state);
  fire('toll');
  const take = -hurtPrice(state, n + own, core + ownCore, tags + (toll.tags ?? 0), grip, tag) + rest(purse, grip - n - own);
  const tax = stealTax(state, serverId, UNSEEN_AGENDA, purse, { clicks: unless.clicks, credits: unless.credits, gripToBottom: 0 });
  if (tax === null) return false;
  // Lethal either way at the Corp's most (Phật's counters are its choice): pay, the least damage, so it needs its most
  if (n > grip) return true;
  const pay = -tax - hurtPrice(state, n, core, tags, grip, tag) + rest(spendOn(purse, unless), grip - n);
  return pay >= take;
}

/**
 * The server a run breaches, as the walk reads it (inRun.ts inRunOptions' breachAs): Eru's and
 * Beatriz's run on Archives or HQ breaches R&D instead (`breachInstead`; 'none', no breach, never reaches an access).
 * else the server the run will approach (the engine's runDestination: HQ while
 * Maintenance Access's redirect is still ahead; the attacked server once it is made, rules 6.9.4d-g). The in-run owner;
 * the planned one is the walk's (Traversal.arrive, EndBoard.dest), and they agree once the redirect is made.
 */
export const breachedServer = (run: NonNullable<GameState['activeRun']>): string => (run.breachInstead && run.breachInstead !== 'none' ? run.breachInstead : runDestination(run));

/**
 * What one more access in this server's zone is worth on this board: serverWorth with the access
 * limit one higher, less at the limit (rules 7.3.5b: an additional access applies as the breach begins). In a breach the
 * limit is the breach's own (`zoneLeft`), so an R&D access is the next position down (7.4.7a) and HQ's is capped by the
 * cards not yet chosen; before it, the run's extra accesses. The one price the extra-access answers read (Mary, Rotary),
 * the same the generic breach chain reads through runRestWorth (Mercury, Devadatta Drone, Cupellation).
 */
export function extraAccessWorth(state: GameState, serverId: string, memory?: RunnerMemory): number {
  const extra = state.activeRun?.extraAccesses ?? 0;
  const rest = breachRest(state);
  if (rest?.under) return serverValue(state, serverId, extra, memory, { ...rest, under: { ...rest.under, zoneLeft: rest.under.zoneLeft + 1 } }) - serverValue(state, serverId, extra, memory, rest);
  return serverValue(state, serverId, extra + 1, memory) - serverValue(state, serverId, extra, memory);
}

/** A run's worth at most this over the click's price is no gain (rounding in the walk's sums): reader 1's rule (runner/read.ts), and the run an answer begins (prompts.ts scoreOutcome). */
export const NOTHING = 1e-9;

export interface RunOptions {
  /**
   * The question gathers no Corp run stoppers (runner/walkView.ts gatherRun): the Runner's line with the stoppers left
   * out, as the tests compare it (the old Corp's rez model read it so; its port went with it).
   */
  noStoppers?: boolean;
  bonusCredits?: number;
  extraAccesses?: number;
  /** Tread Lightly: what each unrezzed ice's rez cost is increased by (the card's entry holds the amount, 30012), so it's less likely to be rezzed. */
  rezTax?: number;
  /** Worth (in credits) the run's card adds if the run is successful, beyond the breach. */
  successBonus?: number;
  /** Cards the run's card draws if the run is successful (Jailbreak): a success rider, priced by walkWorth.ts successRiders at cardRate. */
  successDraws?: number;
  /**
   * Credits the Runner gains if the run is successful (Clean Getaway; Red Team's `take`). R-193: the gain is
   * one number, walkWorth.ts successGain (with `successTake`), priced by the walk on the credit owner's slide at the
   * success end's pool (EndParts.payoff) and carried on the success end board by runOutcome and the ranking's row.
   */
  successCredits?: number;
  /**
   * Credits the Runner gains when the run ends, successful or not (Raindrops Cut Stone: "When that run ends ... gain
   * 3"): walkWorth.ts cardGain, on every end of the card's run, after any breach (so not in the access's purse).
   */
  endCredits?: number;
  /** Credits gained per credit the Corp loses on success, up to `upTo`, sized at the end's Corp credits (Transfer of Wealth: 3, 2 each). */
  successTake?: { upTo: number; per: number };
  /** The installed card the success credits leave (Red Team's hosted credits), by instance id. */
  successFrom?: string;
  /** Aircheck: only the run's own credits can be spent, not the pool. */
  poolLocked?: boolean;
  /** Eru, Beatriz: a successful run breaches this server instead (with extraAccesses there). */
  breachAs?: string;
  /** The run card's redirect at the approach (its entry's runFacts.redirect, runEventOptions; the walk's redirect node). */
  redirect?: RedirectFacts;
  /** S-Dobrado: the first ice encountered is bypassed. */
  bypassFirst?: boolean;
  /** Alarm Clock's run under way (bypassesAhead, from the run's effects): the first ice encountered can be bypassed for 2 clicks. Never planned. */
  alarmClock?: boolean;
  /** Shred: the first time the Corp would end the run, it goes on unless the Corp trashes X cards from HQ (X: the server's root); the walk's WalkBoard.firstEnd. */
  firstEndUnless?: 'hqTrashRoot';
  /** Window of Opportunity: a rezzed ice is derezzed as the run begins. */
  derezOne?: boolean;
  /** Privileged Access, Burner: a successful run breaches nothing (its worth is successBonus). */
  noBreach?: boolean;
  memory?: RunnerMemory;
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
  // apply on this board and that fits an ice of the run (R-24, rules 1.17.1a, 6.5.8a: Malandragem at threat
  // 4 holding a counter, with no ice of strength 3 or less, removes itself to bypass)
  const uses: { fits: (ice: CardInstance) => boolean; price: number; uses: number }[] = [];
  const modes = bypassModes(state, rezzed);
  for (const card of [...state.runner.rig.programs, ...state.runner.rig.resources]) {
    const mode = modes.find(m => m.id === card.instanceId && m.met && (!m.cost.counter || m.held >= m.cost.counter.n) && m.free && m.fits.length > 0);
    if (!mode) continue;
    const counter = mode.cost.counter;
    // A counter use is priced at its counters' worth (counterWorthOf); a trashed or removed card at its rig worth (runnerEffect:
    // every such entry has a runner formula, tests/runnerFacts.test.ts; without one the use is not taken), with the counters it
    // holds (countersWorth, as addRigCard sums)
    const fx = counter ? undefined : runnerEffect(state, card.cardCode, card);
    const price = counter ? counter.n * counterWorthOf(state, card.cardCode, counter.kind) : fx === undefined ? BLOCK : fx + countersWorth(state, card, 'credit') + countersWorth(state, card, 'virus') + countersWorth(state, card, 'power');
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

/**
 * The accesses the Runner's rig can add when it breaches `serverId`, and what they spend: one per counter spent (up to the
 * entry's `most`, else 1) on each card whose entry has a breachAccess for that server (rules 7.3.5b: an ability that lets the Runner access
 * additional cards raises the breach's access limit; R&D is accessed from the top down, 7.4.7), the counter priced at its worth.
 */
export function breachAccesses(state: GameState, serverId: string): { accesses: number; cost: number } {
  let accesses = 0;
  let cost = 0;
  for (const card of [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources]) {
    const use = breachAccessOf(card.cardCode);
    const n = use && use.server === serverId ? Math.min(use.most ?? 1, counters(card, use.counter)) : 0;
    if (!use || n <= 0) continue;
    accesses += n;
    cost += n * counterWorth(state, card, use.counter);
  }
  return { accesses, cost };
}

/**
 * Each ice's way past on one run, with the tanks together survived (rules 9.8.7b, 10.4.4): icePrice, and while the
 * rezzed ice's tank damage adds up to more than the grip, the tank whose break costs least more per card saved is
 * broken instead (its `noDamage` price). Null when no choice leaves the damage within the grip.
 */
export function runPrices(state: GameState, ices: CardInstance[]): Map<string, IcePrice> | null {
  const prices = new Map(ices.map(ice => [ice.instanceId, icePrice(state, ice)] as const));
  const damageOf = () => ices.reduce((n, ice) => n + (ice.isRezzed ? prices.get(ice.instanceId)!.damage ?? 0 : 0), 0);
  for (let damage = damageOf(); damage > state.runner.grip.length; damage = damageOf()) {
    const options = ices
      .filter(ice => ice.isRezzed && prices.get(ice.instanceId)!.noDamage)
      .map(ice => {
        const p = prices.get(ice.instanceId)!;
        return { ice, alt: p.noDamage!, extra: (total(p.noDamage!) - total(p)) / (p.damage ?? 1) };
      })
      .sort((a, b) => a.extra - b.extra);
    if (options.length === 0) return null;
    prices.set(options[0].ice.instanceId, options[0].alt);
  }
  return prices;
}

/**
 * What the rest of a run in progress is still worth to the Runner: the breach, less what the ice still ahead will cost to get past
 * (none if some of it can't be). A choice made during a run (pay or end the run, gain credits, derez or skip
 * an ice further in) changes this; the board alone never saw it, only that the run was still going.
 */
export function runRestWorth(state: GameState, memory?: RunnerMemory): number {
  const run = state.activeRun;
  if (!run || run.isJackedOut) return 0;
  // Nothing stolen or trashed for the rest of this run (the engine's RunFlag.cannotStealOrTrash: Trebuchet's trace): the
  // breach is worth nothing (row 19's noSteal, the walk's end board)
  if (runFlagOf(run, RunFlag.cannotStealOrTrash) > 0) return 0;
  if (run.breachInstead === 'none') return 0; // R-207's 'none' case: no breach follows, so no server worth
  const server = state.corp.servers[run.server];
  if (!server) return 0;
  const pos = run.icePosition;
  // Ice not yet passed: further in, and the one being approached (an encounter in progress is priced by its own answer).
  // With the Runner's position empty, server.ice[pos] is the ice just outward of it, already passed (rules 6.2.4, 6.2.6b)
  const ahead = server.ice.filter((_, i) => pos === null || i < pos || (i === pos && run.phase === 'approach_ice' && !run.positionEmpty));
  let credits = 0;
  let lost = 0;
  let damage = 0;
  const prices = runPrices(state, ahead);
  if (!prices) return 0; // a flatline on the way in whatever is broken (10.4.4)
  for (const ice of ahead) {
    const price = prices.get(ice.instanceId)!;
    if (total(price) === BLOCK) return 0;
    credits += price.credits;
    lost += price.value + (ice.isRezzed ? 0 : unrezzedDamageRisk(state, ice));
    if (ice.isRezzed) damage += price.damage ?? 0;
  }
  // Once the breach has begun, only what is still to come (the cards already accessed, and the one a prompt is about, are
  // priced by their own answers: counted here too they were a double count, the 0.8 in scoreOutcome partly hiding it)
  if (damage > state.runner.grip.length) return 0; // a flatline on the way in (10.4.4)
  // No way in past the bank (1.16.1: a cost that can't be paid in full can't be paid): the rezzed ice ahead, outermost
  // first, is paid from runBudget; an ice whose priced break the money left can't pay is let through instead where its
  // subroutines allow (payOrTank: tankPrice, its damage within the grip), else the run ends short of the breach; then the server's
  // approach toll from what is left (approachCost, the clicks after the bioroids' click breaks). The ice the run bypasses
  // (bypassesAhead, as iceCreditsAhead reads it) takes nothing. So the rest of a run is priced on money the Runner has, and
  // never falls as the bank grows
  const skip = ahead.some(ice => ice.isRezzed) ? bypassesAhead({ ...state, activeRun: { ...run, encounter: null } }, ahead, !!run.encounter) : new Set<string>();
  const rezzed = ahead.filter(ice => ice.isRezzed && !skip.has(ice.instanceId));
  let left = runBudget(state);
  for (const ice of [...rezzed].reverse()) {
    const price = prices.get(ice.instanceId)!;
    const way = payOrTank(state, ice, price, left, damage);
    if (!way) return 0;
    left -= way.credits;
    credits += way.credits - price.credits;
    lost += way.value - price.value;
    damage += (way.damage ?? 0) - (price.damage ?? 0);
  }
  if (!approachCost(state, runDestination(run), state.runner.clicks - bioroidClicks(state, rezzed), left, true)) return 0;
  // The server the run breaches (breachedServer), not the attacked one
  return Math.max(0, serverValue(state, breachedServer(run), run.extraAccesses, memory, breachRest(state), state.runner.grip.length - damage) - spendCost(state, credits) - lost);
}

/** Rezzed ice the Runner gets through for this much or less is worth trashing to make room. */
const weakIce = (): number => P(K.weakIce);

/** The rezzed ice on a server that is cheapest for the Runner to get through, if it is weak enough to trash. */
export function weakestIce(state: GameState, serverId: string): CardInstance | undefined {
  const rezzed = (state.corp.servers[serverId]?.ice ?? []).filter(ice => ice.isRezzed).map(ice => ({ ice, cost: iceCost(state, ice) }));
  rezzed.sort((a, b) => a.cost - b.cost);
  return rezzed[0] && rezzed[0].cost <= weakIce() ? rezzed[0].ice : undefined;
}
