import { createContext, useContext } from 'react';
import { CardInstance } from '../core/types/card';
import { GameState } from '../core/types/state';
import { cardDef, getCardDefinition } from '../core/cards';
import { getCardScript } from '../core/scripts';
import { breakerStrength, iceStrength } from '../core/engine/ice';
import { availableCredits, counters, creditSources, installedIce, onceKey, rezCost } from '../core/engine/cardEffects';
import { playableHostZones, runnerInstallCost } from '../core/engine/actions/install';
import { playCost } from '../core/engine/actions/play';
import { findCardAnywhere } from '../core/engine/helpers';
import { RunFlag, runFlagOf } from '../core/engine/flags';
import { abilityUsedKey } from '../core/engine/actions/ability';
import { abilitiesLost } from '../core/engine/lostAbilities';

/** Provides the live GameState to CardView, CardPopout, and ServerColumn without prop-drilling. */
export const GameStateContext = createContext<GameState | null>(null);
export const useLiveGameState = () => useContext(GameStateContext);

interface LiveCardModifiers {
  cost?: { current: number; printed: number; label: 'Install cost' | 'Play cost' | 'Rez cost' };
  strength?: { current: number; printed: number; onceInstalled?: boolean };
}

interface RunPoolBreakdown {
  total: number;
  pool: number;
  bonus: number;
  poolLocked: boolean;
  sources: { label: string; amount: number }[];
}

/**
 * Computes spendable credit pools during an active run when they differ from a
 * player's normal credit pool (e.g. Overclock, Bad Publicity, Methuselah,
 * Touchstone, Aircheck locking the Runner's pool, or Corp's Mahkota Langit Grid
 * on the attacked server).
 */
export function runCreditPools(state: GameState): { runner?: RunPoolBreakdown; corpRez?: RunPoolBreakdown } {
  const run = state.activeRun;
  if (!run || run.accessOnly) return {};
  const out: { runner?: RunPoolBreakdown; corpRez?: RunPoolBreakdown } = {};

  // 1. Runner spendable run pool
  const runnerSources: { label: string; amount: number }[] = [];
  if ((run.badPublicityCredits ?? 0) > 0) {
    runnerSources.push({ label: 'bad publicity', amount: run.badPublicityCredits! });
  }
  if (run.bonusCredits > 0) {
    const eventTitle = run.eventCode ? getCardDefinition(run.eventCode).title : 'run bonus';
    runnerSources.push({ label: eventTitle, amount: run.bonusCredits });
  }
  for (const src of creditSources(state, 'runner', { kind: 'other' })) {
    const amt = counters(src, 'credit');
    if (amt > 0) runnerSources.push({ label: cardDef(src).title, amount: amt });
  }
  const runnerBonus = runnerSources.reduce((n, s) => n + s.amount, 0);
  const poolLocked = runFlagOf(run, RunFlag.poolLocked) > 0;
  const runnerTotal = availableCredits(state, 'runner');
  if (runnerTotal !== state.runner.credits || poolLocked || runnerSources.length > 0) {
    out.runner = {
      total: runnerTotal,
      pool: state.runner.credits,
      bonus: runnerBonus,
      poolLocked,
      sources: runnerSources,
    };
  }

  // 2. Corp server-specific rez pool on the attacked server (e.g. Mahkota Langit Grid).
  // Inspect only rezzed cards in the server's root so we never leak whether an unrezzed root card is an asset vs. agenda.
  const server = state.corp.servers[run.server];
  if (server) {
    const corpSources: { label: string; amount: number }[] = [];
    for (const rootCard of server.root) {
      if (!rootCard.isRezzed) continue;
      const script = getCardScript(rootCard.cardCode);
      const amt = counters(rootCard, 'credit');
      if (amt > 0 && script?.recurringCredits && script?.paysFor) {
        corpSources.push({ label: cardDef(rootCard).title, amount: amt });
      }
    }
    const corpBonus = corpSources.reduce((n, s) => n + s.amount, 0);
    if (corpBonus > 0) {
      out.corpRez = {
        total: state.corp.credits + corpBonus,
        pool: state.corp.credits,
        bonus: corpBonus,
        poolLocked: false,
        sources: corpSources,
      };
    }
  }

  return out;
}

