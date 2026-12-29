import React, { useEffect, useMemo, useRef, useState } from 'react';
import { GameState } from '../../core/types/state';
import { CardInstance } from '../../core/types/card';
import { CardView } from './CardView';
import { cardDef } from '../../data/cards';
import {
  GameAction,
  breakerScript,
  encounteredIce,
  findCardAnywhere,
  getCardScript,
  iceStrength,
  iceSubtypes,
  installedIcebreakers,
  rezCostOf,
} from '../../core';
import { legalFor, useSeat } from '../seat';
import { EncounterPanel } from './EncounterPanel';
import { ArrowRight, LogOut, CheckCircle2, ShieldAlert, Play, ExternalLink, PanelRight, Eye, ChevronsRight } from 'lucide-react';
import { CreditIcon, Credits, PowerIcon } from './CreditIcon';
import { breakerTypes } from './IceTypeIcons';
import { RezIcon } from './ServerColumn';
import { FloatingPanel } from './FloatingPanel';
import { Keyword } from './Keyword';
import { ScrollEdgeContainer } from './ScrollEdgeCue';
import { cardTextHtml } from '../cardText';
import { activeRunEventReadout, runCreditPools, type ActiveRunEventReadout } from '../liveValues';
import { SpendableTally } from './SpendableTally';
import { runDestinationLabel } from '../cardLabels';
import { type BoardCardTarget, clearBoardTargets, setBoardTargets } from '../promptHighlight';
import { TipBanner, dismissTip } from '../tips';

const EMPTY_SCROLL_SIGNATURES: ReadonlyMap<string, string> = new Map();

/** The glossary entry that explains each run phase. */
const PHASE_KEYWORD: Record<string, string> = {
  approach_ice: 'approach', encounter_ice: 'encounter', movement: 'jack-out', approach_server: 'approach', access: 'breach',
};

/** Clean human-readable labels for run phases, matching PhaseTracker. */
const PHASE_LABEL: Record<string, string> = {
  initiation: 'Initiation',
  approach_ice: 'Approach Ice',
  encounter_ice: 'Encounter Ice',
  movement: 'Movement',
  approach_server: 'Approach Server',
  access: 'Breaching Server',
};

export interface RunOverlayProps {
  state: GameState;
  onContinueRun: () => void;
  onJackOut: () => void;
  /** Cards the Corp may rez right now (the approached ice, or the server's root), when the viewer is the Corp. */
  rezCards?: CardInstance[];
  onRez?: (card: CardInstance) => void;
  /** Corp abilities offered in the rez window (LEO Construction, Proprionegation). */
  rezAbilities?: Extract<GameAction, { type: 'USE_ABILITY' }>[];
  /** The Corp passes priority in this paid ability window (rules 9.2.7a). */
  onDoneRezzing?: () => void;
  /** The Corp passes this window and every later one in the run. */
  onPassRun?: () => void;
  /** Show Continue, Jack Out and the break buttons (the viewer is the Runner and it is their move). */
  runnerControls: boolean;
  /** May the viewer see unrezzed Corp cards? */
  canPeekCorp: boolean;
  onInspectCard?: (card: CardInstance) => void;
  /** Dispatches break / boost / bioroid actions from the encounter panel. */
  onAction: (action: GameAction) => void;
  /** Render docked full-height inside the right sidebar rather than as a floating window. */
  docked?: boolean;
  /** Toggle between sidebar-docked mode and floating pop-out mode. */
  onToggleDock?: () => void;
  /** Extra layout classes applied to the docked container (e.g., sidebar flex ordering). */
  className?: string;
  /** Omit duplicate title/phase header when embedded inside MobileRunSheet (keeping spendable credit pools visible). */
  embeddedInSheet?: boolean;
  /** Chrome theme: sleek Obsidian Glass for Corp POV, sharp terminal for Runner POV. */
  themeSide?: 'corp' | 'runner';
}

/**
 * In the Corp's rez window, the cards it may rez answer to a click on the table,
 * like the run panel's Rez buttons. Abilities stay on the buttons: a stray click
 * on a card should not spend a counter or a credit the player didn't mean to.
 */
function useRezWindowBoardTargets(state: GameState, rezCards: CardInstance[], onRez: ((card: CardInstance) => void) | undefined) {
  const [targetOwner] = useState(() => ({}));
  const ids = onRez && state.activeRun ? rezCards.map(c => c.instanceId).join(',') : '';
  const onRezRef = useRef(onRez);
  onRezRef.current = onRez;
  const cardsRef = useRef(rezCards);
  cardsRef.current = rezCards;
  useEffect(() => {
    if (!ids) {
      clearBoardTargets(targetOwner);
      return;
    }
    const cards = new Map<string, BoardCardTarget>();
    for (const card of cardsRef.current) {
      cards.set(card.instanceId, { onClick: () => onRezRef.current?.(card) });
    }
    setBoardTargets(targetOwner, { cards });
  }, [targetOwner, ids]);
  useEffect(() => () => clearBoardTargets(targetOwner), [targetOwner]);
}

interface CorpChyronSnapshot {
  stage: 'approach' | 'encounter' | 'breach';
  chyronClass: string;
  leftLabel: string;
  rightLabel: string;
  rightClass: string;
}

