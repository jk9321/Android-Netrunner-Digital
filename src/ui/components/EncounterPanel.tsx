import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  availableCredits,
  boostCostOf,
  breakUseCost,
  GameAction,
  GameState,
  breakerScript,
  breakerStrength,
  cardDef,
  encounteredIce,
  findCardAnywhere,
  getCardScript,
  iceScript,
  iceStrength,
  iceSubroutines,
  iceSubtypes,
  installedIcebreakers,
} from '../../core';
import { legalFor, useSeat } from '../seat';
import { ChevronRight, Eye, Play } from 'lucide-react';
import { ClickIcon, Credits, SubroutineIcon } from './CreditIcon';
import { Keyword } from './Keyword';
import { IceTypeIcons, breakerTypes } from './IceTypeIcons';
import { StatTumbler } from './StatTumbler';
import { creditsForBreaker, planBreakerEncounter } from '../encounterPlan';
import { useIceBroken, useSubroutineDelta } from '../tableFx';

/** Retro terminal bracketed indicator: `[ ]` empty, `[■]` filled square when selected, `[×]` when broken. */
export function TerminalSubBox({ state }: { state: 'unchecked' | 'checked' | 'broken' }) {
  const bracketTone =
    state === 'checked'
      ? 'text-pink-300'
      : state === 'broken'
        ? 'text-emerald-500/80'
        : 'text-slate-500';
  return (
    <span
      aria-hidden="true"
      data-terminal-box={state}
      className={`inline-flex items-center justify-center font-mono text-[11px] leading-none shrink-0 select-none transition-colors ${bracketTone}`}
    >
      <span>[</span>
      {state === 'broken' ? (
        <span className="mx-[2px] w-[7px] h-[7px] inline-flex items-center justify-center text-[9px] font-bold leading-none text-emerald-400">
          ×
        </span>
      ) : (
        <span
          className={`mx-[2px] w-[7px] h-[7px] rounded-[1px] transition-colors ${
            state === 'checked'
              ? 'bg-pink-400 shadow-[0_0_6px_rgba(244,114,182,0.85)]'
              : 'bg-transparent'
          }`}
        />
      )}
      <span>]</span>
    </span>
  );
}

/** Crisp up-arrow icon for icebreaker strength boosts. */
function BoostIcon({ className = 'inline w-3 h-3 mr-1 -mt-0.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M12 19V5" />
      <path d="M5 12l7-7 7 7" />
    </svg>
  );
}

/** Crisp severed-bar icon for breaking ice subroutines. */
function BreakIcon({ className = 'inline w-3 h-3 mr-1 -mt-0.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3 12h5.5" />
      <path d="M15.5 12H21" />
      <path d="M9.5 18l5-12" />
    </svg>
  );
}

interface EncounterPanelProps {
  state: GameState;
  onAction: (action: GameAction) => void;
  /** Show the encounter without the Runner's buttons (the Corp is watching). */
  readOnly?: boolean;
  /** Stack breaker/ability labels tightly to fit narrow sidebar widths cleanly. */
  compact?: boolean;
  /**
   * Pin the merged ice header + checkable subroutines at the top while only the tool/ability
   * controls scroll underneath (used in the docked sidebar and mobile run sheet).
   */
  pinnedSubroutines?: boolean;
  /** Opens card details for the encountered ice from the merged header. */
  onInspectIce?: () => void;
  /** Optional wrapper around the scrollable body in pinnedSubroutines mode (e.g. ScrollEdgeContainer). */
  renderScrollBody?: (body: React.ReactNode) => React.ReactNode;
  /** Chrome theme matching the host panel (Corp Obsidian Glass vs Runner terminal). */
  corpTheme?: boolean;
}

/** Ansel 2.0 loses 2 clicks to break up to 2 subroutines; other bioroids lose 1 click for 1. */
function clickBreakLabel(cb?: { clicks: number; max: number }): string {
  const { clicks, max } = cb ?? { clicks: 1, max: 1 };
  if (clicks === 1 && max === 1) return 'Bioroid: spend a click';
  return `Bioroid: spend ${clicks} clicks, break up to ${max}`;
}

function sameEncounterAction(a: GameAction, b: GameAction): boolean {
  if (a.type !== b.type || a.player !== b.player) return false;
  if (a.type === 'BOOST_BREAKER' && b.type === 'BOOST_BREAKER') {
    return a.breakerInstanceId === b.breakerInstanceId;
  }
  if (a.type === 'BREAK_SUBROUTINE' && b.type === 'BREAK_SUBROUTINE') {
    return (
      a.breakerInstanceId === b.breakerInstanceId &&
      a.subroutineIndices.length === b.subroutineIndices.length &&
      a.subroutineIndices.every((idx, i) => idx === b.subroutineIndices[i])
    );
  }
  if (a.type === 'BIOROID_BREAK' && b.type === 'BIOROID_BREAK') {
    const ai = a.subroutineIndices ?? [a.subroutineIndex];
    const bi = b.subroutineIndices ?? [b.subroutineIndex];
    return ai.length === bi.length && ai.every((idx, i) => idx === bi[i]);
  }
  return false;
}

function toBioroidAction(indices: number[]): GameAction {
  const sorted = [...indices].sort((a, b) => a - b);
  return sorted.length === 1
    ? { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: sorted[0] }
    : { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: sorted[0], subroutineIndices: sorted };
}

function chunkIndices(indices: number[], maxPerStep: number): number[][] {
  const size = Math.max(1, maxPerStep);
  const out: number[][] = [];
  for (let i = 0; i < indices.length; i += size) out.push(indices.slice(i, i + size));
  return out;
}

/** What a plan's boosts and breaks cost together, hosted counters named beside the credits (Propeller: "2 power + 1c"). */
function costOf(counters: { type: string; count: number } | null, credits: number, lost = 0): React.ReactNode {
  return (
    <>
      {counters && `${counters.count} ${counters.type}`}
      {counters && credits > 0 && ' + '}
      {(!counters || credits > 0) && <Credits amount={credits} />}
      {lost > 0 && <>, lose <Credits amount={lost} /></>}
    </>
  );
}

interface CommitPlan {
  feasible: boolean;
  needsBoost: boolean;
  actions: GameAction[];
  /** Compact pill cost summary (e.g. "2c", "1 virus", "2 clicks"). */
  pillCost: React.ReactNode;
  /** Detailed cost label rendered inside the commit button. */
  costNode: React.ReactNode;
  /** Numeric credit cost for auto-selecting the cheapest tool (Infinity for non-credit/infeasible). */
  rankCost: number;
  breakMax: number;
  /** Short explanation when the commit button is disabled. */
  disabledReason: string | null;
}

/**
 * Break window for the ice being encountered: shows checkable subroutines pinned at the top
 * and a compact unified breaker selector + live commit bar below so every subroutine stays
 * visible on screen without combinatorial Break 1/2/1+2 button walls.
 */