export interface ActiveRunEventReadout {
  /** Card code of the active run event. */
  cardCode: string;
  /** Display title of the event. */
  title: string;
  /** Live CardInstance (in the Runner's Heap) for click-to-inspect. */
  card: CardInstance | null;
  /** Numeric counter/tally value used for change animations. */
  count: number;
  /** Compact readout pill shown on the right of the slim strip. */
  readout: string;
  /** Full explanatory tooltip on hover. */
  tooltip: string;
  /** Visual accent tone matching the mechanic. */
  tone: 'amber' | 'violet' | 'emerald' | 'cyan';
  /** Leading icon kind (power counter, credit, or ice-passed). */
  icon: 'power' | 'credit' | 'ice';
}

const RAINDROPS_CUT_STONE = '33068';
const SPREE = '34086';
const BAHIA_BANDS = '34030';
const BRAVADO = '26074';
const INTO_THE_DEPTHS = '33023';

function findActiveRunEventCard(state: GameState, code: string): CardInstance | null {
  const run = state.activeRun;
  if (!run) return null;
  const effect = run.runEffects.find(e => e.cardCode === code && e.instanceId);
  if (effect?.instanceId) {
    const found = findCardAnywhere(state, effect.instanceId);
    if (found) return found;
  }
  // Fallback to the most recently played copy in the public Runner heap
  for (let i = state.runner.heap.length - 1; i >= 0; i--) {
    if (state.runner.heap[i].cardCode === code) return state.runner.heap[i];
  }
  return null;
}

/**
 * Computes a compact live readout for active Runner run events whose mid-run
 * counters or tallies would otherwise stay hidden in the Heap (Raindrops Cut
 * Stone, Spree, Bahia Bands trash credits, Bravado, Into the Depths).
 * Reads only public RunView / Heap state so it is safe for both seats.
 */