/** Static Corp intrusion chyron with Split-Flap vertical roll whenever the status changes. */
const CorpChyronBar: React.FC<{ info: CorpChyronSnapshot; docked: boolean }> = ({ info, docked }) => {
  const textKey = `${info.leftLabel}|${info.rightLabel}`;
  const prevRef = useRef<{ key: string; snap: CorpChyronSnapshot }>({ key: textKey, snap: info });
  const [roll, setRoll] = useState<{ seq: number; outgoing: CorpChyronSnapshot } | null>(null);

  useEffect(() => {
    const prev = prevRef.current;
    if (prev.key !== textKey) {
      const outgoing = prev.snap;
      prevRef.current = { key: textKey, snap: info };
      setRoll(r => ({ seq: (r?.seq ?? 0) + 1, outgoing }));
      const timer = window.setTimeout(() => {
        setRoll(curr => (curr && curr.outgoing === outgoing ? null : curr));
      }, 320);
      return () => window.clearTimeout(timer);
    }
    prevRef.current = { key: textKey, snap: info };
    return undefined;
  }, [textKey, info]);

  return (
    <div
      data-testid="corp-intrusion-chyron"
      data-stage={info.stage}
      className={`relative overflow-hidden shrink-0 h-5 px-3 flex items-center justify-between gap-2 font-mono text-[10px] font-semibold tracking-wider uppercase transition-colors duration-300 ${
        docked ? 'border-b' : 'rounded-[6px] border mt-2'
      } ${info.chyronClass}`}
    >
      {roll && (
        <div
          key={`out-${roll.seq}`}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 px-3 flex items-center justify-between gap-2 fx-corp-chyron-roll-out"
        >
          <span className="truncate opacity-75">{roll.outgoing.leftLabel}</span>
          <span className={`shrink-0 opacity-75 ${roll.outgoing.rightClass}`}>{roll.outgoing.rightLabel}</span>
        </div>
      )}
      <div
        key={roll ? `in-${roll.seq}` : 'static'}
        className={`relative w-full flex items-center justify-between gap-2 ${roll ? 'fx-corp-chyron-roll-in' : ''}`}
      >
        <span className="truncate">{info.leftLabel}</span>
        <span className={`shrink-0 ${info.rightClass}`}>{info.rightLabel}</span>
      </div>
    </div>
  );
};

