import {
  availableCredits,
  boostCostOf,
  breakerScript,
  breakerStrength,
  breakUseCost,
  cardDef,
  iceStrength,
  iceSubroutines,
  iceSubtypes,
  installedIcebreakers,
} from '../core';
import type { CardInstance } from '../core/types/card';
import type { GameState, ServerState } from '../core/types/state';
import { scriptBreakerTypes } from './components/IceTypeIcons';

interface BreakerEncounterPlan {
  matchesType: boolean;
  interfaceBlocked: string | null;
  strGap: number;
  boostAmount: number;
  boostCost: number;
  boostsNeeded: number;
  boostStrGain: number;
  boostCredits: number;
  breakSteps: number[][];
  breakCost: number;
  breakCredits: number;
  totalCredits: number;
  /** True when the breaker needs 2+ credit boosts to match strength and uses credits (not discard). */
  canBoostToMatch: boolean;
  /** True when the breaker already matches strength, needs 2+ break actions, and uses credits (not counters). */
  canBreakAll: boolean;
}

/**
 * Pure encounter cost planner for one installed icebreaker against one piece of ice.
 * Computes exact credit boosts needed to match strength and minimum BREAK_SUBROUTINE calls
 * (respecting `breakMax`) so EncounterPanel can offer one-click "Boost to match", "Break all",
 * and a total "Pass: Zc" cost pill.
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
  if (strGap > 0) {
    if (creditBoostable) {
      boostsNeeded = Math.ceil(strGap / boostAmount);
      boostCredits = boostsNeeded * boostCost;
      boostStrGain = boostsNeeded * boostAmount;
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

  const breakCost = breakUseCost(state, breaker, 1);
  const creditBreakable = !script.breakCounter && Number.isFinite(script.breakCost(state, breaker));
  const breakCredits =
    breakSteps.length === 0 ? 0 : creditBreakable ? stepsCost(breakSteps) : Infinity;

  const totalCredits =
    matchesType && !interfaceBlocked && Number.isFinite(boostCredits) && Number.isFinite(breakCredits)
      ? boostCredits + breakCredits
      : Infinity;

  const canBoostToMatch =
    matchesType &&
    !interfaceBlocked &&
    Number.isFinite(boostsNeeded) &&
    boostsNeeded > 1 &&
    creditBoostable;

  const canBreakAll =
    matchesType &&
    !interfaceBlocked &&
    strGap === 0 &&
    breakSteps.length > 1 &&
    creditBreakable;

  return {
    matchesType,
    interfaceBlocked,
    strGap,
    boostAmount,
    boostCost,
    boostsNeeded,
    boostStrGain,
    boostCredits,
    breakSteps,
    breakCost,
    breakCredits,
    totalCredits,
    canBoostToMatch,
    canBreakAll,
  };
}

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

  for (const ice of rezzedIce) {
    const def = cardDef(ice);
    const str = iceStrength(state, ice);
    const subsCount = iceSubroutines(state, ice).length;
    const allSubs = Array.from({ length: subsCount }, (_, idx) => idx);
    let best: { title: string; cost: number } | null = null;
    for (const breaker of breakers) {
      const plan = planBreakerEncounter(state, ice, breaker, allSubs);
      if (!plan || !Number.isFinite(plan.totalCredits)) continue;
      if (!best || plan.totalCredits < best.cost) {
        best = { title: cardDef(breaker).title, cost: plan.totalCredits };
      }
    }
    if (best) {
      knownTotal += best.cost;
      parts.push(`${def.title} (STR ${str}): ${best.title} ${best.cost}c`);
    } else {
      allRezzedBreakable = false;
      parts.push(`${def.title} (STR ${str}): no breaker`);
    }
  }

  if (rezzedIce.length > 1 && allRezzedBreakable) {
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