export function activeRunEventReadout(state: GameState): ActiveRunEventReadout | null {
  const run = state.activeRun;
  if (!run || run.accessOnly) return null;

  const hasEvent = (code: string) =>
    run.eventCode === code || run.runEffects.some(e => e.cardCode === code);

  if (hasEvent(RAINDROPS_CUT_STONE)) {
    const card = findActiveRunEventCard(state, RAINDROPS_CUT_STONE);
    const n = runFlagOf(run, RunFlag.subroutineResolved);
    return {
      cardCode: RAINDROPS_CUT_STONE,
      title: getCardDefinition(RAINDROPS_CUT_STONE).title,
      card,
      count: n,
      readout: n > 0 ? `${n} power · draw ${n} + 3c` : '0 power · +3c on end',
      tooltip: `Raindrops Cut Stone: ${n} power counter${n === 1 ? '' : 's'} (${n} subroutine${n === 1 ? '' : 's'} resolved this run). Draw ${n} and gain 3 credits when the run ends.`,
      tone: 'amber',
      icon: 'power',
    };
  }

  if (hasEvent(SPREE)) {
    const card = findActiveRunEventCard(state, SPREE);
    const n = card ? counters(card, 'power') : 0;
    return {
      cardCode: SPREE,
      title: getCardDefinition(SPREE).title,
      card,
      count: n,
      readout: `${n} power left`,
      tooltip: `Spree: ${n} hosted power counter${n === 1 ? '' : 's'} remaining to host an installed trojan on ice protecting this server.`,
      tone: 'violet',
      icon: 'power',
    };
  }

  // Bahia Bands only needs a strip once the Runner chose its 4 trash-only credits mode
  for (const hostId of run.trashCreditHosts ?? []) {
    const card = findCardAnywhere(state, hostId) ?? null;
    if (!card) continue;
    const amt = counters(card, 'credit');
    if (amt <= 0) continue;
    const title = cardDef(card).title;
    return {
      cardCode: card.cardCode,
      title,
      card,
      count: amt,
      readout: `${amt}c trash only`,
      tooltip: `${title}: ${amt} hosted credit${amt === 1 ? '' : 's'} usable only to pay trash costs for the remainder of this run.`,
      tone: 'emerald',
      icon: 'credit',
    };
  }
  if (hasEvent(BAHIA_BANDS)) {
    const card = findActiveRunEventCard(state, BAHIA_BANDS);
    const amt = card ? counters(card, 'credit') : 0;
    if (amt > 0) {
      return {
        cardCode: BAHIA_BANDS,
        title: getCardDefinition(BAHIA_BANDS).title,
        card,
        count: amt,
        readout: `${amt}c trash only`,
        tooltip: `Bahia Bands: ${amt} hosted credit${amt === 1 ? '' : 's'} usable only to pay trash costs for the remainder of this run.`,
        tone: 'emerald',
        icon: 'credit',
      };
    }
  }

  if (hasEvent(BRAVADO)) {
    const card = findActiveRunEventCard(state, BRAVADO);
    const passed = card ? runFlagOf(run, `bravado-passed:${card.instanceId}`) : run.icePassed;
    return {
      cardCode: BRAVADO,
      title: getCardDefinition(BRAVADO).title,
      card,
      count: passed,
      readout: `${passed} passed · +${6 + passed}c`,
      tooltip: `Bravado: ${passed} piece${passed === 1 ? '' : 's'} of ice passed this run. Gain ${6 + passed} credits when the run ends.`,
      tone: 'cyan',
      icon: 'ice',
    };
  }

  if (hasEvent(INTO_THE_DEPTHS)) {
    const card = findActiveRunEventCard(state, INTO_THE_DEPTHS);
    const modes = Math.min(3, run.icePassed);
    return {
      cardCode: INTO_THE_DEPTHS,
      title: getCardDefinition(INTO_THE_DEPTHS).title,
      card,
      count: modes,
      readout: `${modes}/3 mode${modes === 1 ? '' : 's'} on success`,
      tooltip: `Into the Depths: ${run.icePassed} piece${run.icePassed === 1 ? '' : 's'} of ice passed this run (${modes} of 3 modes if successful).`,
      tone: 'cyan',
      icon: 'ice',
    };
  }

  return null;
}

/**
 * Hypothetical state with this program in the rig, for breakers that count
 * installed icebreakers "including this one" (Echelon, Unity) while in the grip.
 */
function withInstalled(state: GameState, card: CardInstance): GameState {
  return { ...state, runner: { ...state.runner, rig: { ...state.runner.rig, programs: [...state.runner.rig.programs, card] } } };
}

/**
 * Computes any active cost or strength delta on `card` relative to its printed numbers.
 * Returns undefined fields when the live stat equals the printed stat, so the UI only
 * badges cards whose numbers are actively modified.
 */