/** Runner inline phase label with Terminal Line-Print phosphor wipe + brief block cursor on phase change. */
export const RunnerPhasePrint: React.FC<{
  phase: string;
  label: string;
  allBroken?: boolean;
  keywordId?: string;
  testId?: string;
}> = ({ phase, label, allBroken = false, keywordId, testId }) => {
  const isBreach = phase === 'access' || phase === 'approach_server';
  const isBrokenState = phase === 'encounter_ice' && allBroken;
  const isCyan = phase === 'approach_ice' || phase === 'movement';
  const displayLabel = isBrokenState ? 'Ice Broken' : label;
  const toneClass = isBreach || isBrokenState ? 'text-emerald-300' : isCyan ? 'text-cyan-300' : 'text-pink-300';
  const wipeClass = isBreach || isBrokenState ? 'bg-emerald-400/25' : isCyan ? 'bg-cyan-400/25' : 'bg-pink-500/25';
  const phaseKey = `${phase}|${displayLabel}`;
  return (
    <span
      data-testid={testId}
      className={`relative inline-flex items-center gap-1 overflow-hidden px-0.5 text-[11px] sm:text-xs font-mono font-semibold min-w-0 ${toneClass}`}
    >
      <span
        key={`wipe-${phaseKey}`}
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 ${wipeClass} fx-runner-phase-wipe`}
      />
      <span key={`txt-${phaseKey}`} className="relative truncate fx-runner-phase-in">
        {keywordId ? <Keyword id={keywordId}>{displayLabel}</Keyword> : displayLabel}
      </span>
      <span
        key={`caret-${phaseKey}`}
        aria-hidden="true"
        className="relative inline-block w-1.5 h-3 bg-current fx-runner-phase-caret shrink-0"
      />
    </span>
  );
};

export const RunOverlay: React.FC<RunOverlayProps> = ({
  state,
  onContinueRun,
  onJackOut,
  rezCards = [],
  onRez,
  rezAbilities = [],
  onDoneRezzing,
  onPassRun,
  runnerControls,
  canPeekCorp,
  onInspectCard,
  onAction,
  docked = false,
  onToggleDock,
  className = '',
  embeddedInSheet = false,
  themeSide = 'runner',
}) => {
  const isCorpTheme = themeSide === 'corp';
  const seat = useSeat();
  useRezWindowBoardTargets(state, rezCards, onRez);
  const { activeRun } = state;
  // Highlight edge of the docked run panel whenever an installed icebreaker matching the current ice sits off-screen
  const matchingBreakerIds = useMemo(() => {
    const ids = new Set<string>();
    if (!runnerControls || !activeRun?.encounter) return ids;
    if (!activeRun.encounter.broken.some(b => !b)) return ids;
    const ice = encounteredIce(state);
    if (!ice) return ids;
    const iceTypes = iceSubtypes(ice, state);
    const runnerLegal = legalFor(seat, 'runner');
    for (const breaker of installedIcebreakers(state)) {
      const script = breakerScript(breaker);
      const bTypes = breakerTypes(breaker);
      const matchesType =
        script?.breaks === 'any' || bTypes.length === 0 || bTypes.some(t => iceTypes.includes(t));
      const hasBreak = runnerLegal.some(
        a => a.type === 'BREAK_SUBROUTINE' && a.breakerInstanceId === breaker.instanceId,
      );
      if (matchesType || hasBreak) {
        ids.add(`breaker-${breaker.instanceId}`);
      }
    }
    return ids;
  }, [runnerControls, activeRun, state, seat]);

  const activeEvent = activeRunEventReadout(state);
  const eventTrackKey = activeEvent && activeRun
    ? `${state.turnNumber}:${activeRun.server}:${activeEvent.cardCode}:${activeEvent.card?.instanceId ?? ''}`
    : '';
  const activeEventCount = activeEvent?.count ?? null;
  const prevEventRef = useRef<{ key: string; count: number } | null>(null);
  const [eventPulseSeq, setEventPulseSeq] = useState(0);
  useEffect(() => {
    if (activeEventCount === null || !eventTrackKey) {
      prevEventRef.current = null;
      return;
    }
    const prev = prevEventRef.current;
    if (prev && prev.key === eventTrackKey && prev.count !== activeEventCount) {
      setEventPulseSeq(s => s + 1);
    }
    prevEventRef.current = { key: eventTrackKey, count: activeEventCount };
  }, [eventTrackKey, activeEventCount]);

  if (!activeRun) return null;

  const server = state.corp.servers[activeRun.server];
  const pools = runCreditPools(state);
  const currentIce =
    activeRun.icePosition !== null && !activeRun.positionEmpty && server ? server.ice[activeRun.icePosition] : null;
  const canJackOut = seat.can({ type: 'JACK_OUT', player: 'runner' });
  const step = state.priority?.step;
  const unbrokenCount =
    activeRun.phase === 'encounter_ice' && activeRun.encounter
      ? activeRun.encounter.broken.filter(b => !b).length
      : 0;
  const lettingSubsFire = activeRun.phase === 'encounter_ice' && unbrokenCount > 0;
  const phaseLabel = PHASE_LABEL[activeRun.phase] ?? activeRun.phase.replace(/_/g, ' ');
  const continueLabel =
    step === 'run_initiation'
      ? 'Approach'
      : step === 'move_inward'
        ? 'Move Inward'
        : activeRun.phase === 'encounter_ice'
      ? unbrokenCount > 0
        ? `Let ${unbrokenCount} ${unbrokenCount === 1 ? 'Subroutine' : 'Subroutines'} Fire`
        : 'Pass Ice'
      : activeRun.phase === 'approach_ice' && currentIce && !currentIce.isRezzed
        ? 'Pass Unrezzed Ice'
        : activeRun.phase === 'movement'
          ? 'Keep Going'
          : 'Continue Run';

  const hasPoolBadges = Boolean(pools.runner || pools.corpRez);
  const creditPoolBadges = (
    <>
      {pools.runner && (
        <span
          data-testid="run-spendable-pool"
          title={
            pools.runner.poolLocked
              ? `Your normal credit pool (${pools.runner.pool}) cannot be spent during this run`
              : `Total credits you can spend during this run (${pools.runner.pool} in pool + ${pools.runner.bonus} from run/hosted sources)`
          }
          className={`text-[11px] sm:text-xs font-mono px-2 py-0.5 rounded-[2px] border font-bold max-w-full min-w-0 inline-flex flex-wrap items-center gap-x-1 gap-y-0.5 leading-snug ${
            docked ? '' : 'sm:px-2.5 sm:py-1'
          } ${
            pools.runner.poolLocked
              ? 'bg-amber-950/90 text-amber-200 border-amber-500/80'
              : 'bg-emerald-950/90 text-emerald-200 border-emerald-500/80'
          }`}
        >
          <SpendableTally
            runKey={`${state.turnNumber}:${activeRun.server}:${activeRun.eventCode ?? ''}`}
            total={pools.runner.total}
            pool={pools.runner.pool}
            poolLocked={pools.runner.poolLocked}
            sources={pools.runner.sources}
          />
        </span>
      )}
      {pools.corpRez && (
        <span
          data-testid="run-corp-rez-pool"
          title={`Corp has ${pools.corpRez.bonus} recurring/hosted credits usable to rez cards on ${server?.name ?? 'this server'}`}
          className={`text-[11px] sm:text-xs font-mono bg-cyan-950/90 text-cyan-200 px-2 py-0.5 rounded-[2px] border border-cyan-500/80 font-bold max-w-full min-w-0 inline-flex flex-wrap items-center gap-x-1 gap-y-0.5 leading-snug ${
            docked ? '' : 'sm:px-2.5 sm:py-1'
          }`}
        >
          <span className="shrink-0">
            CORP REZ: <Credits amount={pools.corpRez.total} />
          </span>
          <span className="min-w-0 break-words text-cyan-300/90 font-normal">
            ({pools.corpRez.pool} pool {pools.corpRez.sources.map(s => `+ ${s.amount} ${s.label}`).join(' ')})
          </span>
        </span>
      )}
    </>
  );

  const eventToneStyles: Record<
    ActiveRunEventReadout['tone'],
    { bar: string; pill: string; flash: string }
  > = {
    amber: {
      bar: 'bg-amber-950/55 border-amber-600/40 text-amber-200',
      pill: 'bg-amber-400/20 text-amber-100 border-amber-400/70',
      flash: 'bg-amber-400/25',
    },
    violet: {
      bar: 'bg-violet-950/55 border-violet-500/45 text-violet-200',
      pill: 'bg-violet-400/20 text-violet-100 border-violet-400/70',
      flash: 'bg-violet-400/25',
    },
    emerald: {
      bar: 'bg-emerald-950/50 border-emerald-500/45 text-emerald-200',
      pill: 'bg-emerald-400/20 text-emerald-100 border-emerald-400/70',
      flash: 'bg-emerald-400/25',
    },
    cyan: {
      bar: 'bg-cyan-950/50 border-cyan-500/45 text-cyan-200',
      pill: 'bg-cyan-400/20 text-cyan-100 border-cyan-400/70',
      flash: 'bg-cyan-400/25',
    },
  };

  const renderEventIcon = (icon: ActiveRunEventReadout['icon']) => {
    if (icon === 'power') return <PowerIcon className="w-3.5 h-3.5 shrink-0" />;
    if (icon === 'credit') return <CreditIcon className="w-3.5 h-3.5 shrink-0" />;
    return <ChevronsRight className="w-3.5 h-3.5 shrink-0" />;
  };

  const activeEventStrip = activeEvent ? (() => {
    const tone = eventToneStyles[activeEvent.tone];
    const canInspect = Boolean(activeEvent.card && onInspectCard);
    const content = (
      <>
        {eventPulseSeq > 0 && (
          <span
            key={`flash-${eventPulseSeq}`}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 ${tone.flash} fx-run-event-flash`}
          />
        )}
        <span className="relative inline-flex items-center gap-1.5 min-w-0 font-bold truncate">
          {renderEventIcon(activeEvent.icon)}
          <span className="truncate">{activeEvent.title}</span>
        </span>
        <span
          key={eventPulseSeq > 0 ? `val-${eventPulseSeq}` : 'val-0'}
          data-testid="run-event-readout"
          className={`relative text-[11px] sm:text-xs px-1.5 py-0.5 rounded-[2px] border font-bold shrink-0 tabular-nums ${tone.pill} ${
            eventPulseSeq > 0 ? 'fx-run-event-pop' : ''
          }`}
        >
          {activeEvent.readout}
        </span>
      </>
    );
    const baseClass = `relative w-full overflow-hidden text-left font-mono text-[11px] sm:text-xs flex items-center justify-between gap-2 shrink-0 ${tone.bar} ${
      docked
        ? 'px-3 py-1.5 border-b'
        : 'px-3 py-1.5 rounded-[2px] border mt-2'
    } ${canInspect ? 'cursor-pointer hover:brightness-110 transition-all' : ''}`;

    return canInspect ? (
      <button
        type="button"
        data-testid="run-event-strip"
        title={activeEvent.tooltip}
        onClick={() => activeEvent.card && onInspectCard?.(activeEvent.card)}
        className={baseClass}
      >
        {content}
      </button>
    ) : (
      <div data-testid="run-event-strip" title={activeEvent.tooltip} className={baseClass}>
        {content}
      </div>
    );
  })() : null;

  const corpIntrusion = isCorpTheme
    ? (() => {
        const dest = runDestinationLabel(state);
        const totalSubs = activeRun.encounter?.broken.length ?? 0;
        const isBreach = activeRun.phase === 'access' || activeRun.phase === 'approach_server';
        const isEncounter = activeRun.phase === 'encounter_ice' && Boolean(currentIce?.isRezzed);
        const stage: 'approach' | 'encounter' | 'breach' = isBreach
          ? 'breach'
          : isEncounter
            ? 'encounter'
            : 'approach';

        if (stage === 'breach') {
          return {
            stage,
            borderClass: 'border-rose-400/80',
            dotClass: 'bg-rose-500',
            badgeClass: 'border-rose-400/60 bg-rose-500/20 text-rose-200',
            chyronClass: 'bg-rose-950/75 border-rose-500/40 text-rose-200',
            leftLabel: activeRun.phase === 'access'
              ? `SERVER BREACHED · ACCESSING ${dest.toUpperCase()}`
              : `SERVER BREACHED · ${dest.toUpperCase()} ROOT`,
            rightLabel: 'BREACH',
            rightClass: 'text-rose-300',
          };
        }

        if (stage === 'encounter' && currentIce) {
          const allBroken = totalSubs > 0 && unbrokenCount === 0;
          return {
            stage,
            borderClass: allBroken ? 'border-rose-400/60' : 'border-sky-300/40',
            dotClass: allBroken ? 'bg-rose-400' : 'bg-sky-400',
            badgeClass: allBroken
              ? 'border-rose-400/50 bg-rose-500/15 text-rose-200'
              : 'border-sky-400/50 bg-sky-500/15 text-sky-200',
            chyronClass: allBroken
              ? 'bg-rose-950/55 border-rose-500/35 text-rose-200'
              : 'bg-sky-950/60 border-sky-400/30 text-sky-200',
            leftLabel: `ICE ENGAGED · ${cardDef(currentIce).title.toUpperCase()}`,
            rightLabel: totalSubs > 0
              ? allBroken
                ? 'ALL BROKEN'
                : `${unbrokenCount}/${totalSubs} ARMED`
              : 'ENGAGED',
            rightClass: allBroken ? 'text-rose-300' : 'text-sky-300',
          };
        }

        const leftLabel = onDoneRezzing && rezCards.length > 0
          ? 'INTRUSION DETECTED · REZ WINDOW'
          : activeRun.phase === 'approach_ice'
            ? 'INTRUSION DETECTED · APPROACHING ICE'
            : activeRun.phase === 'movement'
              ? 'INTRUSION IN PROGRESS · ADVANCING'
              : `INTRUSION DETECTED · ${dest.toUpperCase()}`;

        return {
          stage,
          borderClass: 'border-sky-300/35',
          dotClass: 'bg-amber-400',
          badgeClass: 'border-amber-400/45 bg-amber-500/15 text-amber-200',
          chyronClass: 'bg-sky-950/55 border-sky-400/25 text-amber-200/95',
          leftLabel,
          rightLabel: onDoneRezzing ? 'REZ OPEN' : 'TRACKING',
          rightClass: 'text-sky-300',
        };
      })()
    : null;

  const corpChyronStrip = corpIntrusion ? <CorpChyronBar info={corpIntrusion} docked={docked} /> : null;

  const totalSubs = activeRun.encounter?.broken.length ?? 0;
  const allSubsBroken = activeRun.phase === 'encounter_ice' && totalSubs > 0 && unbrokenCount === 0;
  const isRunnerBreach = !isCorpTheme && (activeRun.phase === 'access' || activeRun.phase === 'approach_server');
  const runnerStageTickClass = isRunnerBreach
    ? 'bg-emerald-400'
    : activeRun.phase === 'approach_ice' || activeRun.phase === 'movement'
      ? 'bg-cyan-400'
      : 'bg-pink-500';

  const inlinePhase = isCorpTheme && corpIntrusion ? (
    <span
      data-testid="run-phase-inline"
      className={`text-[11px] sm:text-xs truncate font-corp font-medium px-1.5 py-px rounded-full border ${corpIntrusion.badgeClass}`}
    >
      <Keyword id={PHASE_KEYWORD[activeRun.phase] ?? 'run'}>{phaseLabel}</Keyword>
    </span>
  ) : (
    <RunnerPhasePrint
      phase={activeRun.phase}
      label={phaseLabel}
      allBroken={allSubsBroken}
      keywordId={PHASE_KEYWORD[activeRun.phase] ?? 'run'}
      testId="run-phase-inline"
    />
  );

  const btnPad = docked ? 'px-3 py-1.5' : 'px-4 sm:px-5 py-2';
  const actionButtons = (
    <>
      {onRez &&
        rezCards.map(card => {
          const printed = cardDef(card).cost || 0;
          const live = rezCostOf(state, card);
          return (
            <button
              key={card.instanceId}
              onClick={() => {
                dismissTip('corpRez');
                onRez(card);
              }}
              data-testid={`rez-${card.instanceId}`}
              className={`${btnPad} bg-cyan-700 hover:bg-cyan-600 text-white font-mono text-xs font-bold rounded-[2px] border border-cyan-400 border-b-2 border-b-cyan-500 active:translate-y-[1px] active:border-b-[1px] flex items-center justify-center gap-1.5 transition-all`}
              title="Corp rez window: rez this card before the Runner continues"
            >
              <RezIcon className="w-4 h-4 shrink-0" /> Rez {cardDef(card).title} (
              {live !== printed ? (
                <span className={live < printed ? 'text-emerald-300' : 'text-amber-300'}>
                  <s className="opacity-65 mr-0.5">{printed}</s>
                  <Credits amount={live} />
                </span>
              ) : (
                <Credits amount={live} />
              )}
              )
            </button>
          );
        })}
      {onRez &&
        rezAbilities.map(action => {
          const source = findCardAnywhere(state, action.cardInstanceId);
          const ability = source && getCardScript(source.cardCode)?.abilities?.[action.abilityIndex];
          if (!source || !ability) return null;
          return (
            <button
              key={`${action.cardInstanceId}-${action.abilityIndex}`}
              onClick={() => onAction(action)}
              data-testid={`run-ability-${action.cardInstanceId}`}
              className={`${btnPad} bg-cyan-900 hover:bg-cyan-800 text-white font-mono text-xs font-bold rounded-[2px] border border-cyan-500 border-b-2 border-b-cyan-600 active:translate-y-[1px] active:border-b-[1px] flex items-center justify-center gap-1.5 transition-all max-w-[16rem]`}
              title={ability.label}
            >
              <Play className="w-4 h-4 text-amber-300 shrink-0" /> {cardDef(source).title}
            </button>
          );
        })}
      {onDoneRezzing && (
        <button
          onClick={onDoneRezzing}
          data-testid="done-rezzing"
          className={`${btnPad} bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono text-xs font-bold rounded-[2px] border border-slate-600 border-b-2 border-b-slate-500 active:translate-y-[1px] active:border-b-[1px] flex items-center justify-center gap-1.5 transition-all`}
        >
          {rezCards.length > 0 ? "Don't rez" : 'Pass'} <ArrowRight className="w-4 h-4" />
        </button>
      )}
      {onPassRun && (
        <button
          onClick={() => {
            dismissTip('corpRez');
            onPassRun();
          }}
          data-testid="pass-run"
          title="Pass every remaining paid ability window in this run: you will not be asked to rez or use abilities again until it ends"
          className={`${btnPad} bg-slate-900 hover:bg-slate-800 text-slate-400 font-mono text-xs font-semibold rounded-[2px] border border-slate-700 flex items-center justify-center gap-1.5 transition-all`}
        >
          Pass rest of run
        </button>
      )}
      {runnerControls && (
        <>
          <button
            onClick={onContinueRun}
            data-testid="run-continue"
            data-warning={lettingSubsFire ? 'true' : undefined}
            className={`${docked ? 'flex-1 px-3 py-2' : 'flex-1 sm:flex-initial px-4 sm:px-5 py-2 sm:py-2.5'} ${
              lettingSubsFire
                ? 'bg-gradient-to-b from-amber-400 to-amber-500 hover:from-amber-300 hover:to-amber-400 text-black border border-amber-300 border-b-2 border-b-amber-700'
                : 'bg-gradient-to-b from-pink-600 to-pink-700 hover:from-pink-500 hover:to-pink-600 text-white border-b-2 border-b-pink-400'
            } font-mono text-xs font-bold rounded-[2px] active:translate-y-[1px] active:border-b-[1px] shadow-lg flex items-center justify-center gap-1.5 transition-all`}
          >
            {continueLabel} <ArrowRight className="w-4 h-4" />
          </button>
          <button
            onClick={onJackOut}
            disabled={!canJackOut}
            title={canJackOut ? 'End the run now' : 'You can jack out only after passing a piece of ice (or before approaching a server with no ice)'}
            className={`${btnPad} bg-slate-800 hover:bg-slate-700 text-slate-200 font-mono text-xs font-semibold rounded-[2px] border border-slate-700 border-b-2 border-b-slate-600 active:translate-y-[1px] active:border-b-[1px] flex items-center justify-center gap-1.5 transition-all disabled:opacity-40 disabled:hover:bg-slate-800`}
          >
            <LogOut className="w-4 h-4" /> Jack Out
          </button>
        </>
      )}
      {!runnerControls && !onDoneRezzing && (
        <span className="text-xs text-slate-400 font-mono max-w-[14rem]">
          Waiting on the {state.priority?.holder === 'corp' ? 'Corp' : 'Runner'}…
        </span>
      )}
    </>
  );

  const iceInspectable =
    currentIce && (currentIce.isRezzed || currentIce.faceUp || canPeekCorp || currentIce.runnerKnows);
  // In docked encounter_ice, EncounterPanel renders a single merged pinned header (ice + subroutines) above the scrollable breakers
  const compactDockedEncounter =
    docked && activeRun.phase === 'encounter_ice' && !!currentIce?.isRezzed && !!activeRun.encounter && !!encounteredIce(state);

  const iceSummaryText = currentIce ? (
    <div className="flex-1 min-w-0">
      <div className="flex items-center gap-2 mb-1">
        <ShieldAlert className={`w-4 h-4 shrink-0 ${isCorpTheme ? 'text-sky-400' : 'text-pink-400'}`} />
        <span className={`text-xs sm:text-sm font-bold text-slate-100 truncate flex-1 min-w-0 ${isCorpTheme ? 'font-corp font-semibold' : 'font-cyber'}`}>
          {currentIce.isRezzed ? cardDef(currentIce).title : isCorpTheme ? 'Unrezzed Defense' : 'Unrezzed Ice Encounter'}
        </span>
        {docked && iceInspectable && onInspectCard && (
          <button
            type="button"
            onClick={() => onInspectCard(currentIce)}
            className={`shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] border ${
              isCorpTheme
                ? 'rounded-[6px] font-corp text-sky-200 hover:text-white bg-white/[0.04] hover:bg-white/[0.1] border-sky-300/20'
                : 'rounded-[2px] font-mono text-amber-300 hover:text-amber-100 hover:bg-slate-800 border-slate-700/80'
            }`}
            title="Inspect card art and rules text"
          >
            <Eye className="w-3 h-3" /> Details
          </button>
        )}
      </div>
      <div className={`text-xs text-slate-400 leading-relaxed ${isCorpTheme ? 'font-corp' : 'font-mono'}`}>
        {currentIce.isRezzed ? (
          <>
            <div className="text-cyan-300 font-bold">
              <Keyword id="strength">Strength</Keyword>: {iceStrength(state, currentIce)} • {cardDef(currentIce).keywords}
            </div>
            <div
              className="text-[12px] text-slate-300 mt-1 max-h-24 sm:max-h-28 overflow-y-auto"
              dangerouslySetInnerHTML={{ __html: cardTextHtml(cardDef(currentIce).text ?? '') }}
            />
          </>
        ) : activeRun.phase === 'movement' ? (
          isCorpTheme
            ? 'Runner passed this defense layer and is deciding whether to advance or jack out.'
            : 'Passed. Jack out now, or keep going inward.'
        ) : isCorpTheme ? (
          'Unrezzed defense. Authorize rez now to engage the Runner before they pass.'
        ) : (
          'Ice is unrezzed. Corporation has a rez window before the Runner encounters subroutines.'
        )}
      </div>
    </div>
  ) : (
    <div
      className={`flex items-center gap-3 text-xs sm:text-sm border p-3 flex-1 ${
        isCorpTheme && corpIntrusion?.stage === 'breach'
          ? 'font-corp text-rose-200 bg-rose-950/35 border-rose-500/50 rounded-[8px]'
          : isCorpTheme
            ? 'font-corp text-sky-200 bg-sky-950/35 border-sky-400/30 rounded-[8px]'
            : 'font-mono text-emerald-400 bg-emerald-950/40 border-emerald-800 rounded-[2px]'
      }`}
    >
      {isCorpTheme ? (
        <ShieldAlert className={`w-5 h-5 shrink-0 ${corpIntrusion?.stage === 'breach' ? 'text-rose-400' : 'text-sky-400'}`} />
      ) : (
        <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
      )}
      <span>
        {isCorpTheme ? (
          activeRun.phase === 'initiation'
            ? server && server.ice.length > 0
              ? 'Intrusion initiated. Runner is approaching the outermost defense.'
              : 'Intrusion initiated. No ice protects this server.'
            : activeRun.phase === 'movement'
              ? 'No ice left between the Runner and the server root.'
              : activeRun.phase === 'access'
                ? 'Server breached — Runner accessing files.'
                : 'Server breached — Runner approaching server root.'
        ) : activeRun.phase === 'initiation' ? (
          server && server.ice.length > 0
            ? 'The run has begun. Next the Runner approaches the outermost ice.'
            : 'The run has begun. No ice protects this server.'
        ) : activeRun.phase === 'movement' ? (
          'No ice left between you and the server. Jack out now, or go on to the server.'
        ) : activeRun.phase === 'access' ? (
          'Breaching server to access files.'
        ) : server && server.ice.length > 0 ? (
          'Breached ice defense! Approaching server root to access files.'
        ) : (
          'Approaching server root to access files.'
        )}
      </span>
    </div>
  );

  const handleRunAction = (action: GameAction) => {
    if (action.type === 'BREAK_SUBROUTINE' || action.type === 'BOOST_BREAKER') {
      dismissTip('runnerEncounter');
    }
    onAction(action);
  };

  const runTips = (
    <>
      {onDoneRezzing && (
        <TipBanner tipId="corpRez" testId="tip-corp-rez">
          Click a highlighted card on the board or its <b>Rez</b> button to rez it. <b>Pass rest of run</b> skips every remaining rez/ability window until this run ends.
        </TipBanner>
      )}
      {runnerControls && activeRun.phase === 'encounter_ice' && activeRun.encounter && unbrokenCount > 0 && (
        <TipBanner tipId="runnerEncounter" testId="tip-runner-encounter">
          Match an icebreaker&apos;s strength to the ice before breaking subroutines. Any unbroken subroutines fire when you continue.
        </TipBanner>
      )}
    </>
  );

  if (docked) {
    return (
      <div
        data-testid="run-overlay"
        className={`min-h-0 flex flex-col border-2 shadow-2xl overflow-hidden transition-colors duration-300 ${
          isCorpTheme
            ? `corp-glass-panel border ${corpIntrusion?.borderClass ?? 'border-sky-300/35'} rounded-[12px] font-corp tabular-nums`
            : `bg-[#090d15] ${isRunnerBreach ? 'border-emerald-500/80' : 'border-cyber-neonPink'} rounded-[2px] font-mono`
        } ${className}`}
      >
        {embeddedInSheet ? (
          <>
            {corpChyronStrip}
            {hasPoolBadges && (
              <div
                className={`px-2.5 py-1.5 border-b shrink-0 flex items-center gap-1.5 flex-wrap ${
                  isCorpTheme ? 'border-sky-300/15 bg-white/[0.025]' : 'border-pink-900/50 bg-[#0c121d]'
                }`}
              >
                {creditPoolBadges}
              </div>
            )}
            {activeEventStrip}
          </>
        ) : (
          <>
            <div
              className={`px-3 py-2 border-b shrink-0 space-y-1.5 ${
                isCorpTheme ? 'border-sky-300/15 bg-white/[0.03]' : 'border-pink-900/50 bg-[#0c121d]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  {isCorpTheme ? (
                    <span className={`inline-flex rounded-full h-2 w-2 shrink-0 animate-pulse ${corpIntrusion?.dotClass ?? 'bg-amber-400'}`} />
                  ) : (
                    <span className="relative flex h-2.5 w-2.5 shrink-0">
                      <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${isRunnerBreach ? 'bg-emerald-400' : 'bg-pink-400'}`}></span>
                      <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${isRunnerBreach ? 'bg-emerald-400' : 'bg-cyber-neonPink'}`}></span>
                    </span>
                  )}
                  <h3
                    className={`text-xs shrink-0 ${
                      isCorpTheme
                        ? 'font-corp font-semibold text-slate-100'
                        : `font-cyber font-bold tracking-wider ${isRunnerBreach ? 'text-emerald-300' : 'text-cyber-neonPink'}`
                    }`}
                  >
                    {isCorpTheme
                      ? `Intrusion · ${runDestinationLabel(state)}`
                      : `RUN // ${runDestinationLabel(state).toUpperCase()}`}
                  </h3>
                  {!isCorpTheme && <span aria-hidden="true" className="text-slate-600 shrink-0">·</span>}
                  {inlinePhase}
                </div>
                {onToggleDock && (
                  <button
                    type="button"
                    onClick={onToggleDock}
                    data-testid="run-overlay-popout"
                    title="Pop out into floating window"
                    aria-label="Pop out run panel"
                    className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-slate-300 hover:text-white border ${
                      isCorpTheme
                        ? 'rounded-[6px] font-corp font-medium bg-white/[0.05] hover:bg-white/[0.1] border-sky-300/20'
                        : 'rounded-[2px] font-mono bg-slate-900 hover:bg-slate-800 border-slate-700'
                    }`}
                  >
                    <ExternalLink className="w-3 h-3" /> Pop out
                  </button>
                )}
              </div>
              {hasPoolBadges && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {creditPoolBadges}
                </div>
              )}
            </div>
            {corpChyronStrip}
            {activeEventStrip}
          </>
        )}

        {compactDockedEncounter ? (
          <>
            <div className="px-2.5 pt-2 shrink-0 space-y-1.5 empty:hidden">{runTips}</div>
            <EncounterPanel
              state={state}
              onAction={handleRunAction}
              readOnly={!runnerControls}
              compact
              pinnedSubroutines
              corpTheme={isCorpTheme}
              onInspectIce={iceInspectable && onInspectCard && currentIce ? () => onInspectCard(currentIce) : undefined}
              renderScrollBody={body => (
                <ScrollEdgeContainer
                  axis="y"
                  tone={isCorpTheme ? 'corp' : 'runner'}
                  itemSignatures={EMPTY_SCROLL_SIGNATURES}
                  highlightOffscreenIds={matchingBreakerIds}
                  className="flex-1"
                  scrollClassName="overflow-x-hidden overflow-y-auto overscroll-y-contain px-2.5 py-2 space-y-2"
                  testId="run-overlay-scroll"
                >
                  {body}
                </ScrollEdgeContainer>
              )}
            />
          </>
        ) : (
          <ScrollEdgeContainer
            axis="y"
            tone={isCorpTheme ? 'corp' : 'runner'}
            itemSignatures={EMPTY_SCROLL_SIGNATURES}
            highlightOffscreenIds={matchingBreakerIds}
            className="flex-1"
            scrollClassName="overflow-x-hidden overflow-y-auto overscroll-y-contain p-2.5 space-y-2"
            testId="run-overlay-scroll"
          >
            {runTips}
            {currentIce ? (
              <div
                key={`stage-${activeRun.phase}-${currentIce.instanceId}-${currentIce.isRezzed ? 1 : 0}`}
                style={isCorpTheme ? undefined : { animationDelay: '30ms' }}
                className={`relative p-2.5 border ${
                  isCorpTheme
                    ? 'fx-run-stage-enter bg-white/[0.03] rounded-[8px] border-sky-300/15'
                    : 'fx-runner-stdout bg-[#080d14] rounded-[2px] border-slate-800'
                }`}
              >
                {!isCorpTheme && (
                  <span
                    aria-hidden="true"
                    style={{ animationDelay: '30ms' }}
                    className={`pointer-events-none absolute left-0 top-0.5 bottom-0.5 w-[3px] ${runnerStageTickClass} fx-runner-stdout-tick z-10`}
                  />
                )}
                {iceSummaryText}
              </div>
            ) : (
              <div
                key={`stage-${activeRun.phase}-root`}
                style={isCorpTheme ? undefined : { animationDelay: '30ms' }}
                className={`relative ${isCorpTheme ? 'fx-run-stage-enter' : 'fx-runner-stdout'}`}
              >
                {!isCorpTheme && (
                  <span
                    aria-hidden="true"
                    style={{ animationDelay: '30ms' }}
                    className={`pointer-events-none absolute left-0 top-0.5 bottom-0.5 w-[3px] ${runnerStageTickClass} fx-runner-stdout-tick z-10`}
                  />
                )}
                {iceSummaryText}
              </div>
            )}

            <EncounterPanel state={state} onAction={handleRunAction} readOnly={!runnerControls} compact corpTheme={isCorpTheme} />
          </ScrollEdgeContainer>
        )}

        <div
          className={`p-2 border-t flex flex-wrap items-center gap-1.5 shrink-0 ${
            isCorpTheme ? 'border-sky-300/15 bg-black/25' : 'border-pink-900/50 bg-[#070a11]'
          }`}
        >
          {actionButtons}
        </div>
      </div>
    );
  }

  return (
    <FloatingPanel
      testId="run-overlay"
      zIndexClass="z-40"
      corpTheme={isCorpTheme}
      accentClass={
        isCorpTheme
          ? (corpIntrusion?.borderClass ?? 'border-sky-300/40')
          : isRunnerBreach
            ? 'border-emerald-500/80'
            : 'border-cyber-neonPink'
      }
      dotClass={
        isCorpTheme
          ? (corpIntrusion?.dotClass ?? 'bg-amber-400')
          : isRunnerBreach
            ? 'bg-emerald-400'
            : 'bg-pink-400'
      }
      defaultPlacement="left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
      minimizedPlacement="left-1/2 top-32 -translate-x-1/2"
      widthClass="w-[50rem]"
      minimizedLabel={
        isCorpTheme
          ? `Intrusion on ${runDestinationLabel(state) || 'server'}: ${phaseLabel}`
          : `Run on ${runDestinationLabel(state) || 'server'}: ${phaseLabel}`
      }
      headerActions={
        onToggleDock ? (
          <button
            type="button"
            onClick={onToggleDock}
            data-testid="run-overlay-dock"
            title="Dock run panel back into sidebar"
            aria-label="Dock run panel"
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-300 hover:text-white border shrink-0 ${
              isCorpTheme
                ? 'rounded-[6px] font-corp font-medium hover:bg-white/[0.1] border-sky-300/20'
                : 'rounded-[2px] font-mono hover:bg-slate-800 border-slate-700/80'
            }`}
          >
            <PanelRight className="w-3.5 h-3.5" /> Dock
          </button>
        ) : undefined
      }
      title={
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-b pb-2 ${
            isCorpTheme ? 'border-sky-300/15' : 'border-pink-900/50'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {isCorpTheme ? (
              <span className={`inline-flex rounded-full h-2.5 w-2.5 shrink-0 animate-pulse ${corpIntrusion?.dotClass ?? 'bg-amber-400'}`} />
            ) : (
              <span className="relative flex h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0">
                <span className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${isRunnerBreach ? 'bg-emerald-400' : 'bg-pink-400'}`}></span>
                <span className={`relative inline-flex rounded-full h-3 w-3 sm:h-3.5 sm:w-3.5 ${isRunnerBreach ? 'bg-emerald-400' : 'bg-cyber-neonPink'}`}></span>
              </span>
            )}
            <h3
              className={`shrink-0 ${
                isCorpTheme
                  ? 'font-corp font-semibold text-slate-100 text-sm'
                  : `font-cyber font-bold text-xs sm:text-sm tracking-wider ${isRunnerBreach ? 'text-emerald-300' : 'text-cyber-neonPink'}`
              }`}
            >
              {isCorpTheme
                ? `Intrusion · ${runDestinationLabel(state)}`
                : `RUN IN PROGRESS // ${runDestinationLabel(state).toUpperCase()}`}
            </h3>
            {!isCorpTheme && <span aria-hidden="true" className="text-slate-600 shrink-0">·</span>}
            {inlinePhase}
          </div>
          {hasPoolBadges && (
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap justify-end">
              {creditPoolBadges}
            </div>
          )}
        </div>
      }
    >
      {corpChyronStrip}
      {activeEventStrip}
      {runTips}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 sm:gap-5 my-2">
        {currentIce ? (
          <div
            key={`stage-${activeRun.phase}-${currentIce.instanceId}-${currentIce.isRezzed ? 1 : 0}`}
            style={isCorpTheme ? undefined : { animationDelay: '30ms' }}
            className={`relative flex items-center gap-3 sm:gap-4 p-2.5 sm:p-3 border flex-1 min-w-0 ${
              isCorpTheme
                ? 'fx-run-stage-enter bg-white/[0.03] rounded-[8px] border-sky-300/15'
                : 'fx-runner-stdout bg-[#080d14] rounded-[2px] border-slate-800'
            }`}
          >
            {!isCorpTheme && (
              <span
                aria-hidden="true"
                style={{ animationDelay: '30ms' }}
                className={`pointer-events-none absolute left-0 top-0.5 bottom-0.5 w-[3px] ${runnerStageTickClass} fx-runner-stdout-tick z-10`}
              />
            )}
            <CardView
              card={currentIce}
              isFaceDown={!currentIce.isRezzed && !currentIce.faceUp}
              canPeek={canPeekCorp || !!currentIce.runnerKnows}
              seen={!canPeekCorp && !!currentIce.runnerKnows && !currentIce.isRezzed && !currentIce.faceUp}
              size="md"
              typeIcons={iceSubtypes(currentIce, state)}
              onInspect={iceInspectable ? onInspectCard : undefined}
            />
            {iceSummaryText}
          </div>
        ) : (
          <div
            key={`stage-${activeRun.phase}-root`}
            style={isCorpTheme ? undefined : { animationDelay: '30ms' }}
            className={`relative flex-1 flex ${isCorpTheme ? 'fx-run-stage-enter' : 'fx-runner-stdout'}`}
          >
            {!isCorpTheme && (
              <span
                aria-hidden="true"
                style={{ animationDelay: '30ms' }}
                className={`pointer-events-none absolute left-0 top-0.5 bottom-0.5 w-[3px] ${runnerStageTickClass} fx-runner-stdout-tick z-10`}
              />
            )}
            {iceSummaryText}
          </div>
        )}

        {/* Action buttons */}
        <div className="flex flex-row sm:flex-col flex-wrap gap-2 shrink-0 justify-end">
          {actionButtons}
        </div>
      </div>

      <EncounterPanel state={state} onAction={handleRunAction} readOnly={!runnerControls} corpTheme={isCorpTheme} />
    </FloatingPanel>
  );
};