export const EncounterPanel: React.FC<EncounterPanelProps> = ({
  state,
  onAction,
  readOnly = false,
  compact = false,
  pinnedSubroutines = false,
  onInspectIce,
  renderScrollBody,
  corpTheme = false,
}) => {
  const seat = useSeat();
  const encounter = state.activeRun?.encounter;
  const ice = encounteredIce(state);
  const brokenFx = useIceBroken(ice?.instanceId ?? null);
  const subDeltaFx = useSubroutineDelta(ice?.instanceId ?? null);
  const encounterKey = encounter && ice ? `${state.turnNumber}:${ice.instanceId}:${state.activeRun?.icePassed ?? 0}` : '';

  // Scoped per encounter so moving to the next ice starts fresh with no stale selections.
  const [wrongTypeExpandedKey, setWrongTypeExpandedKey] = useState<string | null>(null);
  const [selectionState, setSelectionState] = useState<{ key: string; indices: number[] }>({ key: '', indices: [] });
  const [toolChoice, setToolChoice] = useState<{ key: string; id: string | null }>({ key: '', id: null });

  const showWrongType = wrongTypeExpandedKey === encounterKey;
  // Keep bioroid tool visible once offered in this encounter even after clicks/credits run out.
  const shownBioroidKey = useRef<string>('');
  // Sequential action queue for "Boost to match", "Break all", and multi-step selective breaks:
  // dispatches one step per settled state transition so online sockets and Manual Payment stay in lockstep.
  const batchRef = useRef<{ key: string; lastState: GameState; actions: GameAction[] }>({
    key: '',
    lastState: state,
    actions: [],
  });

  const legal = useMemo(
    () => (readOnly || !encounter || !ice ? [] : legalFor(seat, 'runner')),
    [readOnly, encounter, ice, seat],
  );

  useEffect(() => {
    const q = batchRef.current;
    if (q.actions.length === 0) return;
    if (!encounterKey || q.key !== encounterKey || readOnly || state.pendingPrompts.length > 0 || encounter?.resolvingIndex !== null) {
      q.actions = [];
      return;
    }
    if (state === q.lastState) return;
    const [next, ...rest] = q.actions;
    // A break of an exact set the list doesn't spell out (it lists interchangeable subroutines by count when there are
    // many: Orca against Starlit Knight) is the seat's to judge
    const matched = legal.find(a => sameEncounterAction(a, next)) ?? (next.type === 'BREAK_SUBROUTINE' && seat.can(next) ? next : undefined);
    if (!matched) {
      q.actions = [];
      return;
    }
    q.actions = rest;
    q.lastState = state;
    onAction(matched);
  }, [state, encounterKey, readOnly, encounter?.resolvingIndex, legal, onAction, seat]);

  if (!encounter || !ice) return null;

  const subs = iceSubroutines(state, ice);
  const currentIceTypes = iceSubtypes(ice, state);
  const targetStrength = iceStrength(state, ice);
  const runnerCredits = availableCredits(state, 'runner');
  const unbrokenIndices = subs.map((_, i) => i).filter(i => !encounter.broken[i]);
  const allSubroutinesBroken = subs.length > 0 && unbrokenIndices.length === 0;

  // Prune any checked subroutine that was broken or outside the current encounter
  const selectedSubs =
    selectionState.key === encounterKey
      ? selectionState.indices.filter(i => i >= 0 && i < subs.length && !encounter.broken[i]).sort((a, b) => a - b)
      : [];
  const targetIndices = selectedSubs.length > 0 ? selectedSubs : unbrokenIndices;

  const toggleSub = (idx: number) => {
    if (readOnly || encounter.broken[idx]) return;
    setSelectionState(prev => {
      const base = prev.key === encounterKey ? prev.indices.filter(i => !encounter.broken[i]) : [];
      const next = base.includes(idx) ? base.filter(i => i !== idx) : [...base, idx].sort((a, b) => a - b);
      return { key: encounterKey, indices: next };
    });
  };
  const clearSelection = () => setSelectionState({ key: encounterKey, indices: [] });

  const dispatchAction = (action: GameAction) => {
    batchRef.current.actions = [];
    onAction(action);
  };
  const dispatchBatch = (actions: GameAction[]) => {
    if (actions.length === 0) return;
    const [first, ...rest] = actions;
    batchRef.current = { key: encounterKey, lastState: state, actions: rest };
    onAction(first);
  };

  const btn =
    'px-2 py-1 rounded-[2px] text-[11px] font-mono font-bold border border-b-2 active:translate-y-[1px] active:border-b-[1px] transition-all disabled:opacity-40 disabled:active:translate-y-0 disabled:active:border-b-2';
  const abilityActions = legal.filter(
    (a): a is Extract<GameAction, { type: 'USE_ABILITY' }> => a.type === 'USE_ABILITY',
  );
  const breakerIds = new Set(installedIcebreakers(state).map(b => b.instanceId));

  // A breaker's own abilities (Hantu: spend a virus counter for +2 strength)
  // sit in its focused bar rather than under "Card abilities".
  const abilityButton = (a: (typeof abilityActions)[number], k: number, compactLabel: boolean) => {
    const card = findCardAnywhere(state, a.cardInstanceId);
    const ability = card && getCardScript(card.cardCode)?.abilities?.[a.abilityIndex];
    if (!card || !ability) return null;
    const warning = ability.warning?.({ state, card, side: cardDef(card).side_code });
    const effect = ability.label.split(':').slice(1).join(':').trim().replace(/\.$/, '');
    const shared = !compactLabel && abilityActions.filter(o => o.cardInstanceId === a.cardInstanceId && !breakerIds.has(o.cardInstanceId)).length > 1;
    const cost = [ability.credits ? `${ability.credits} credits` : '', ability.trashSelf ? 'trash' : ''].filter(Boolean).join(', ');
    const counterSuffix = ability.counters
      ? ` (${card.tokens[ability.counters.type] ?? 0} left)`
      : '';
    const text = !compactLabel
      ? shared
        ? `${cardDef(card).title}: ${ability.label.replace(/\.$/, '')}${cost ? ` (${cost})` : ''}${counterSuffix}`
        : `${cardDef(card).title}${counterSuffix}`
      : ability.counters && effect
        ? `Spend ${ability.counters.count} ${ability.counters.type}: ${effect} (${card.tokens[ability.counters.type] ?? 0} left)`
        : ability.label.replace(/\.$/, '');
    return (
      <button key={`ab-${a.cardInstanceId}-${a.abilityIndex}-${k}`} onClick={() => dispatchAction(a)} className={`${btn} bg-lime-950 border-lime-700 text-lime-200 hover:bg-lime-900`} title={[ability.label, warning].filter(Boolean).join('\n')}>
        <Play className="inline w-3 h-3 mr-1 -mt-0.5" />
        {text}
        {warning && <span className="text-amber-300 font-normal" data-testid="ability-warning">{` — ${warning}`}</span>}
      </button>
    );
  };

  // Evaluate each installed breaker once so matching breakers sort stably ahead of AI/wrong-type.
  const allBreakerRows = installedIcebreakers(state).map((breaker, order) => {
    const script = breakerScript(breaker);
    const actions = legal.filter(
      a => (a.type === 'BREAK_SUBROUTINE' || a.type === 'BOOST_BREAKER') && a.breakerInstanceId === breaker.instanceId,
    );
    const own = abilityActions.filter(a => a.cardInstanceId === breaker.instanceId);
    const bTypes = breakerTypes(breaker);
    const isAiBreaker = script?.breaks === 'any';
    const matchesExactSubtype = !isAiBreaker && bTypes.length > 0 && bTypes.some(t => currentIceTypes.includes(t));
    const matchesType = isAiBreaker || bTypes.length === 0 || matchesExactSubtype;
    const hasBreakAction = actions.some(a => a.type === 'BREAK_SUBROUTINE');
    const isCollapsibleWrongType = !matchesType && !hasBreakAction && own.length === 0;
    const sortTier = matchesExactSubtype ? 0 : matchesType ? 1 : 2;
    return { breaker, script, actions, own, bTypes, matchesType, isCollapsibleWrongType, sortTier, order };
  });

  const primaryBreakerRows = allBreakerRows
    .filter(r => !r.isCollapsibleWrongType)
    .sort((a, b) => a.sortTier - b.sortTier || a.order - b.order);
  const wrongTypeBreakerRows = allBreakerRows.filter(r => r.isCollapsibleWrongType);
  const wrongTypeNames = wrongTypeBreakerRows.map(r => cardDef(r.breaker).title).join(', ');

  const bioroidActions = legal.filter(a => a.type === 'BIOROID_BREAK');
  if (!readOnly && bioroidActions.length > 0) shownBioroidKey.current = encounterKey;
  const showBioroid = !readOnly && (bioroidActions.length > 0 || shownBioroidKey.current === encounterKey);
  const otherAbilities = abilityActions.filter(a => !breakerIds.has(a.cardInstanceId));

  /** Computes the exact break/boost+break commit plan for one icebreaker against `targetIndices`. */
  const evaluateBreakerCommit = (row: (typeof allBreakerRows)[number]): CommitPlan => {
    const { breaker, script, actions, matchesType } = row;
    const bStr = breakerStrength(state, breaker);
    const strGap = Math.max(0, targetStrength - bStr);
    const boostAction = actions.find(a => a.type === 'BOOST_BREAKER');
    const fullPlan = planBreakerEncounter(state, ice, breaker, targetIndices);
    const breakMax = Math.max(1, script?.breakMax ?? 1);
    const breakerCredits = creditsForBreaker(state, breaker);

    if (targetIndices.length === 0) {
      return {
        feasible: false,
        needsBoost: false,
        actions: [],
        pillCost: '✓',
        costNode: 'All broken',
        rankCost: Infinity,
        breakMax,
        disabledReason: 'All broken',
      };
    }
    if (!script || !fullPlan || !matchesType) {
      return {
        feasible: false,
        needsBoost: false,
        actions: [],
        pillCost: '—',
        costNode: 'Wrong type',
        rankCost: Infinity,
        breakMax,
        disabledReason: 'Wrong type',
      };
    }
    if (fullPlan.interfaceBlocked) {
      return {
        feasible: false,
        needsBoost: false,
        actions: [],
        pillCost: '—',
        costNode: fullPlan.interfaceBlocked,
        rankCost: Infinity,
        breakMax,
        disabledReason: fullPlan.interfaceBlocked,
      };
    }

    const stepIndices = fullPlan.breakSteps;
    const breakActions: GameAction[] = stepIndices.map(indices => ({
      type: 'BREAK_SUBROUTINE',
      player: 'runner',
      breakerInstanceId: breaker.instanceId,
      subroutineIndices: indices,
    }));

    // It can't break them all this encounter, whatever is paid (a breaker that can't reach the strength says that instead)
    if (fullPlan.breakLimit && Number.isFinite(fullPlan.boostsNeeded)) {
      const { count, oncePerEncounter } = fullPlan.breakLimit;
      return {
        feasible: false,
        needsBoost: strGap > 0,
        actions: [],
        pillCost: count > 0 ? `max ${count}` : '—',
        costNode: 'Unavailable',
        rankCost: Infinity,
        breakMax,
        disabledReason:
          count > 0
            ? `Select up to ${count} sub${count === 1 ? '' : 's'} (${oncePerEncounter ? 'one use' : 'limit'} per encounter)`
            : seat.reason(breakActions[0]) ?? 'Unavailable',
      };
    }

    // Counter-spending breakers (Audrey v2, Revolver, etc.)
    if (script.breakCounter) {
      const cType = script.breakCounter;
      const avail = breaker.tokens[cType] ?? 0;
      const maxUses = script.breakOrTrashSelf ? avail + 1 : avail;
      const uses = breakActions.length;
      const willTrash = Boolean(script.breakOrTrashSelf && uses > avail);
      const countersSpent = Math.min(avail, uses);
      const costText = willTrash
        ? countersSpent > 0
          ? `${countersSpent} ${cType} + trash`
          : 'trash'
        : `${uses} ${cType}`;
      const pillLabel = willTrash ? 'trash' : `${avail} ${cType}`;

      if (strGap > 0) {
        // Can boost via credits then spend counters
        const canBoostAndBreak =
          Number.isFinite(fullPlan.boostCredits) &&
          !!boostAction &&
          breakerCredits >= fullPlan.boostCredits &&
          uses <= maxUses;
        if (canBoostAndBreak) {
          const boostActions: GameAction[] = Array.from({ length: fullPlan.boostsNeeded }, () => ({
            type: 'BOOST_BREAKER' as const,
            player: 'runner' as const,
            breakerInstanceId: breaker.instanceId,
          }));
          return {
            feasible: true,
            needsBoost: true,
            actions: [...boostActions, ...breakActions],
            pillCost: pillLabel,
            costNode: <><Credits amount={fullPlan.boostCredits} /> + {costText}</>,
            rankCost: fullPlan.boostCredits + (willTrash ? 50 : 0.1 * uses),
            breakMax,
            disabledReason: null,
          };
        }
        return {
          feasible: false,
          needsBoost: true,
          actions: [],
          pillCost: `-${strGap} str`,
          costNode: `Needs +${strGap} str`,
          rankCost: Infinity,
          breakMax,
          disabledReason: fullPlan.boostBlocked ?? `Boost +${strGap} str first`,
        };
      }

      const firstLegal = breakActions.length > 0 && actions.some(a => sameEncounterAction(a, breakActions[0]));
      if (firstLegal && uses <= maxUses) {
        return {
          feasible: true,
          needsBoost: false,
          actions: breakActions,
          pillCost: pillLabel,
          costNode: costText,
          rankCost: willTrash ? 50 : 0.1 * uses,
          breakMax,
          disabledReason: null,
        };
      }
      const maxSubs = maxUses * breakMax;
      return {
        feasible: false,
        needsBoost: false,
        actions: [],
        pillCost: pillLabel,
        costNode: costText,
        rankCost: Infinity,
        breakMax,
        disabledReason:
          maxSubs > 0 && targetIndices.length > maxSubs
            ? `Select up to ${maxSubs} sub${maxSubs === 1 ? '' : 's'} (${avail} ${cType} left)`
            : seat.reason(breakActions[0]) ?? `Needs ${cType} counter`,
      };
    }

    // Standard credit-breaking icebreakers
    if (strGap > 0) {
      const canBoostAndBreak =
        Number.isFinite(fullPlan.totalCredits) &&
        !!boostAction &&
        breakerCredits >= fullPlan.creditsNeeded &&
        breakActions.length > 0;
      if (canBoostAndBreak) {
        const boostActions: GameAction[] = Array.from({ length: fullPlan.boostsNeeded }, () => ({
          type: 'BOOST_BREAKER' as const,
          player: 'runner' as const,
          breakerInstanceId: breaker.instanceId,
        }));
        return {
          feasible: true,
          needsBoost: true,
          actions: [...boostActions, ...breakActions],
          pillCost: costOf(fullPlan.boostCounters, fullPlan.totalCredits),
          costNode: costOf(fullPlan.boostCounters, fullPlan.totalCredits, fullPlan.lostCredits),
          rankCost: fullPlan.totalCredits,
          breakMax,
          disabledReason: null,
        };
      }
      const minBreakCost = breakUseCost(state, breaker, 1);
      const canAffordOne =
        Number.isFinite(fullPlan.boostCredits) &&
        Number.isFinite(minBreakCost) &&
        breakerCredits >= fullPlan.boostCredits + minBreakCost;
      const reason = Number.isFinite(fullPlan.totalCredits)
        ? breakerCredits < fullPlan.creditsNeeded
          ? selectedSubs.length === 0 && canAffordOne
            ? `Tap subs to pick (need ${fullPlan.creditsNeeded}c for all, have ${breakerCredits}c)`
            : `Need ${fullPlan.creditsNeeded}c (have ${breakerCredits}c)`
          : `Needs +${strGap} str`
        : fullPlan.boostBlocked
          ? fullPlan.boostBlocked
        : row.own.length > 0 && !Number.isFinite(fullPlan.boostsNeeded)
          ? `Boost with ${cardDef(breaker).title} ability first`
          : `Needs +${strGap} str`;
      return {
        feasible: false,
        needsBoost: true,
        actions: [],
        pillCost: Number.isFinite(fullPlan.totalCredits) ? costOf(fullPlan.boostCounters, fullPlan.totalCredits) : `-${strGap} str`,
        costNode: Number.isFinite(fullPlan.totalCredits) ? costOf(fullPlan.boostCounters, fullPlan.totalCredits) : `Needs +${strGap} str`,
        rankCost: Infinity,
        breakMax,
        disabledReason: reason,
      };
    }

    // Already at strength: verify legality against engine legal actions (respects stealth credits & ice break restrictions)
    const firstLegal = breakActions.length > 0 && actions.some(a => sameEncounterAction(a, breakActions[0]));
    const affordable = Number.isFinite(fullPlan.breakCredits) && breakerCredits >= fullPlan.creditsNeeded;
    if (firstLegal && affordable) {
      return {
        feasible: true,
        needsBoost: false,
        actions: breakActions,
        pillCost: <Credits amount={fullPlan.breakCredits} />,
        costNode: costOf(null, fullPlan.breakCredits, fullPlan.lostCredits),
        rankCost: fullPlan.breakCredits,
        breakMax,
        disabledReason: null,
      };
    }

    const firstReason = breakActions[0] ? seat.reason(breakActions[0]) : null;
    const minBreakCost = breakUseCost(state, breaker, 1);
    const reason =
      !affordable && Number.isFinite(fullPlan.breakCredits)
        ? selectedSubs.length === 0 && Number.isFinite(minBreakCost) && breakerCredits >= minBreakCost
          ? `Tap subs to pick (need ${fullPlan.creditsNeeded}c for all, have ${breakerCredits}c)`
          : `Need ${fullPlan.creditsNeeded}c (have ${breakerCredits}c)`
        : script.breakMax < 1
          ? `Break with ${cardDef(breaker).title}'s own ability`
          : firstReason ?? 'Unavailable';
    return {
      feasible: false,
      needsBoost: false,
      actions: [],
      pillCost: Number.isFinite(fullPlan.breakCredits) ? <Credits amount={fullPlan.breakCredits} /> : '—',
      costNode: Number.isFinite(fullPlan.breakCredits) ? <Credits amount={fullPlan.breakCredits} /> : 'Unavailable',
      rankCost: Infinity,
      breakMax,
      disabledReason: reason,
    };
  };

  /** Computes the commit plan for Bioroid click-break or N-Pot credit-break. */
  const evaluateBioroidCommit = (): CommitPlan => {
    const creditBreak = iceScript(ice)?.runnerBreakCost;
    const cb = iceScript(ice)?.clickBreak ?? { clicks: 1, max: 1 };
    const maxPerUse = creditBreak !== undefined ? 1 : cb.max;
    const steps = chunkIndices(targetIndices, maxPerUse);
    const bioActions = steps.map(toBioroidAction);
    const firstLegal = bioActions.length > 0 && bioroidActions.some(a => sameEncounterAction(a, bioActions[0]));

    if (creditBreak !== undefined) {
      const totalCredits = bioActions.length * creditBreak;
      const ok = firstLegal && runnerCredits >= totalCredits;
      const reason = ok
        ? null
        : selectedSubs.length === 0 && runnerCredits >= creditBreak
          ? `Tap subs to pick (need ${totalCredits}c for all, have ${runnerCredits}c)`
          : `Need ${totalCredits}c (have ${runnerCredits}c)`;
      return {
        feasible: ok,
        needsBoost: false,
        actions: bioActions,
        pillCost: <Credits amount={totalCredits} />,
        costNode: <Credits amount={totalCredits} />,
        rankCost: ok ? totalCredits + 0.5 : Infinity,
        breakMax: 1,
        disabledReason: reason,
      };
    }

    const totalClicks = bioActions.length * cb.clicks;
    const ok = firstLegal && state.runner.clicks >= totalClicks;
    const clickText = `${totalClicks} ${totalClicks === 1 ? 'click' : 'clicks'}`;
    const maxSubsWithClicks = Math.floor(state.runner.clicks / cb.clicks) * cb.max;
    const reason = ok
      ? null
      : selectedSubs.length === 0 && maxSubsWithClicks > 0
        ? `Select up to ${maxSubsWithClicks} sub${maxSubsWithClicks === 1 ? '' : 's'} (${state.runner.clicks} ${state.runner.clicks === 1 ? 'click' : 'clicks'} left)`
        : `Need ${clickText} (have ${state.runner.clicks})`;
    return {
      feasible: ok,
      needsBoost: false,
      actions: bioActions,
      pillCost: (
        <span className="inline-flex items-center gap-0.5">
          {totalClicks}
          <ClickIcon className="w-2.5 h-2.5" />
        </span>
      ),
      costNode: (
        <span className="inline-flex items-center gap-0.5">
          <ClickIcon className="w-3 h-3" />
          {clickText}
        </span>
      ),
      rankCost: ok ? 100 + totalClicks : Infinity,
      breakMax: cb.max,
      disabledReason: reason,
    };
  };

  type EncounterTool =
    | { id: string; kind: 'breaker'; row: (typeof allBreakerRows)[number]; commit: CommitPlan }
    | { id: 'bioroid'; kind: 'bioroid'; creditBreak: number | undefined; clickBreak: { clicks: number; max: number }; commit: CommitPlan };

  const tools: EncounterTool[] = [
    ...primaryBreakerRows.map(row => ({
      id: row.breaker.instanceId,
      kind: 'breaker' as const,
      row,
      commit: evaluateBreakerCommit(row),
    })),
    ...(showBioroid
      ? [
          {
            id: 'bioroid' as const,
            kind: 'bioroid' as const,
            creditBreak: iceScript(ice)?.runnerBreakCost,
            clickBreak: iceScript(ice)?.clickBreak ?? { clicks: 1, max: 1 },
            commit: evaluateBioroidCommit(),
          },
        ]
      : []),
  ];

  // Auto-select the best matching tool while keeping explicit user choices sticky during the encounter.
  const defaultToolId = (() => {
    if (tools.length === 0) return null;
    const feasible = tools.filter(t => t.commit.feasible);
    if (feasible.length > 0) {
      const sorted = [...feasible].sort((a, b) => {
        const aTier = a.kind === 'breaker' ? a.row.sortTier : 3;
        const bTier = b.kind === 'breaker' ? b.row.sortTier : 3;
        return a.commit.rankCost - b.commit.rankCost || aTier - bTier;
      });
      return sorted[0].id;
    }
    return tools[0].id;
  })();

  const activeToolId =
    toolChoice.key === encounterKey && toolChoice.id && tools.some(t => t.id === toolChoice.id)
      ? toolChoice.id
      : defaultToolId;
  const activeTool = tools.find(t => t.id === activeToolId) ?? null;

  // Non-focused breakers with usable paid abilities surface under Card abilities so nothing is hidden behind a pill.
  const extraBreakerAbilities = primaryBreakerRows
    .filter(r => r.breaker.instanceId !== activeToolId && r.own.length > 0)
    .flatMap(r => r.own);
  const allExtraAbilities = [...otherAbilities, ...extraBreakerAbilities];

  const canCheckSubs = !readOnly && unbrokenIndices.length > 0 && tools.length > 0;

  const subDeltaBadge = subDeltaFx && (
    <span
      key={`sub-delta-${subDeltaFx.seq}`}
      data-testid="subroutine-delta-badge"
      data-sub-delta={subDeltaFx.delta}
      className={`fx-sub-delta-badge ml-1 inline-flex items-center px-1.5 py-px rounded-[2px] border text-[10px] font-mono font-bold uppercase tracking-wider ${
        subDeltaFx.delta > 0
          ? 'bg-amber-950/90 border-amber-400/70 text-amber-300'
          : 'bg-rose-950/90 border-rose-400/70 text-rose-300'
      }`}
    >
      {subDeltaFx.delta > 0 ? `+${subDeltaFx.delta}` : `−${Math.abs(subDeltaFx.delta)}`} Sub{Math.abs(subDeltaFx.delta) === 1 ? '' : 's'}
    </span>
  );

  const subroutineItems = subs.map((sub, i) => {
    const isBroken = Boolean(encounter.broken[i]);
    const justBroke = Boolean(brokenFx?.indices.includes(i));
    const justGained = Boolean(subDeltaFx && subDeltaFx.delta > 0 && i >= subs.length - subDeltaFx.delta);
    const isChecked = !isBroken && selectedSubs.includes(i);

    const corpWatch = corpTheme && readOnly;
    const subDelayMs = corpTheme ? 45 + Math.min(i, 5) * 50 : 55 + Math.min(i, 5) * 55;
    const subCascadeDelay = { animationDelay: `${subDelayMs}ms` };
    const subEnterClass = corpTheme ? 'fx-enc-sub-in' : 'fx-runner-stdout';
    const subKey = justGained && subDeltaFx ? `sub-${encounterKey}-${i}-gained-${subDeltaFx.seq}` : `sub-${encounterKey}-${i}`;

    if (isBroken) {
      return (
        <li
          key={subKey}
          data-testid={`encounter-sub-${i}`}
          data-broken="true"
          data-sub-gained={justGained ? 'true' : undefined}
          style={justBroke ? undefined : subCascadeDelay}
          className={`relative overflow-hidden flex items-center gap-1.5 text-xs font-mono px-2 py-1 border ${
            corpWatch
              ? 'rounded-[5px] border-rose-500/30 bg-rose-950/25 text-rose-300/80'
              : 'rounded-[2px] border-emerald-800/80 bg-emerald-950/40 text-emerald-400'
          } ${justBroke ? 'fx-sub-broken-flash' : subEnterClass}`}
        >
          {!corpTheme && !justBroke && (
            <span
              aria-hidden="true"
              style={subCascadeDelay}
              className="pointer-events-none absolute left-0 top-0.5 bottom-0.5 w-[3px] bg-emerald-400 fx-runner-stdout-tick z-10"
            />
          )}
          {canCheckSubs && <TerminalSubBox state="broken" />}
          {corpWatch ? (
            <span className="text-[10px] font-bold tracking-wider text-rose-400 shrink-0">BROKEN</span>
          ) : (
            <SubroutineIcon className="w-3 h-3 shrink-0 text-emerald-500/70" />
          )}
          <span className="min-w-0 flex-1 leading-snug line-through">{sub.label}</span>
          {justBroke && brokenFx && (
            <span
              key={`slash-${brokenFx.seq}-${i}`}
              data-testid={`sub-break-slash-${i}`}
              aria-hidden="true"
              className="fx-sub-slash pointer-events-none absolute inset-x-1 top-1/2 h-[2px] bg-cyan-300 shadow-[0_0_8px_rgba(34,211,238,0.95)]"
            />
          )}
        </li>
      );
    }

    if (canCheckSubs) {
      return (
        <li
          key={subKey}
          data-sub-gained={justGained ? 'true' : undefined}
          style={justGained ? undefined : subCascadeDelay}
          className={`relative ${justGained ? 'fx-sub-gained' : subEnterClass}`}
        >
          {!corpTheme && !justGained && (
            <span
              aria-hidden="true"
              style={subCascadeDelay}
              className="pointer-events-none absolute left-0 top-0.5 bottom-0.5 w-[3px] bg-cyan-400 fx-runner-stdout-tick z-10"
            />
          )}
          <button
            type="button"
            data-testid={`encounter-sub-${i}`}
            aria-pressed={isChecked}
            onClick={() => toggleSub(i)}
            title={isChecked ? 'Click to unselect subroutine' : 'Click to pick this subroutine to break'}
            className={`w-full text-left flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-[2px] border transition-colors ${
              isChecked
                ? 'border-pink-400 bg-pink-950/55 text-pink-100 ring-1 ring-pink-400/35'
                : 'border-slate-700/90 bg-black/40 hover:border-slate-500 hover:bg-slate-900/70 text-slate-200'
            }`}
          >
            <TerminalSubBox state={isChecked ? 'checked' : 'unchecked'} />
            <SubroutineIcon className="w-3 h-3 shrink-0 text-cyan-400" />
            <span className="min-w-0 flex-1 leading-snug">{sub.label}</span>
          </button>
        </li>
      );
    }

    return (
      <li
        key={subKey}
        data-testid={`encounter-sub-${i}`}
        data-sub-gained={justGained ? 'true' : undefined}
        style={justGained ? undefined : subCascadeDelay}
        className={`relative overflow-hidden flex items-center gap-1.5 text-xs font-mono px-2 py-1 border ${
          corpWatch
            ? 'rounded-[5px] border-sky-400/35 bg-sky-950/35 text-slate-100'
            : 'rounded-[2px] border-slate-700 bg-black/40 text-slate-200'
        } ${justGained ? 'fx-sub-gained' : subEnterClass}`}
      >
        {!corpTheme && !justGained && (
          <span
            aria-hidden="true"
            style={subCascadeDelay}
            className="pointer-events-none absolute left-0 top-0.5 bottom-0.5 w-[3px] bg-cyan-400 fx-runner-stdout-tick z-10"
          />
        )}
        {corpWatch ? (
          <span className="text-[10px] font-bold tracking-wider text-sky-300 shrink-0">ARMED</span>
        ) : (
          <SubroutineIcon className="w-3 h-3 shrink-0 text-cyan-400" />
        )}
        <span className="min-w-0 flex-1 leading-snug">{sub.label}</span>
      </li>
    );
  });

  /** Compact boost / own-ability row used for wrong-type expanded breakers (or readOnly listing). */
  const renderCompactBreakerInfo = (row: (typeof allBreakerRows)[number], includeActions: boolean) => {
    const { breaker, script, actions, own, bTypes, matchesType } = row;
    const bStr = breakerStrength(state, breaker);
    const hasEnoughStrength = bStr >= targetStrength;
    const strGap = Math.max(0, targetStrength - bStr);
    const boostCost = boostCostOf(state, breaker);
    const boostAction = actions.find(a => a.type === 'BOOST_BREAKER');
    const boostLabel = script?.boostDiscard
      ? 'discard'
      : script?.boostCounter
        ? `1 ${script.boostCounter}`
        : <Credits amount={boostCost} />;
    return (
      <div
        key={breaker.instanceId}
        data-scroll-item-id={`breaker-${breaker.instanceId}`}
        className="flex flex-wrap items-center justify-between gap-1.5 px-2 py-1 rounded-[2px] bg-slate-950/60 border border-slate-800/80 text-[11px] font-mono"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          <IceTypeIcons types={bTypes} side="breaker" row className="text-[10px] shrink-0" />
          <span className="truncate font-semibold text-slate-200" title={cardDef(breaker).title}>
            {cardDef(breaker).title}
          </span>
          <span className={`font-bold shrink-0 ${hasEnoughStrength ? 'text-emerald-400' : 'text-amber-400'}`}>
            str <StatTumbler value={bStr} />{' '}
            <span className="font-normal opacity-90">{hasEnoughStrength ? '✓' : `(-${strGap})`}</span>
          </span>
        </span>
        {includeActions && (
          <div className="flex flex-wrap items-center gap-1">
            {own.map((a, k) => abilityButton(a, k, true))}
            {boostAction && (
              <button
                type="button"
                onClick={() => dispatchAction(boostAction)}
                className={`${btn} bg-cyan-950 border-cyan-700 text-cyan-200 hover:bg-cyan-900`}
              >
                <BoostIcon />+{script?.boostAmount(state, breaker) ?? 0} strength ({boostLabel})
              </button>
            )}
            {actions.length === 0 && own.length === 0 && (
              <span className="text-[11px] text-slate-400" data-testid={`breaker-status-${breaker.instanceId}`}>
                {readOnly ? 'Waiting on Runner' : allSubroutinesBroken ? 'All broken' : !matchesType ? 'Wrong type' : 'Unavailable'}
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  /** Unified compact tool & commit card (Layout A: sits cleanly right below the pinned subroutines). */
  const renderUnifiedToolBox = () => {
    if (!activeTool) return null;

    // 1. Wrapping tool selector pills (only shown when 2+ tools exist so 1-breaker encounters stay ultra-trim)
    const toolPills = tools.length > 1 && (
      <div className="flex flex-wrap gap-1" data-testid="encounter-tool-pills">
        {tools.map(t => {
          const isSel = t.id === activeTool.id;
          if (t.kind === 'bioroid') {
            const label = t.creditBreak !== undefined ? 'Pay to break' : 'Clicks';
            return (
              <button
                key={t.id}
                type="button"
                data-testid="encounter-tool-bioroid"
                aria-pressed={isSel}
                onClick={() => setToolChoice({ key: encounterKey, id: t.id })}
                className={`px-1.5 py-0.5 rounded-[2px] border text-[10.5px] font-mono font-bold inline-flex items-center gap-1 transition-colors ${
                  isSel
                    ? 'border-amber-400 bg-amber-950/85 text-amber-100 ring-1 ring-amber-400/50'
                    : 'border-slate-700/80 bg-slate-900/75 text-slate-300 hover:border-slate-500'
                } ${!t.commit.feasible && !isSel ? 'opacity-60' : ''}`}
              >
                <span>{label}</span>
                <span className="opacity-85">{t.commit.pillCost}</span>
              </button>
            );
          }

          const { breaker, bTypes, script } = t.row;
          const bStr = breakerStrength(state, breaker);
          const atStr = bStr >= targetStrength;
          const strGap = Math.max(0, targetStrength - bStr);
          const isCounter = Boolean(script?.breakCounter);
          const selectedTone = isCounter
            ? 'border-emerald-400 bg-emerald-950/85 text-emerald-100 ring-1 ring-emerald-400/50'
            : 'border-pink-400 bg-pink-950/85 text-pink-100 ring-1 ring-pink-400/50';
          return (
            <button
              key={t.id}
              type="button"
              data-testid={`encounter-tool-${t.id}`}
              data-scroll-item-id={`breaker-${breaker.instanceId}`}
              aria-pressed={isSel}
              onClick={() => setToolChoice({ key: encounterKey, id: t.id })}
              className={`px-1.5 py-0.5 rounded-[2px] border text-[10.5px] font-mono font-bold inline-flex items-center gap-1 transition-colors ${
                isSel
                  ? selectedTone
                  : 'border-slate-700/80 bg-slate-900/75 text-slate-300 hover:border-slate-500'
              } ${!t.commit.feasible && !isSel ? 'opacity-60' : ''}`}
            >
              <IceTypeIcons types={bTypes} side="breaker" row className="text-[9px] shrink-0" />
              <span className="truncate max-w-[7.5rem]">{cardDef(breaker).title}</span>
              {!readOnly && <span className="opacity-85">{t.commit.pillCost}</span>}
              <span className={atStr ? 'text-emerald-400' : 'text-amber-300'}>
                {atStr ? '✓' : `(-${strGap})`}
              </span>
            </button>
          );
        })}
      </div>
    );

    // 2. Focused tool header + manual boost / own-ability controls
    let focusedHeader: React.ReactNode;
    if (activeTool.kind === 'breaker') {
      const { breaker, script, actions, own, bTypes, matchesType } = activeTool.row;
      const bStr = breakerStrength(state, breaker);
      const hasEnoughStrength = bStr >= targetStrength;
      const strGap = Math.max(0, targetStrength - bStr);
      const boostCost = boostCostOf(state, breaker);
      const breakCost = script ? breakUseCost(state, breaker, 1) : Infinity;
      const plan = planBreakerEncounter(state, ice, breaker);
      const breakerCredits = creditsForBreaker(state, breaker);
      const boostAction = actions.find(a => a.type === 'BOOST_BREAKER');
      const showBoostToMatch =
        !readOnly &&
        !!plan?.canBoostToMatch &&
        !!boostAction &&
        breakerCredits >= plan.boostCredits;
      const showPassPill =
        !readOnly &&
        !allSubroutinesBroken &&
        !!plan &&
        plan.matchesType &&
        !plan.interfaceBlocked &&
        Number.isFinite(plan.totalCredits) &&
        plan.breakSteps.length > 0;
      const unusedReason = (() => {
        if (readOnly) return 'Waiting on Runner';
        if (allSubroutinesBroken) return 'All broken';
        if (!matchesType) return 'Wrong type';
        if (!hasEnoughStrength) {
          if (plan?.boostBlocked) return plan.boostBlocked;
          if (Number.isFinite(boostCost) && breakerCredits < boostCost) {
            return `Needs +${strGap} str (need ${boostCost}c)`;
          }
          return `Needs +${strGap} str`;
        }
        if (Number.isFinite(breakCost) && breakerCredits < breakCost) {
          return `Need ${breakCost}c to break`;
        }
        return activeTool.commit.disabledReason ?? 'Unavailable';
      })();
      const boostLabel = script?.boostDiscard
        ? 'discard'
        : script?.boostCounter
          ? `1 ${script.boostCounter}`
          : <Credits amount={boostCost} />;

      focusedHeader = (
        <div
          data-scroll-item-id={tools.length === 1 ? `breaker-${breaker.instanceId}` : undefined}
          className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-mono"
        >
          <span className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
            <IceTypeIcons types={bTypes} side="breaker" row className="text-[10px] shrink-0" />
            <span className="truncate font-semibold text-slate-100" title={cardDef(breaker).title}>
              {cardDef(breaker).title}
            </span>
            <span
              className={`font-bold shrink-0 ${hasEnoughStrength ? 'text-emerald-400' : 'text-amber-400'}`}
              title={hasEnoughStrength ? `Meets ice strength (${targetStrength})` : `Below ice strength (${targetStrength})`}
            >
              str <StatTumbler value={bStr} />{' '}
              <span className="font-normal opacity-90">{hasEnoughStrength ? '✓' : `(-${strGap})`}</span>
            </span>
            {showPassPill && plan && (
              <span
                data-testid={`breaker-pass-cost-${breaker.instanceId}`}
                className={`text-[10px] font-bold px-1.5 py-px rounded-[2px] border shrink-0 ${
                  breakerCredits >= plan.creditsNeeded
                    ? 'bg-slate-900/90 border-slate-600/80 text-slate-200'
                    : 'bg-rose-950/60 border-rose-800/70 text-rose-300'
                }`}
                title={`Total cost to boost and break all remaining subroutines with ${cardDef(breaker).title}`}
              >
                Pass: {costOf(plan.boostCounters, plan.totalCredits)}
              </span>
            )}
          </span>

          <div className="flex flex-wrap items-center gap-1">
            {own.map((a, k) => abilityButton(a, k, true))}
            {!readOnly && boostAction && (script?.boostDiscard || script?.boostCounter || Number.isFinite(boostCost)) && (
              <button
                type="button"
                onClick={() => dispatchAction(boostAction)}
                className={`${btn} bg-cyan-950 border-cyan-700 text-cyan-200 hover:bg-cyan-900`}
              >
                <BoostIcon />+{script?.boostAmount(state, breaker) ?? 0} strength ({boostLabel})
              </button>
            )}
            {showBoostToMatch && plan && (
              <button
                type="button"
                data-testid={`boost-to-match-${breaker.instanceId}`}
                onClick={() =>
                  dispatchBatch(
                    Array.from({ length: plan.boostsNeeded }, () => ({
                      type: 'BOOST_BREAKER' as const,
                      player: 'runner' as const,
                      breakerInstanceId: breaker.instanceId,
                    })),
                  )
                }
                title={`Boost ${plan.boostsNeeded} times to reach strength ${bStr + plan.boostStrGain}`}
                className={`${btn} bg-cyan-900/90 border-cyan-400 text-cyan-100 hover:bg-cyan-800`}
              >
                <BoostIcon />
                Boost to match (+{plan.boostStrGain} str, {costOf(plan.boostCounters, plan.boostCredits)})
              </button>
            )}
            {actions.length === 0 && own.length === 0 && (
              <span className="text-[11px] font-mono text-slate-400" data-testid={`breaker-status-${breaker.instanceId}`}>
                {unusedReason}
              </span>
            )}
          </div>
        </div>
      );
    } else {
      focusedHeader = (
        <div className="flex items-center justify-between gap-1.5 text-[11px] font-mono text-amber-200">
          <span>
            {activeTool.creditBreak !== undefined ? (
              <>Pay <Credits amount={activeTool.creditBreak} /> per subroutine</>
            ) : (
              <>
                <ClickIcon className="inline w-3 h-3 mr-1 -mt-0.5" />
                {clickBreakLabel(activeTool.clickBreak)}
              </>
            )}
          </span>
        </div>
      );
    }

    // 3. Selection status / extra break slot hint (only when user has selected specific subroutines)
    const extraSlots =
      !readOnly &&
      selectedSubs.length > 0 &&
      activeTool.commit.breakMax > 1 &&
      selectedSubs.length % activeTool.commit.breakMax !== 0 &&
      selectedSubs.length < unbrokenIndices.length
        ? Math.min(
            unbrokenIndices.length - selectedSubs.length,
            activeTool.commit.breakMax - (selectedSubs.length % activeTool.commit.breakMax),
          )
        : 0;

    const selectionBar = !readOnly && selectedSubs.length > 0 && (
      <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono">
        <span className="text-slate-400">
          {selectedSubs.length} of {unbrokenIndices.length} selected
        </span>
        <span className="inline-flex items-center gap-2">
          {extraSlots > 0 && (
            <span data-testid="encounter-free-slot-hint" className="text-emerald-300 font-bold">
              +{extraSlots} available
            </span>
          )}
          <button
            type="button"
            data-testid="encounter-clear-selection"
            onClick={clearSelection}
            className="text-slate-400 hover:text-white underline"
          >
            Clear
          </button>
        </span>
      </div>
    );

    // 4. Primary Live Commit Button (Break all / Boost + Break all / Break N selected)
    let commitButton: React.ReactNode = null;
    if (!readOnly && unbrokenIndices.length > 0) {
      const { commit } = activeTool;
      const isSubset = selectedSubs.length > 0;
      const targetText = isSubset
        ? `Break ${selectedSubs.length} selected`
        : unbrokenIndices.length === 1
          ? 'Break subroutine'
          : 'Break all';
      const prefix = commit.needsBoost && commit.feasible ? 'Boost + ' : '';
      const testId =
        !isSubset && activeTool.kind === 'breaker'
          ? commit.needsBoost
            ? `boost-and-break-${activeTool.id}`
            : `break-all-${activeTool.id}`
          : 'encounter-break-commit';

      const toneCls =
        activeTool.kind === 'bioroid'
          ? 'bg-amber-900/90 border-amber-400 text-amber-100 hover:bg-amber-800'
          : activeTool.kind === 'breaker' && activeTool.row.script?.breakCounter
            ? 'bg-emerald-800/90 border-emerald-400 text-emerald-50 hover:bg-emerald-700'
            : 'bg-pink-800/90 border-pink-400 text-pink-50 hover:bg-pink-700';

      const toolName =
        activeTool.kind === 'breaker'
          ? cardDef(activeTool.row.breaker).title
          : activeTool.creditBreak !== undefined
            ? cardDef(ice).title
            : 'Bioroid';

      // Only show the commit button if it's actionable OR if the user checked specific subs OR if no separate status text was shown
      const hasSeparateStatus =
        activeTool.kind === 'breaker' &&
        activeTool.row.actions.length === 0 &&
        activeTool.row.own.length === 0;

      if (commit.feasible || isSubset || !hasSeparateStatus) {
        commitButton = (
          <button
            type="button"
            data-testid={testId}
            disabled={!commit.feasible}
            onClick={() => commit.feasible && dispatchBatch(commit.actions)}
            title={
              commit.feasible
                ? `Tap subroutines above to select specific ones, or click to ${prefix.toLowerCase()}${targetText.toLowerCase()} with ${toolName}`
                : commit.disabledReason ?? undefined
            }
            className={`w-full py-1.5 px-2.5 rounded-[2px] text-xs font-mono font-bold border border-b-2 active:translate-y-[1px] active:border-b-[1px] transition-all disabled:opacity-45 disabled:active:translate-y-0 disabled:active:border-b-2 disabled:cursor-not-allowed ${
              commit.feasible ? toneCls : 'bg-slate-900 border-slate-700 text-slate-400'
            }`}
          >
            {commit.feasible ? (
              <>
                {activeTool.kind === 'bioroid' && activeTool.creditBreak === undefined ? null : <BreakIcon />}
                {prefix}
                {targetText} ({commit.costNode})
                {tools.length > 1 && <span className="font-normal opacity-85"> · {toolName}</span>}
              </>
            ) : (
              commit.disabledReason ?? `Unavailable with ${toolName}`
            )}
          </button>
        );
      }
    }

    const commitDelayMs = 65 + Math.min(subs.length, 4) * 55;
    const commitDelay = { animationDelay: `${commitDelayMs}ms` };

    return (
      <div
        key={`commit-${encounterKey}`}
        data-testid="encounter-commit-box"
        style={commitDelay}
        className={`relative p-2 rounded-[2px] border space-y-1.5 ${
          corpTheme
            ? 'fx-enc-sub-in bg-white/[0.03] border-sky-300/20 rounded-[8px]'
            : 'fx-runner-stdout bg-[#0e1522] border-pink-900/60'
        }`}
      >
        {!corpTheme && (
          <span
            aria-hidden="true"
            style={commitDelay}
            className="pointer-events-none absolute left-0 top-0.5 bottom-0.5 w-[3px] bg-pink-400 fx-runner-stdout-tick z-10"
          />
        )}
        {toolPills}
        {focusedHeader}
        {selectionBar}
        {commitButton}
      </div>
    );
  };

  const hasBodyContent =
    tools.length > 0 ||
    wrongTypeBreakerRows.length > 0 ||
    allExtraAbilities.length > 0;

  const hasAboveAbilities = tools.length > 0;
  const hasAboveWrongType = tools.length > 0 || allExtraAbilities.length > 0;

  const encounterBody = (
    <>
      {renderUnifiedToolBox()}

      {allExtraAbilities.length > 0 && (
        <div
          className={`flex flex-wrap items-center gap-1.5 ${
            compact && (!pinnedSubroutines || hasAboveAbilities) ? 'border-t border-slate-800/80 pt-1.5' : ''
          }`}
        >
          <span className="text-[11px] font-mono text-slate-400 shrink-0">Card abilities:</span>
          {allExtraAbilities.map((a, k) => abilityButton(a, k, breakerIds.has(a.cardInstanceId)))}
        </div>
      )}

      {wrongTypeBreakerRows.length > 0 && (
        <div
          className={
            compact && (!pinnedSubroutines || hasAboveWrongType)
              ? 'border-t border-slate-800/80 pt-1.5'
              : !compact && hasAboveWrongType
                ? 'border-t border-slate-800/60 pt-2'
                : ''
          }
        >
          <button
            type="button"
            data-testid="wrong-type-breakers-toggle"
            aria-expanded={showWrongType}
            onClick={() => setWrongTypeExpandedKey(showWrongType ? null : encounterKey)}
            title={`Non-matching icebreakers: ${wrongTypeNames}`}
            className={`w-full flex items-center gap-1.5 px-2 py-1 text-xs font-mono text-slate-400 hover:text-slate-200 border transition-colors text-left ${
              corpTheme
                ? 'rounded-[6px] bg-white/[0.03] hover:bg-white/[0.06] border-sky-300/15'
                : 'rounded-[2px] bg-slate-950/70 hover:bg-slate-900 border-slate-800'
            }`}
          >
            <ChevronRight className={`w-3 h-3 shrink-0 transition-transform ${showWrongType ? 'rotate-90' : ''}`} />
            <span className="shrink-0 font-semibold text-slate-300">
              {`${wrongTypeBreakerRows.length} ${
                primaryBreakerRows.length > 0
                  ? wrongTypeBreakerRows.length === 1
                    ? 'other breaker'
                    : 'other breakers'
                  : wrongTypeBreakerRows.length === 1
                    ? 'breaker'
                    : 'breakers'
              } (wrong type)`}
            </span>
            <span className="truncate min-w-0 text-slate-500">· {wrongTypeNames}</span>
          </button>
          {showWrongType && (
            <div className="mt-1.5 space-y-1" data-testid="wrong-type-breakers-list">
              {wrongTypeBreakerRows.map(row => renderCompactBreakerInfo(row, !readOnly))}
            </div>
          )}
        </div>
      )}
    </>
  );

  if (pinnedSubroutines) {
    return (
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden" data-testid="encounter-panel">
        {/* Pinned merged ice header + checkable subroutines stay visible while tool/ability controls sit below */}
        <div
          data-testid="encounter-pinned-header"
          className={`${hasBodyContent ? 'shrink-0 max-h-[54%] border-b' : 'flex-1 min-h-0'} flex flex-col gap-1.5 px-2.5 py-2 ${
            corpTheme ? 'border-sky-300/15 bg-white/[0.025]' : 'border-pink-900/50 bg-[#080d14]'
          }`}
        >
          <div
            key={`enc-hdr-${encounterKey}`}
            style={corpTheme ? undefined : { animationDelay: '15ms' }}
            className={`relative flex items-center gap-1.5 min-w-0 shrink-0 text-xs font-mono ${
              corpTheme ? 'fx-enc-header-in' : 'fx-runner-stdout pl-1.5'
            }`}
          >
            {!corpTheme && (
              <span
                aria-hidden="true"
                style={{ animationDelay: '15ms' }}
                className="pointer-events-none absolute left-0 top-0.5 bottom-0.5 w-[3px] bg-pink-500 fx-runner-stdout-tick z-10"
              />
            )}
            <IceTypeIcons types={currentIceTypes} side="ice" row className="text-[10px] shrink-0" />
            <span
              className={`font-bold truncate min-w-0 flex-1 ${corpTheme ? 'text-sky-200 font-corp font-semibold' : 'text-pink-300'}`}
              title={cardDef(ice).title}
            >
              {cardDef(ice).title}
            </span>
            <span
              className="shrink-0 text-[11px] font-bold text-cyan-300 px-1.5 py-px rounded-[2px] border border-cyan-800/70 bg-cyan-950/60"
              title={`Ice strength: ${targetStrength}`}
            >
              <Keyword id="strength">STR</Keyword> {targetStrength}
            </span>
            {onInspectIce && (
              <button
                type="button"
                onClick={onInspectIce}
                data-testid="encounter-ice-details"
                className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] border ${
                  corpTheme
                    ? 'rounded-[6px] font-corp text-sky-200 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border-sky-300/20'
                    : 'rounded-[2px] font-mono text-amber-300 hover:text-amber-100 bg-slate-900/80 hover:bg-slate-800 border-slate-700/80'
                }`}
                title="Inspect card art and rules text"
              >
                <Eye className="w-3 h-3" /> Details
              </button>
            )}
          </div>
          {(encounter.resolvingIndex !== null || subDeltaFx) && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono shrink-0">
              {encounter.resolvingIndex !== null && (
                <span className="text-amber-300">
                  • <Keyword id="subroutine">subroutines</Keyword> resolving
                </span>
              )}
              {subDeltaBadge}
            </div>
          )}
          {subs.length > 0 && (
            <ol
              data-testid="encounter-subroutines"
              className="space-y-1 overflow-y-auto overscroll-y-contain min-h-0 pr-0.5"
            >
              {subroutineItems}
            </ol>
          )}
        </div>

        {hasBodyContent &&
          (renderScrollBody ? (
            renderScrollBody(encounterBody)
          ) : (
            <div className="flex-1 min-h-0 overflow-x-hidden overflow-y-auto overscroll-y-contain px-2.5 py-2 space-y-2">
              {encounterBody}
            </div>
          ))}
      </div>
    );
  }

  return (
    <div
      className={`mt-3 border-t pt-3 space-y-2.5 ${corpTheme ? 'border-sky-300/15' : 'border-pink-900/50'}`}
      data-testid="encounter-panel"
    >
      <div
        key={`enc-hdr-${encounterKey}`}
        style={corpTheme ? undefined : { animationDelay: '15ms' }}
        className={`relative text-xs font-mono text-slate-300 flex flex-wrap items-center gap-x-1 ${
          corpTheme ? 'fx-enc-header-in' : 'fx-runner-stdout pl-1.5'
        }`}
      >
        {!corpTheme && (
          <span
            aria-hidden="true"
            style={{ animationDelay: '15ms' }}
            className="pointer-events-none absolute left-0 top-0.5 bottom-0.5 w-[3px] bg-pink-500 fx-runner-stdout-tick z-10"
          />
        )}
        <Keyword id="encounter">Encountering</Keyword>
        <IceTypeIcons types={currentIceTypes} side="ice" row className="text-[10px]" />
        <span className={`font-bold ${corpTheme ? 'text-sky-200' : 'text-pink-300'}`}>{cardDef(ice).title}</span> —{' '}
        <Keyword id="strength">strength</Keyword>{' '}
        <span className="text-cyan-300 font-bold">{targetStrength}</span>
        {encounter.resolvingIndex !== null && <span className="text-amber-300"> • <Keyword id="subroutine">subroutines</Keyword> resolving</span>}
        {subDeltaBadge}
      </div>

      <ol data-testid="encounter-subroutines" className="space-y-1">{subroutineItems}</ol>

      {encounterBody}
    </div>
  );
};