export function liveCardModifiers(state: GameState, card: CardInstance): LiveCardModifiers {
  const liveCard = findCardAnywhere(state, card.instanceId) ?? card;
  const def = cardDef(liveCard);
  const script = getCardScript(liveCard.cardCode);
  const out: LiveCardModifiers = {};

  const inRig =
    state.runner.rig.programs.some(p => p.instanceId === liveCard.instanceId) ||
    state.runner.rig.hardware.some(h => h.instanceId === liveCard.instanceId) ||
    state.runner.rig.resources.some(r => r.instanceId === liveCard.instanceId);
  const inGrip =
    state.runner.grip.some(c => c.instanceId === liveCard.instanceId) ||
    playableHostZones(state).some(z => z.some(c => c.instanceId === liveCard.instanceId));
  const inHq = state.corp.hq.some(c => c.instanceId === liveCard.instanceId);
  const inIce = installedIce(state).some(i => i.instanceId === liveCard.instanceId);
  const inRoot = Object.values(state.corp.servers).some(s => s.root.some(r => r.instanceId === liveCard.instanceId));

  // 1. Cost modifiers (install cost in grip, play cost in grip/HQ, rez cost on unrezzed installed Corp card)
  if (inGrip && ['program', 'hardware', 'resource'].includes(def.type_code) && def.cost != null) {
    const current = runnerInstallCost(state, liveCard);
    if (current !== def.cost) out.cost = { current, printed: def.cost, label: 'Install cost' };
  } else if (((inGrip && def.type_code === 'event') || (inHq && def.type_code === 'operation')) && def.cost != null) {
    const current = playCost(state, liveCard);
    if (current !== def.cost) out.cost = { current, printed: def.cost, label: 'Play cost' };
  } else if ((inIce || inRoot) && !liveCard.isRezzed && def.cost != null && ['ice', 'asset', 'upgrade'].includes(def.type_code)) {
    const current = rezCost(state, liveCard);
    if (current !== def.cost) out.cost = { current, printed: def.cost, label: 'Rez cost' };
  }

  // 2. Strength modifiers (installed breaker, breaker in grip, or installed ice)
  if (script?.breaker && def.strength != null) {
    if (inRig) {
      const current = breakerStrength(state, liveCard);
      if (current !== def.strength) out.strength = { current, printed: def.strength };
    } else if (inGrip) {
      const current = breakerStrength(withInstalled(state, liveCard), liveCard);
      if (current !== def.strength) out.strength = { current, printed: def.strength, onceInstalled: true };
    }
  } else if (inIce && liveCard.isRezzed && def.type_code === 'ice' && def.strength != null) {
    const current = iceStrength(state, liveCard);
    if (current !== def.strength) out.strength = { current, printed: def.strength };
  }

  return out;
}

/**
 * What a card's variable numbers come to right now ("+1 strength for each
 * fracter in your heap" and the like), for the hover zoom. Every value comes
 * from the engine's own functions or the card script's liveValue, never a
 * second copy of the card's formula. `card` must be the instance from `state`.
 */
export function liveValues(state: GameState, card: CardInstance): string[] {
  const def = cardDef(card);
  const script = getCardScript(card.cardCode);
  const lines: string[] = [];
  const inRig = state.runner.rig.programs.some(p => p.instanceId === card.instanceId);
  const inGrip = state.runner.grip.some(c => c.instanceId === card.instanceId);

  if (script?.breaker) {
    if (!inRig && !inGrip) return lines;
    // Static strength abilities apply only while the card is active (rule 9.4.1), so from the grip
    // say what the strength would be once installed
    const view = inRig ? state : withInstalled(state, card);
    const strength = breakerStrength(view, card);
    if (script.breaker.strengthModifier || strength !== (def.strength ?? 0)) {
      lines.push(`${inRig ? 'Strength' : 'Strength once installed'}: ${strength} (printed ${def.strength ?? 0})`);
    }
    const live = script.liveValue?.(view, card);
    if (live) lines.push(live);
  } else {
    const live = script?.liveValue?.(state, card);
    if (live) lines.push(live);
  }

  if (script?.ice?.strengthModifier && installedIce(state).some(i => i.instanceId === card.instanceId)) {
    lines.push(`Strength: ${iceStrength(state, card)} (printed ${def.strength ?? 0})`);
  }

  if (inGrip && ['program', 'hardware', 'resource'].includes(def.type_code)) {
    const cost = runnerInstallCost(state, card);
    if (cost !== (def.cost ?? 0)) lines.push(`Install cost now: ${cost}[credit] (printed ${def.cost ?? 0})`);
  }
  return lines;
}

/** Whether `card` is currently installed on a Corp server (protecting ice or in a server root). */
export function isInstalledCorpCard(state: GameState, card: CardInstance): boolean {
  return (
    installedIce(state).some(i => i.instanceId === card.instanceId) ||
    Object.values(state.corp.servers).some(s => s.root.some(r => r.instanceId === card.instanceId))
  );
}

/**
 * Computes only the card script's dynamic `liveValue` readout (e.g. Fermenter cash-out,
 * Urtica net damage, Unity X-value), omitting printed/modified Cost and Strength lines
 * that CardPopout and CardZoomModal already display in their stat badges.
 */
