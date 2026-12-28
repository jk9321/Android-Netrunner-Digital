import {
  availableCredits,
  boostCostOf,
  breakerScript,
  breakerStrength,
  breakUseCost,
  cardDef,
  grantedBefore,
  iceScript,
  iceStrength,
  iceSubroutines,
  iceSubtypes,
  installedIcebreakers,
} from '../core';
import { abilityPurpose, counters, stealthCredits } from '../core/engine/cardEffects';
import { breakableTogether } from '../core/engine/ice';
import { activeIceScript } from '../core/engine/lostAbilities';
import type { CardInstance } from '../core/types/card';
import type { GameState, ServerState } from '../core/types/state';
import type { CounterType } from '../core/scripts/types';
import { scriptBreakerTypes } from './components/IceTypeIcons';

interface BreakerEncounterPlan {
  matchesType: boolean;
  interfaceBlocked: string | null;
  strGap: number;
  boostAmount: number;
  boostCost: number;
  boostsNeeded: number;
  boostStrGain: number;
  /** Credits for those boosts; Infinity when the breaker can't reach the strength (see boostBlocked). */
  boostCredits: number;
  /** Hosted counters those boosts spend instead of credits (Propeller), or null. */
  boostCounters: { type: CounterType; count: number } | null;
  /** Why the boosts can't be paid with what they may be paid from (too few hosted counters or stealth credits), or null. */
  boostBlocked: string | null;
  /**
   * Set when the breaker can't break all the asked subroutines in this encounter, whatever the credits: how many it can
   * (Slap Vandal's one use an encounter; the ice's own limit: Akhet, Hammer).
   */
  breakLimit: { count: number; oncePerEncounter: boolean } | null;
  breakSteps: number[][];
  breakCost: number;
  breakCredits: number;
  totalCredits: number;
  /** Credits the Runner loses for breaking them (Gold Farmer). */
  lostCredits: number;
  /** Credits to hold before starting: the total, plus what is lost before the last break is paid. */
  creditsNeeded: number;
  /** True when the breaker needs 2+ boosts to match strength and can pay for them in credits or counters (not discard). */
  canBoostToMatch: boolean;
}

/**
 * Pure encounter cost planner for one installed icebreaker against one piece of ice.
 * Computes exact credit boosts needed to match strength and minimum BREAK_SUBROUTINE calls
 * (respecting `breakMax`) so EncounterPanel can offer one-click "Boost to match", "Break all",
 * and a total "Pass: Zc" cost pill. The plan is a sequence of actions, so every limit that a later step could hit counts
 * here, not only the first step's legality: hosted counters, stealth credits, uses per encounter, the ice's break limits.
 */