export function liveScriptValue(state: GameState, card: CardInstance): string | null {
  const liveCard = findCardAnywhere(state, card.instanceId) ?? card;
  const script = getCardScript(liveCard.cardCode);
  if (!script?.liveValue) return null;
  if (script.breaker) {
    const inRig = state.runner.rig.programs.some(p => p.instanceId === liveCard.instanceId);
    const inGrip = state.runner.grip.some(c => c.instanceId === liveCard.instanceId);
    if (!inRig && !inGrip) return null;
    const view = inRig ? state : withInstalled(state, liveCard);
    return script.liveValue(view, liveCard) ?? null;
  }
  return script.liveValue(state, liveCard) ?? null;
}

export type TurnLimitStatus = 'armed' | 'spent';

const TURN_LIMIT_CARD_TYPES = new Set(['asset', 'upgrade', 'agenda', 'hardware', 'resource', 'program', 'ice']);

/**
 * Returns `'armed'` or `'spent'` for an active faceup board permanent that has a once-per-turn
 * or "first time each turn" ability (`firstEachTurn`, `oncePerTurnSlots`, `turnLimitSpent` or `oncePerTurn`), or `null` otherwise.
 * Matches Netrunner's per-turn reset rules (`state.turnFlags` clears on every turn transition).
 */
export function cardTurnLimitStatus(state: GameState, card: CardInstance): TurnLimitStatus | null {
  const def = cardDef(card);
  if (!TURN_LIMIT_CARD_TYPES.has(def.type_code)) return null;
  const script = getCardScript(card.cardCode);
  if (!script) return null;

  let corpServerId: string | null = null;
  let active = false;
  if (def.side_code === 'corp') {
    if (state.corp.scoreArea.some(c => c.instanceId === card.instanceId)) {
      active = true;
    } else {
      for (const [serverId, server] of Object.entries(state.corp.servers)) {
        if (server.root.some(c => c.instanceId === card.instanceId)) {
          corpServerId = serverId;
          active = card.isRezzed || Boolean(card.faceUp && script.installFaceUpOnly);
          break;
        }
        if (server.ice.some(c => c.instanceId === card.instanceId)) {
          corpServerId = serverId;
          active = card.isRezzed || Boolean(card.faceUp && script.installFaceUpOnly);
          break;
        }
      }
    }
  } else {
    const { programs, hardware, resources } = state.runner.rig;
    active =
      programs.some(c => c.instanceId === card.instanceId) ||
      hardware.some(c => c.instanceId === card.instanceId) ||
      resources.some(c => c.instanceId === card.instanceId) ||
      (state.runner.scoreArea.some(c => c.instanceId === card.instanceId) &&
        Boolean(script.activeInRunnerScoreArea?.(state, card)));
  }

  if (!active || abilitiesLost(state, card)) return null;

  let totalCaps = 0;
  let armedCaps = 0;

  if (script.firstEachTurn) {
    totalCaps += 1;
    const globalCount = state.turnFlags[`first:${card.cardCode}`] ?? 0;
    const bucketCount = corpServerId ? (state.turnFlags[`first:${card.cardCode}@${corpServerId}`] ?? 0) : 0;
    if (globalCount === 0 && bucketCount === 0) armedCaps += 1;
  }

  for (let slot = 0; slot < (script.oncePerTurnSlots ?? 0); slot++) {
    totalCaps += 1;
    if (!state.turnFlags[onceKey(card, slot)]) armedCaps += 1;
  }

  if (script.turnLimitSpent) {
    totalCaps += 1;
    if (!script.turnLimitSpent(state, card)) armedCaps += 1;
  }

  if (script.abilities) {
    for (let i = 0; i < script.abilities.length; i++) {
      const ability = script.abilities[i];
      if (!ability.oncePerTurn) continue;
      if (ability.fromArchives || ability.fromHQ || ability.fromRun || ability.runnerScoreAreaOnly) continue;
      totalCaps += 1;
      if ((state.turnFlags[abilityUsedKey(card.instanceId, i)] ?? 0) === 0) armedCaps += 1;
    }
  }

  if (totalCaps === 0) return null;
  return armedCaps > 0 ? 'armed' : 'spent';
}