export function planBreakerEncounter(
  state: GameState,
  ice: CardInstance,
  breaker: CardInstance,
  unbrokenIndices?: number[],
): BreakerEncounterPlan | null {
  const script = breakerScript(breaker);
  if (!script) return null;

  const currentIceTypes = iceSubtypes(ice, state);
  const bTypes = scriptBreakerTypes(breaker);
  const matchesType =
    script.breaks === 'any' || bTypes.length === 0 || bTypes.some(t => currentIceTypes.includes(t));
  const interfaceBlocked = script.canInterface?.(state, breaker, ice) ?? null;

  const targetStrength = iceStrength(state, ice);
  const currentStrength = breakerStrength(state, breaker);
  const strGap = Math.max(0, targetStrength - currentStrength);

  const boostAmount = script.boostAmount(state, breaker);
  const boostCost = boostCostOf(state, breaker);
  const creditBoostable = !script.boostDiscard && boostAmount > 0 && Number.isFinite(boostCost);

  let boostsNeeded = 0;
  let boostCredits = 0;
  let boostStrGain = 0;
  let boostCounters: BreakerEncounterPlan['boostCounters'] = null;
  let boostBlocked: string | null = null;
  if (strGap > 0) {
    if (creditBoostable) {
      boostsNeeded = Math.ceil(strGap / boostAmount);
      boostCredits = boostsNeeded * boostCost;
      boostStrGain = boostsNeeded * boostAmount;
      if (script.boostCounter) {
        boostCounters = { type: script.boostCounter, count: boostsNeeded };
        const left = counters(breaker, script.boostCounter);
        if (left < boostsNeeded) boostBlocked = `Needs ${boostsNeeded} ${script.boostCounter} for +${strGap} str (${left} left)`;
      } else if (script.boostStealthOnly && state.activeRun) {
        // Before a run the stealth cards that pay only during runs are not counted yet, so nothing is refused then
        const stealth = stealthCredits(state, breaker);
        if (stealth < boostCredits) boostBlocked = `Needs ${boostCredits}c from stealth cards (have ${stealth}c)`;
      }
      if (boostBlocked) boostCredits = Infinity;
    } else {
      boostsNeeded = Infinity;
      boostCredits = Infinity;
      boostStrGain = 0;
    }
  }

  const subs = iceSubroutines(state, ice);
  const encounter = state.activeRun?.encounter;
  const unbroken =
    unbrokenIndices ??
    (encounter && encounter.iceId === ice.instanceId
      ? subs.map((_, i) => i).filter(i => !encounter.broken[i])
      : subs.map((_, i) => i));

  const stepsOf = (size: number): number[][] => {
    const steps: number[][] = [];
    for (let i = 0; i < unbroken.length; i += size) steps.push(unbroken.slice(i, i + size));
    return steps;
  };
  const stepsCost = (steps: number[][]) => steps.reduce((sum, step) => sum + breakUseCost(state, breaker, step.length), 0);
  // The printed ability's uses, or the cheaper second ability's where the script offers one now (Euler's 0 the turn it is installed)
  const printedSteps = stepsOf(Math.max(1, script.breakMax));
  const alt = script.altBreak?.(state, breaker);
  const altSteps = alt && alt.max > 0 ? stepsOf(alt.max) : null;
  const breakSteps = altSteps && stepsCost(altSteps) < stepsCost(printedSteps) ? altSteps : printedSteps;

  const perEncounter = script.breakUsesPerEncounter;
  const allowedByUses = perEncounter === undefined ? Infinity : perEncounter * script.breakMax;
  const breakable = Math.min(allowedByUses, breakableTogether(state, ice, breaker, unbroken).length);
  const breakLimit = breakable < unbroken.length ? { count: breakable, oncePerEncounter: perEncounter === 1 && breakable === allowedByUses } : null;

  const lossPerSub = activeIceScript(state, ice)?.breakLoses ?? 0;
  const firstPrinted = lossPerSub ? grantedBefore(state, ice) : 0;
  const printedCount = lossPerSub ? iceScript(ice)?.subroutines.length ?? 0 : 0;
  const lossOf = (indices: number[]) => lossPerSub * indices.filter(i => i >= firstPrinted && i < firstPrinted + printedCount).length;
  const lostCredits = lossOf(breakSteps.flat());
  const lostBeforeLast = lossOf(breakSteps.slice(0, -1).flat());

  const breakCost = breakUseCost(state, breaker, 1);
  // breakMax 0: it breaks with a card ability of its own, not this action (Matryoshka)
  const creditBreakable = !script.breakCounter && script.breakMax > 0 && Number.isFinite(script.breakCost(state, breaker));
  const breakCredits =
    breakSteps.length === 0 ? 0 : creditBreakable ? stepsCost(breakSteps) : Infinity;

  const totalCredits =
    matchesType && !interfaceBlocked && !breakLimit && Number.isFinite(boostCredits) && Number.isFinite(breakCredits)
      ? boostCredits + breakCredits
      : Infinity;

  const canBoostToMatch =
    matchesType &&
    !interfaceBlocked &&
    !boostBlocked &&
    Number.isFinite(boostsNeeded) &&
    boostsNeeded > 1 &&
    creditBoostable;

  return {
    matchesType,
    interfaceBlocked,
    strGap,
    boostAmount,
    boostCost,
    boostsNeeded,
    boostStrGain,
    boostCredits,
    boostCounters,
    boostBlocked,
    breakLimit,
    breakSteps,
    breakCost,
    breakCredits,
    totalCredits,
    lostCredits,
    creditsNeeded: totalCredits + lostBeforeLast,
    canBoostToMatch,
  };
}

/** Credits the Runner can spend on this breaker's abilities now, with those only programs may use (Mantle). */
export const creditsForBreaker = (state: GameState, breaker: CardInstance): number =>
  availableCredits(state, 'runner', abilityPurpose(breaker));

/**
 * Viewer-safe hover summary for a server's Run button: counts protecting ice and summarizes
 * known break costs for rezzed ice without ever leaking unrezzed hidden ice details.
 */
export function serverRunPreview(
  state: GameState,
  server: ServerState,
  canCorpPeek: boolean,
): string {
  const totalIce = server.ice.length;
  if (totalIce === 0) {
    if (server.isRemote) {
      const rootCount = server.root.length;
      return rootCount > 0
        ? `Unprotected (0 ice) · ${rootCount} installed ${rootCount === 1 ? 'card' : 'cards'} in root`
        : 'Unprotected (0 ice)';
    }
    return 'Unprotected (0 ice)';
  }

  const rezzedIce: CardInstance[] = [];
  let unrezzedCount = 0;
  let seenUnrezzedCount = 0;
  // Outermost to innermost (top of server.ice down to 0)
  for (let i = server.ice.length - 1; i >= 0; i--) {
    const ice = server.ice[i];
    if (ice.isRezzed || ice.faceUp) {
      rezzedIce.push(ice);
    } else {
      unrezzedCount += 1;
      if (!canCorpPeek && ice.runnerKnows) seenUnrezzedCount += 1;
    }
  }

  const parts: string[] = [];
  if (rezzedIce.length > 0 && unrezzedCount > 0) {
    const seenNote = seenUnrezzedCount > 0 ? `, ${seenUnrezzedCount} seen` : '';
    parts.push(`${totalIce} ice (${rezzedIce.length} rezzed, ${unrezzedCount} unrezzed${seenNote})`);
  } else if (rezzedIce.length > 0) {
    parts.push(`${totalIce} rezzed ice`);
  } else {
    const seenNote = seenUnrezzedCount > 0 ? ` (${seenUnrezzedCount} seen)` : '';
    parts.push(`${unrezzedCount} unrezzed ice${seenNote}`);
  }

  if (rezzedIce.length === 0) return parts[0];

  const breakers = installedIcebreakers(state);
  const credits = availableCredits(state, 'runner');
  let knownTotal = 0;
  let allRezzedBreakable = true;
  /** Hosted counters the best breakers spend on boosts across this server's ice, by breaker. */
  const countersSpent = new Map<CardInstance, number>();
  let countersShort = false;

  for (const ice of rezzedIce) {
    const def = cardDef(ice);
    const str = iceStrength(state, ice);
    const subsCount = iceSubroutines(state, ice).length;
    const allSubs = Array.from({ length: subsCount }, (_, idx) => idx);
    let best: { breaker: CardInstance; cost: number; counters: BreakerEncounterPlan['boostCounters'] } | null = null;
    for (const breaker of breakers) {
      const plan = planBreakerEncounter(state, ice, breaker, allSubs);
      if (!plan || !Number.isFinite(plan.totalCredits)) continue;
      if (!best || plan.totalCredits < best.cost) {
        best = { breaker, cost: plan.totalCredits, counters: plan.boostCounters };
      }
    }
    if (best) {
      knownTotal += best.cost;
      parts.push(`${def.title} (STR ${str}): ${cardDef(best.breaker).title} ${best.counters ? `${best.counters.count} ${best.counters.type} + ` : ''}${best.cost}c`);
      if (best.counters) {
        const spent = (countersSpent.get(best.breaker) ?? 0) + best.counters.count;
        countersSpent.set(best.breaker, spent);
        if (spent > counters(best.breaker, best.counters.type)) countersShort = true;
      }
    } else {
      allRezzedBreakable = false;
      parts.push(`${def.title} (STR ${str}): no breaker`);
    }
  }

  if (countersShort) {
    parts.push('Not enough hosted counters for all of it');
  } else if (rezzedIce.length > 1 && allRezzedBreakable) {
    parts.push(
      knownTotal <= credits
        ? `Rezzed total: ${knownTotal}c (have ${credits}c)`
        : `Rezzed total: ${knownTotal}c (short ${knownTotal - credits}c)`,
    );
  } else if (rezzedIce.length === 1 && allRezzedBreakable && knownTotal > credits) {
    parts.push(`Short ${knownTotal - credits}c (have ${credits}c)`);
  }

  return parts.join(' · ');
}
