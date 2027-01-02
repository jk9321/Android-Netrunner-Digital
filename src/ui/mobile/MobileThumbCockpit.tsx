import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Eye,
  Layers,
  Play,
  Plus,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  CardInstance,
  GameAction,
  GameState,
  SideCode,
  cardDef,
  getCardScript,
  iceSubtypes,
  installedIce,
  trashableFirst,
  virusCountersInPlay,
} from '../../core';
import { getCardFaceImageUrl } from '../../data/cards';
import { runnerInstallCost } from '../../core/engine/actions/install';
import { playCost } from '../../core/engine/actions/play';
import { CreditIcon, Credits, TagIcon, VirusIcon } from '../components/CreditIcon';
import { IceTypeIcons, breakerTypes } from '../components/IceTypeIcons';
import { WindowBar } from '../components/WindowBar';
import { legalFor, useSeat } from '../seat';
import type { Seat } from '../seatLegality';
import { showConfirm } from '../components/Dialog';
import { corpInstallBlockedReason, runnerInstallBlockedReason } from '../installReason';
import type { RunnerInstallFlow } from '../components/ActionBars';
import { shouldReduceMotion } from '../animations';
import { useHandHit } from '../tableFx';
import type { Viewer } from '../viewer';

interface MobileThumbCockpitProps {
  state: GameState;
  side: SideCode | null;
  canAct: boolean;
  /** Passed separately so Open Table renders WindowBar for whichever side holds priority. */
  corpCanAct?: boolean;
  runnerCanAct?: boolean;
  /** Viewer for redacting secret log entries in the live ticker & inline mini-peek. */
  viewer?: Viewer;
  /** Chrome theme: sleek Obsidian Glass for Corp POV, sharp terminal for Runner POV. */
  themeSide?: SideCode;
  handCards: CardInstance[];
  handSizeLimit: number;
  selectedCardId: string | null;
  onSelectCard: (id: string | null) => void;
  onInspect: (card: CardInstance) => void;
  onAction: (action: GameAction) => void;
  handExpanded: boolean;
  onHandExpandedChange: (expanded: boolean) => void;
  /** Number of currently available card abilities / hosted actions / resource trashes. */
  abilityCount: number;
  /** True when extra options (credit holds or 0-virus Purge) are available in the options sheet. */
  hasExtraOptions?: boolean;
  onOpenAbilities: () => void;
  onOpenLog: () => void;
  hasUnreadLog: boolean;
  /** Count of unseen visible log entries for the live ticker badge. */
  unreadLogCount?: number;
  /** Marks log entries seen when the player opens the inline mini-peek. */
  onMarkLogSeen?: () => void;
  /** Controlled open state for the inline recent-log mini-peek overlay. */
  logPeekOpen?: boolean;
  onLogPeekOpenChange?: (open: boolean) => void;
  /** Opens the Corp install picker sheet when Corp taps Install on a selected hand card. */
  onOpenCorpInstall: () => void;
  runnerFlow: RunnerInstallFlow;
  aiThinking: boolean;
  /** Online play: true while waiting on opponent priority or an in-flight move. */
  waitingForOpponent?: boolean;
  /** Trimmer vertical chrome for short phone landscape viewports. */
  compact?: boolean;
}

interface ComputedCardAction {
  label: string;
  cost: number | null;
  disabled: boolean;
  reason: string | null;
  onClick: () => void;
  onTrashFirst: (() => void) | null;
}

const isPlayableType = (card: CardInstance | undefined) => !!card && ['operation', 'event'].includes(cardDef(card).type_code);

function cardTypeStripeClass(typeCode: string): string {
  switch (typeCode) {
    case 'event':
      return 'bg-rose-500';
    case 'program':
      return 'bg-pink-500';
    case 'hardware':
      return 'bg-cyan-400';
    case 'resource':
      return 'bg-purple-500';
    case 'operation':
      return 'bg-cyan-400';
    case 'ice':
      return 'bg-sky-400';
    case 'agenda':
      return 'bg-amber-400';
    case 'asset':
      return 'bg-emerald-400';
    case 'upgrade':
      return 'bg-violet-400';
    default:
      return 'bg-slate-500';
  }
}

function computeHandCardAction(params: {
  card: CardInstance;
  state: GameState;
  side: SideCode;
  seat: Seat;
  runnerFlow: RunnerInstallFlow;
  onAction: (action: GameAction) => void;
  onSelectCard: (id: string | null) => void;
  onHandExpandedChange: (expanded: boolean) => void;
  onOpenCorpInstall: () => void;
  onOpenAbilities: () => void;
}): ComputedCardAction | null {
  const { card, state, side, seat, runnerFlow, onAction, onSelectCard, onHandExpandedChange, onOpenCorpInstall, onOpenAbilities } =
    params;
  const def = cardDef(card);
  if (def.side_code !== side) return null;

  if (isPlayableType(card)) {
    const action: GameAction = { type: 'PLAY_OPERATION_OR_EVENT', player: side, cardInstanceId: card.instanceId };
    const live = playCost(state, card);
    const implemented = Boolean(getCardScript(card.cardCode)?.onPlay);
    const canPlay = implemented && seat.can(action);
    const reason = !implemented
      ? "This card's effect is not implemented yet"
      : canPlay
        ? null
        : seat.reason(action);
    return {
      label: implemented ? 'Play' : 'N/A',
      cost: live,
      disabled: !canPlay,
      reason,
      onClick: () => {
        onAction(action);
        onSelectCard(null);
        onHandExpandedChange(false);
      },
      onTrashFirst: null,
    };
  }

  if (side === 'corp') {
    const canInstallDirectly = legalFor(seat, 'corp').some(
      a => a.type === 'INSTALL_CARD' && a.cardInstanceId === card.instanceId,
    );
    const canInstallWithTrash =
      !canInstallDirectly &&
      Object.values(state.corp.servers).some(s => {
        const cards = trashableFirst(state, card, s.id);
        return (
          cards.length > 0 &&
          seat.can({
            type: 'INSTALL_CARD',
            player: 'corp',
            cardInstanceId: card.instanceId,
            targetServerId: s.id,
            trashFirst: cards.map(c => c.instanceId),
          })
        );
      });
    const disabled = !canInstallDirectly && !canInstallWithTrash;
    const reason = disabled ? corpInstallBlockedReason(seat, card) : null;
    return {
      label: 'Install…',
      cost: null,
      disabled,
      reason,
      onClick: () => {
        onHandExpandedChange(false);
        onOpenCorpInstall();
      },
      onTrashFirst: null,
    };
  }

  // Runner installable (Program / Hardware / Resource)
  const onIce = Boolean(getCardScript(card.cardCode)?.installsOnIce);
  const live = runnerInstallCost(state, card);
  const normalAction: GameAction = { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: card.instanceId };
  const iceHosts = onIce ? installedIce(state) : [];
  const canNormal = onIce ? iceHosts.some(i => seat.can({ ...normalAction, hostInstanceId: i.instanceId })) : seat.can(normalAction);
  const allTrashable = trashableFirst(state, card, null).map(c => c.instanceId);
  const firstIce = iceHosts[0]?.instanceId;
  const canMakeRoom =
    allTrashable.length > 0 &&
    (!onIce || !!firstIce) &&
    seat.can({ ...normalAction, trashFirst: allTrashable, ...(firstIce ? { hostInstanceId: firstIce } : {}) });
  const needRoom = !canNormal && canMakeRoom;
  const disabled = !canNormal && !needRoom;
  const reason = disabled ? runnerInstallBlockedReason(seat, state, card) : null;

  const openMakeRoom = () => {
    runnerFlow.setPendingTrash(null);
    runnerFlow.setMakingRoom(card.instanceId);
    onHandExpandedChange(false);
    onOpenAbilities();
  };

  return {
    label: needRoom ? 'Free MU…' : onIce ? 'Host…' : 'Install',
    cost: live,
    disabled,
    reason,
    onClick: () => {
      if (needRoom) {
        openMakeRoom();
        return;
      }
      if (onIce) {
        runnerFlow.setPendingTrash(null);
        runnerFlow.setPickingHost(card.instanceId);
        onHandExpandedChange(false);
        onOpenAbilities();
        return;
      }
      onAction(normalAction);
      onSelectCard(null);
      onHandExpandedChange(false);
    },
    // Voluntary trash-first replacement when MU is already free (rules 8.5.6c)
    onTrashFirst: canNormal && canMakeRoom ? openMakeRoom : null,
  };
}

/**
 * Fixed bottom thumb cockpit for mobile phones (Option A3 architecture):
 * 1. Live viewer-redacted Event Ticker (28px) that toggles an inline 5-line mini-peek + Full Log sheet
 * 2. Modal Action Bar — swaps in place between idle turn actions (+1¢, Draw, Purge/Untag, ⚡, End)
 *    and selected-card actions (←, Info, Play/Install) so two action bars never stack
 * 3. Integrated Hand Strip — compact left HQ/GRP anchor toggles art view; type-striped cards dim when unplayable
 */
export const MobileThumbCockpit: React.FC<MobileThumbCockpitProps> = ({
  state,
  side,
  canAct,
  corpCanAct,
  runnerCanAct,
  viewer,
  themeSide,
  handCards,
  handSizeLimit,
  selectedCardId,
  onSelectCard,
  onInspect,
  onAction,
  handExpanded,
  onHandExpandedChange,
  abilityCount,
  hasExtraOptions = false,
  onOpenAbilities,
  onOpenLog,
  hasUnreadLog,
  unreadLogCount,
  onMarkLogSeen,
  logPeekOpen,
  onLogPeekOpenChange,
  onOpenCorpInstall,
  runnerFlow,
  aiThinking,
  waitingForOpponent = false,
  compact = false,
}) => {
  const seat = useSeat();
  const isCorp = side === 'corp';
  const resolvedTheme: SideCode = themeSide ?? side ?? 'runner';
  const isCorpTheme = resolvedTheme === 'corp';
  const r = isCorpTheme ? 'rounded-[6px]' : 'rounded-[2px]';
  const handHit = useHandHit(side ?? 'runner');
  const reduced = shouldReduceMotion();
  const showCorpWindow = corpCanAct ?? (side === 'corp' && canAct);
  const showRunnerWindow = runnerCanAct ?? (side === 'runner' && canAct);
  const isActiveTurn = side !== null && state.activePlayer === side && canAct;
  const startingCorpTurn = isCorp && state.turnStep?.kind === 'corp_turn_start';
  const selectedCard = selectedCardId ? handCards.find(c => c.instanceId === selectedCardId) : undefined;
  const overLimit = handCards.length > handSizeLimit;

  // Support both controlled (MobileGameShell) and uncontrolled (standalone tests) mini-peek state
  const [internalPeekOpen, setInternalPeekOpen] = useState(false);
  const isLogPeekOpen = logPeekOpen ?? internalPeekOpen;
  const setLogPeekOpen = (next: boolean) => {
    if (onLogPeekOpenChange) onLogPeekOpenChange(next);
    else setInternalPeekOpen(next);
  };

  // Viewer-safe log projection (mirrors LogFeed secret redaction so opponent secrets never leak)
  const effectiveViewer: Viewer = viewer ?? (side ?? 'corp');
  const visibleLogs = useMemo(
    () =>
      state.log
        .map((log, index) => ({
          log,
          index,
          message: log.secret?.from === effectiveViewer ? log.secret.publicMessage : log.message,
        }))
        .filter(entry => Boolean(entry.message)),
    [state.log, effectiveViewer],
  );
  const latestLog = visibleLogs.length > 0 ? visibleLogs[visibleLogs.length - 1] : null;
  const recentLogs = visibleLogs.slice(compact ? -4 : -5);
  const badgeUnreadCount = unreadLogCount ?? (hasUnreadLog ? 1 : 0);

  // Subtle arrival flash when a new visible log entry lands
  const prevLatestIndexRef = useRef<number>(latestLog?.index ?? -1);
  const [tickerFlashSeq, setTickerFlashSeq] = useState(0);
  useEffect(() => {
    const nextIdx = latestLog?.index ?? -1;
    if (nextIdx > prevLatestIndexRef.current && prevLatestIndexRef.current >= 0) {
      setTickerFlashSeq(s => s + 1);
    }
    prevLatestIndexRef.current = nextIdx;
  }, [latestLog?.index]);

  const endTurnAction: GameAction | null =
    side === 'corp'
      ? startingCorpTurn
        ? { type: 'START_TURN', player: 'corp' }
        : { type: 'END_TURN', player: 'corp' }
      : side === 'runner'
        ? { type: 'END_TURN', player: 'runner' }
        : null;

  // Same check as the desktop End Corp Turn button (ActionBars): don't end the turn past a scorable agenda unasked
  const scorableAgenda = side === 'corp' && !startingCorpTurn && legalFor(seat, 'corp').some(a => a.type === 'SCORE_AGENDA');
  const endTurn = async (action: GameAction) => {
    if (
      scorableAgenda &&
      !(await showConfirm('You have a fully advanced agenda ready to score. End your turn anyway?', {
        title: 'Agenda ready to score',
        confirmLabel: 'End turn anyway',
        danger: true,
      }))
    ) {
      return;
    }
    onAction(action);
  };

  const zeroClicks =
    (side === 'corp' && !startingCorpTurn && state.corp.clicks === 0) ||
    (side === 'runner' && state.runner.clicks === 0);

  const [disabledHint, setDisabledHint] = useState<string | null>(null);
  const [brokenArt, setBrokenArt] = useState<ReadonlySet<string>>(() => new Set());

  // Clear any tap-to-explain disabled banner once the game state advances or card selection changes
  useEffect(() => {
    setDisabledHint(null);
  }, [state, selectedCardId]);

  useEffect(() => {
    if (!disabledHint) return;
    const id = window.setTimeout(() => setDisabledHint(null), 3200);
    return () => window.clearTimeout(id);
  }, [disabledHint]);

  const showDisabledReason = (label: string, reason: string | null | undefined) => {
    if (!reason) return;
    setDisabledHint(`${label}: ${reason}`);
  };

  // Selected card action computation (mirrors ActionBars via seat legality)
  const selectedAction =
    selectedCard && side && isActiveTurn
      ? computeHandCardAction({
          card: selectedCard,
          state,
          side,
          seat,
          runnerFlow,
          onAction,
          onSelectCard,
          onHandExpandedChange,
          onOpenCorpInstall,
          onOpenAbilities,
        })
      : null;

  // Playability map for subtle dimming of unplayable cards during your active turn
  const playableHandIds = useMemo(() => {
    if (!isActiveTurn || !side) return null;
    const set = new Set<string>();
    for (const card of handCards) {
      const act = computeHandCardAction({
        card,
        state,
        side,
        seat,
        runnerFlow,
        onAction,
        onSelectCard,
        onHandExpandedChange,
        onOpenCorpInstall,
        onOpenAbilities,
      });
      if (act && !act.disabled) set.add(card.instanceId);
    }
    return set;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isActiveTurn, side, handCards, state, seat]);

  const handleCardTap = (card: CardInstance) => {
    if (isLogPeekOpen) setLogPeekOpen(false);
    if (selectedCardId === card.instanceId) {
      onSelectCard(null);
    } else {
      onSelectCard(card.instanceId);
    }
  };

  const handleToggleTicker = () => {
    const next = !isLogPeekOpen;
    setLogPeekOpen(next);
    if (next) onMarkLogSeen?.();
  };

  const accentBtn = isCorpTheme
    ? 'bg-white/[0.05] active:bg-sky-900/50 border-sky-300/25 text-sky-100 font-semibold'
    : 'bg-[#190c16] active:bg-pink-950/90 border-pink-500/35 text-pink-100 font-bold';
  const endBtn = isCorpTheme
    ? 'bg-gradient-to-b from-sky-600 to-sky-700 border-sky-400 text-white font-semibold'
    : 'bg-gradient-to-b from-pink-600 to-pink-700 border-pink-400 text-white font-bold';

  const gainCreditAction: GameAction | null = side ? { type: 'GAIN_CREDIT', player: side } : null;
  const drawCardAction: GameAction | null = side ? { type: 'DRAW_CARD', player: side } : null;
  const removeTagAction: GameAction = { type: 'REMOVE_TAG', player: 'runner' };
  const purgeAction: GameAction = { type: 'PURGE_VIRUS', player: 'corp' };

  const canGainCredit = !!gainCreditAction && seat.can(gainCreditAction);
  const canDrawCard = !!drawCardAction && seat.can(drawCardAction);
  const canRemoveTag = seat.can(removeTagAction);
  const canPurge = seat.can(purgeAction);
  const canEndTurn = !!endTurnAction && seat.can(endTurnAction);

  const gainCreditReason = gainCreditAction && !canGainCredit ? seat.reason(gainCreditAction) : null;
  const drawCardReason = drawCardAction && !canDrawCard ? seat.reason(drawCardAction) : null;
  const removeTagReason = !canRemoveTag ? seat.reason(removeTagAction) : null;
  const purgeReason = !canPurge ? seat.reason(purgeAction) : null;
  const endTurnReason = endTurnAction && !canEndTurn ? seat.reason(endTurnAction) : null;

  const logDotClass = (player: string) =>
    player === 'corp' ? 'bg-cyan-400' : player === 'runner' ? 'bg-pink-400' : 'bg-slate-400';

  return (
    <div
      data-testid="mobile-thumb-cockpit"
      data-theme-side={resolvedTheme}
      className={`relative shrink-0 border-t pb-[env(safe-area-inset-bottom)] z-20 ${
        isCorpTheme
          ? 'bg-gradient-to-b from-[#0d1624] to-[#070c15] border-sky-300/35'
          : 'bg-gradient-to-b from-[#130a13] to-[#07050a] border-pink-400/35'
      }`}
    >
      {/* Inline Recent-Activity Mini-Peek Overlay (opaque panel floating cleanly above cockpit without reflowing the board) */}
      {isLogPeekOpen && (
        <div
          data-testid="mobile-log-peek"
          className={`absolute left-0 right-0 bottom-full z-30 border-t shadow-[0_-18px_40px_rgba(0,0,0,0.95)] ${
            !reduced ? 'fx-mobile-bar-swap' : ''
          } ${
            isCorpTheme
              ? 'bg-[#0a1220] border-sky-300/45'
              : 'bg-[#110812] border-pink-400/45'
          }`}
        >
          <div
            className={`px-2.5 py-1.5 flex items-center justify-between gap-2 border-b text-[11px] ${
              isCorpTheme ? 'border-sky-300/20 bg-[#0e1a2d]' : 'border-pink-400/20 bg-[#1a0d19]'
            }`}
          >
            <span
              className={`uppercase tracking-wider truncate ${
                isCorpTheme ? 'text-sky-300 font-semibold' : 'text-pink-300 font-bold'
              }`}
            >
              {isCorpTheme ? 'Recent Activity' : 'SYS.TRACE // RECENT'}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid="mobile-log-chip"
                onClick={() => {
                  setLogPeekOpen(false);
                  onOpenLog();
                }}
                className={`px-2 py-0.5 ${r} border text-[10px] font-bold inline-flex items-center gap-0.5 ${
                  isCorpTheme
                    ? 'border-sky-300/30 bg-white/[0.06] text-sky-100 active:bg-white/[0.12]'
                    : 'border-pink-400/35 bg-[#200f1d] text-pink-100 active:bg-[#2d1529]'
                }`}
              >
                <span>Full Log</span>
                <ArrowUpRight className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => setLogPeekOpen(false)}
                aria-label="Hide recent log"
                className="h-6 w-6 flex items-center justify-center rounded text-slate-400 active:text-white"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
          <div className="px-2.5 py-2 space-y-1.5 text-[11px] font-mono">
            {recentLogs.length === 0 ? (
              <div className="text-slate-500 italic">No events yet</div>
            ) : (
              recentLogs.map((entry, idx) => (
                <div
                  key={`m-log-peek-${entry.index}`}
                  className={`flex items-start gap-1.5 leading-snug ${
                    idx === recentLogs.length - 1 ? 'text-slate-50 font-semibold' : 'text-slate-300'
                  }`}
                >
                  <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${logDotClass(entry.log.player)}`} aria-hidden="true" />
                  <span className="line-clamp-2 break-words">{entry.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Paid-ability priority window banner (renders for both sides in Open Table; empty:hidden outside priority windows) */}
      {(showCorpWindow || showRunnerWindow) && (
        <div
          className={`px-2 py-1 border-b flex flex-col gap-1 empty:hidden ${
            isCorpTheme ? 'border-sky-300/20 bg-[#08101c]' : 'border-pink-400/20 bg-[#0f0810]'
          }`}
        >
          {showCorpWindow && <WindowBar state={state} side="corp" onAction={onAction} compact />}
          {showRunnerWindow && <WindowBar state={state} side="runner" onAction={onAction} compact />}
        </div>
      )}

      {/* Brief tap-to-explain notice when a disabled action pill is tapped */}
      {disabledHint && (
        <div
          data-testid="mobile-disabled-reason"
          role="status"
          onClick={() => setDisabledHint(null)}
          className="px-2.5 py-1 border-b border-amber-600/50 bg-amber-950/50 text-[11px] font-mono text-amber-200 flex items-center justify-between gap-2"
        >
          <span className="truncate">{disabledHint}</span>
          <X className="w-3 h-3 shrink-0 text-amber-400" />
        </div>
      )}

      {/* Online waiting-on-opponent notice when active-turn buttons are locked waiting on priority/server */}
      {waitingForOpponent && isActiveTurn && !state.winner && (
        <div
          data-testid="mobile-waiting-opponent"
          role="status"
          className="px-2.5 py-1 border-b border-slate-800/80 bg-[#0b111d] text-[11px] font-mono text-amber-300/90 flex items-center gap-1.5"
        >
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse shrink-0" />
          <span>Waiting on opponent…</span>
        </div>
      )}

      {/* Live 28px Viewer-Safe Event Ticker (always thumb-reachable; toggles inline mini-peek) */}
      <button
        type="button"
        data-testid="mobile-log-ticker"
        aria-expanded={isLogPeekOpen}
        onClick={handleToggleTicker}
        className={`relative w-full ${compact ? 'h-6' : 'h-7'} px-2.5 flex items-center justify-between gap-2 text-left border-b transition-colors ${
          isCorpTheme
            ? 'border-sky-300/15 bg-[#050a12]/80 active:bg-sky-950/40'
            : 'border-pink-400/15 bg-[#08040a]/80 active:bg-pink-950/40'
        }`}
      >
        {tickerFlashSeq > 0 && !reduced && (
          <span
            key={`m-ticker-flash-${tickerFlashSeq}`}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 ${
              isCorpTheme ? 'fx-mobile-ticker-flash-corp' : 'fx-mobile-ticker-flash-runner'
            }`}
          />
        )}
        <div className="relative flex items-center gap-1.5 min-w-0 flex-1">
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${latestLog ? logDotClass(latestLog.log.player) : 'bg-slate-600'}`}
            aria-hidden="true"
          />
          <span className="text-[11px] font-mono text-slate-300 truncate">
            {latestLog ? latestLog.message : 'Game started'}
          </span>
        </div>
        <div className="relative flex items-center gap-1.5 shrink-0 font-mono text-[10px]">
          {badgeUnreadCount > 0 && !isLogPeekOpen && (
            <span
              data-testid="mobile-log-unread"
              className="px-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 font-bold leading-4"
            >
              +{badgeUnreadCount}
            </span>
          )}
          <span className="inline-flex items-center gap-0.5 text-slate-400 font-semibold">
            <span>{isLogPeekOpen ? 'Hide' : 'Log'}</span>
            {isLogPeekOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
          </span>
        </div>
      </button>

      {/* Modal Action Bar — swaps in place between selected-card actions and idle turn actions */}
      {selectedCard ? (
        (() => {
          const selDef = cardDef(selectedCard);
          const selIsIce = selDef.type_code === 'ice';
          const selTypes = selIsIce ? iceSubtypes(selectedCard) : breakerTypes(selectedCard);
          const showBlocked = Boolean(selectedAction?.disabled && selectedAction.reason);
          return (
            <div
              key="cockpit-bar-selected"
              data-testid="mobile-selected-card-bar"
              className={`px-2 ${compact ? 'min-h-[42px] py-1' : 'min-h-[50px] py-1.5'} bg-amber-500/[0.08] border-b border-amber-500/40 flex items-center gap-1.5 text-xs ${
                !reduced ? 'fx-mobile-bar-swap' : ''
              }`}
            >
              <button
                type="button"
                onClick={() => onSelectCard(null)}
                aria-label="Clear selection"
                data-testid="mobile-clear-selected"
                className={`${compact ? 'h-8 w-7' : 'h-9 w-8'} shrink-0 flex items-center justify-center ${r} border border-slate-700/90 bg-slate-900/90 active:bg-slate-800 text-slate-300`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1 min-w-0">
                  {selTypes.length > 0 && (
                    <IceTypeIcons types={selTypes} side={selIsIce ? 'ice' : 'breaker'} row className="text-[7px] shrink-0" />
                  )}
                  <span className="font-bold text-amber-200 truncate">{selDef.title}</span>
                </div>
                {showBlocked ? (
                  <div
                    data-testid="mobile-blocked-reason"
                    className="text-[10px] font-mono text-amber-300/95 leading-tight line-clamp-2"
                  >
                    {selectedAction!.reason}
                  </div>
                ) : (
                  <div className="text-[10px] text-slate-400 capitalize truncate">
                    {selDef.type_code}
                    {selDef.keywords ? ` · ${selDef.keywords}` : ''}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => onInspect(selectedCard)}
                  data-testid="mobile-inspect-selected"
                  className={`${compact ? 'h-8 px-2' : 'h-9 px-2.5'} ${r} bg-slate-900 active:bg-slate-800 border border-slate-600/80 text-slate-200 font-bold text-xs inline-flex items-center gap-1`}
                >
                  <Eye className="w-3.5 h-3.5 text-amber-400" />
                  <span>Info</span>
                </button>
                {selectedAction && (
                  <>
                    <span
                      className="inline-flex"
                      onClick={selectedAction.disabled ? () => showDisabledReason(selectedAction.label, selectedAction.reason) : undefined}
                    >
                      <button
                        type="button"
                        disabled={selectedAction.disabled}
                        title={selectedAction.reason ?? undefined}
                        onClick={selectedAction.onClick}
                        data-testid="mobile-play-selected"
                        className={`${compact ? 'h-8 px-2.5' : 'h-9 px-3'} ${r} bg-gradient-to-b from-amber-400 to-amber-500 text-black font-bold text-xs border border-amber-300 inline-flex items-center gap-1 disabled:opacity-40 disabled:pointer-events-none`}
                      >
                        {selectedAction.label === 'Play' ? <Play className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
                        <span>{selectedAction.label}</span>
                        {selectedAction.cost !== null && (
                          <span className="tabular-nums">
                            (<Credits amount={selectedAction.cost} />)
                          </span>
                        )}
                      </button>
                    </span>
                    {selectedAction.onTrashFirst && (
                      <button
                        type="button"
                        onClick={selectedAction.onTrashFirst}
                        title="Trash installed programs first"
                        aria-label="Install after trashing installed programs"
                        className={`${compact ? 'h-8 px-1.5' : 'h-9 px-2'} ${r} bg-amber-950/90 active:bg-amber-900 border border-amber-500/80 text-amber-200 font-bold text-xs inline-flex items-center`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })()
      ) : (
        /* Idle Turn Action Strip (clean, zero horizontal overflow on 375px even on Busy Board) */
        <div
          key="cockpit-bar-idle"
          className={`px-2 ${compact ? 'min-h-[42px] py-1' : 'min-h-[50px] py-1.5'} border-b flex items-center gap-1.5 ${
            isCorpTheme ? 'border-sky-300/15' : 'border-pink-400/15'
          } ${!reduced ? 'fx-mobile-bar-swap' : ''}`}
        >
          <div className="flex-1 min-w-0 flex items-center gap-1.5">
            {isActiveTurn && side && gainCreditAction && drawCardAction ? (
              <>
                <span
                  className="inline-flex flex-1 max-w-[76px]"
                  onClick={!canGainCredit ? () => showDisabledReason('+1 Credit', gainCreditReason) : undefined}
                >
                  <button
                    type="button"
                    onClick={() => onAction(gainCreditAction)}
                    disabled={!canGainCredit}
                    title={gainCreditReason ?? undefined}
                    className={`w-full ${compact ? 'h-8' : 'h-9'} px-2 ${r} border text-xs inline-flex items-center justify-center gap-1 disabled:opacity-40 disabled:pointer-events-none ${accentBtn}`}
                  >
                    <CreditIcon className="w-3.5 h-3.5 text-amber-400" />
                    <span>+1</span>
                  </button>
                </span>
                <span
                  className="inline-flex flex-1 max-w-[82px]"
                  onClick={!canDrawCard ? () => showDisabledReason('Draw Card', drawCardReason) : undefined}
                >
                  <button
                    type="button"
                    onClick={() => onAction(drawCardAction)}
                    disabled={!canDrawCard}
                    title={drawCardReason ?? undefined}
                    className={`w-full ${compact ? 'h-8' : 'h-9'} px-2 ${r} border text-xs inline-flex items-center justify-center gap-1 disabled:opacity-40 disabled:pointer-events-none ${accentBtn}`}
                  >
                    <Layers className={`w-3.5 h-3.5 ${isCorp ? 'text-cyan-400' : 'text-pink-400'}`} />
                    <span>Draw</span>
                  </button>
                </span>
                {side === 'runner' && state.runner.tags > 0 && (
                  <span
                    className="inline-flex shrink-0"
                    onClick={!canRemoveTag ? () => showDisabledReason('Remove Tag', removeTagReason) : undefined}
                  >
                    <button
                      type="button"
                      onClick={() => onAction(removeTagAction)}
                      disabled={!canRemoveTag}
                      title={removeTagReason ?? undefined}
                      className={`${compact ? 'h-8' : 'h-9'} px-2 ${r} border border-red-500/75 bg-red-950/80 active:bg-red-900/80 text-red-200 text-xs font-bold inline-flex items-center gap-1 shrink-0 disabled:opacity-40 disabled:pointer-events-none`}
                    >
                      <TagIcon className="w-3.5 h-3.5 text-red-400" />
                      <span>Untag</span>
                    </button>
                  </span>
                )}
                {side === 'corp' && virusCountersInPlay(state) > 0 && (
                  <span
                    className="inline-flex shrink-0"
                    onClick={!canPurge ? () => showDisabledReason('Purge Viruses', purgeReason) : undefined}
                  >
                    <button
                      type="button"
                      onClick={() => onAction(purgeAction)}
                      disabled={!canPurge}
                      title={purgeReason ?? undefined}
                      className={`${compact ? 'h-8' : 'h-9'} px-2 ${r} border border-lime-500/60 bg-lime-950/60 active:bg-lime-900/60 text-lime-200 text-xs font-bold inline-flex items-center gap-1 shrink-0 disabled:opacity-40 disabled:pointer-events-none`}
                    >
                      <VirusIcon className="w-3.5 h-3.5 text-lime-400" />
                      <span>Purge</span>
                    </button>
                  </span>
                )}
              </>
            ) : (
              <div className="min-w-0 flex-1 flex items-center gap-1.5 text-xs text-slate-400 truncate">
                <span className="truncate" data-testid={waitingForOpponent && !state.winner ? 'mobile-waiting-opponent' : undefined}>
                  {aiThinking
                    ? 'AI thinking…'
                    : state.winner
                      ? 'Game over'
                      : waitingForOpponent
                        ? 'Waiting on opponent…'
                        : `${state.activePlayer === 'corp' ? 'Corp' : 'Runner'}'s turn`}
                </span>
              </div>
            )}

            {/* Usable Abilities / Options Chip */}
            {(abilityCount > 0 || hasExtraOptions) && (
              <button
                type="button"
                onClick={onOpenAbilities}
                data-testid="mobile-abilities-chip"
                className={`${compact ? 'h-8' : 'h-9'} px-2.5 ${r} border border-amber-500/70 bg-amber-950/50 active:bg-amber-900/65 text-amber-200 text-xs font-bold inline-flex items-center gap-0.5 shrink-0 tabular-nums`}
                title="View usable card abilities and extra actions"
              >
                <Zap className="w-3.5 h-3.5 text-amber-400 fill-amber-400/25" />
                <span>{abilityCount > 0 ? abilityCount : '···'}</span>
              </button>
            )}
          </div>

          {/* Pinned End / Start Turn CTA */}
          {isActiveTurn && endTurnAction && (
            <span
              className="inline-flex shrink-0"
              onClick={!canEndTurn ? () => showDisabledReason(startingCorpTurn ? 'Start Turn' : 'End Turn', endTurnReason) : undefined}
            >
              <button
                type="button"
                onClick={() => void endTurn(endTurnAction)}
                disabled={!canEndTurn}
                title={endTurnReason ?? undefined}
                data-testid="end-turn"
                className={`${compact ? 'h-8' : 'h-9'} px-3 ${r} border text-xs inline-flex items-center gap-1 shrink-0 shadow disabled:opacity-40 disabled:pointer-events-none ${endBtn} ${
                  zeroClicks ? (isCorp ? 'end-turn-pulse end-turn-corp' : 'end-turn-pulse end-turn-runner') : ''
                }`}
              >
                <span>{startingCorpTurn ? 'Start' : 'End'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </span>
          )}
        </div>
      )}

      {/* Integrated Hand Strip (reclaims the 26px header row into a compact left anchor) */}
      {side && (
        <div
          data-testid={`hand-dock-${side}`}
          className={`relative bg-[#04070d]/95 ${handHit > 0 && !reduced ? 'fx-hand-recoil' : ''}`}
        >
          {handHit > 0 && !reduced && (
            <span
              key={`m-dock-hand-hit-${handHit}`}
              aria-hidden="true"
              className="fx-hand-hit-flash pointer-events-none absolute inset-0 z-20"
            />
          )}

          <div className={`flex items-stretch gap-1.5 px-2 ${compact ? 'py-1' : 'py-1.5'}`}>
            {/* Compact Left Anchor: displays HQ/GRP count + toggles art expansion */}
            <button
              type="button"
              onClick={() => onHandExpandedChange(!handExpanded)}
              data-testid="mobile-hand-toggle"
              aria-expanded={handExpanded}
              aria-label={handExpanded ? 'Tuck hand' : 'Expand hand'}
              className={`shrink-0 w-11 ${r} border flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold tabular-nums transition-colors ${
                overLimit
                  ? 'border-amber-400/75 bg-amber-950/35 text-amber-300'
                  : isCorpTheme
                    ? 'border-sky-300/25 bg-white/[0.04] active:bg-white/[0.1] text-sky-300'
                    : 'border-pink-400/30 bg-[#170b15] active:bg-[#241220] text-pink-300'
              }`}
            >
              <span className="text-[9px] uppercase tracking-wider opacity-80 leading-none">
                {isCorp ? 'HQ' : 'GRP'}
              </span>
              <span className="leading-none">
                {handCards.length}/{handSizeLimit}
              </span>
              {handExpanded ? (
                <ChevronDown className="w-3 h-3 opacity-80" />
              ) : (
                <ChevronUp className="w-3 h-3 opacity-80" />
              )}
            </button>

            <div
              data-testid={`hand-${side}`}
              className="flex-1 min-w-0 flex gap-1.5 overflow-x-auto snap-x"
            >
              {handCards.length === 0 ? (
                <div className="text-xs text-slate-500 italic self-center px-1">No cards in hand</div>
              ) : (
                handCards.map(card => {
                  const def = cardDef(card);
                  const selected = selectedCardId === card.instanceId;
                  const isIceCard = def.type_code === 'ice';
                  const cardTypeIcons = isIceCard ? iceSubtypes(card) : breakerTypes(card);
                  const typeIconSide = isIceCard ? 'ice' : 'breaker';
                  const liveCost = isPlayableType(card)
                    ? playCost(state, card)
                    : def.side_code === 'runner'
                      ? runnerInstallCost(state, card)
                      : def.cost ?? null;
                  const printed = def.cost ?? null;
                  const costColor =
                    liveCost !== null && printed !== null && liveCost !== printed
                      ? liveCost < printed
                        ? 'text-emerald-300'
                        : 'text-amber-300'
                      : 'text-amber-300';
                  const agendaRatio = def.agenda_points ? `${def.advancement_cost ?? 0}/${def.agenda_points}` : null;
                  const showArt = handExpanded && !brokenArt.has(card.cardCode);
                  const dimUnplayable = playableHandIds !== null && !selected && !playableHandIds.has(card.instanceId);

                  return (
                    <button
                      key={card.instanceId}
                      type="button"
                      data-hand-card
                      data-hand-card-id={card.instanceId}
                      data-playable={playableHandIds ? (playableHandIds.has(card.instanceId) ? 'true' : 'false') : undefined}
                      onClick={() => handleCardTap(card)}
                      className={`relative snap-start shrink-0 overflow-hidden ${
                        handExpanded
                          ? compact
                            ? 'w-[100px] h-[98px]'
                            : 'w-[104px] h-[112px]'
                          : compact
                            ? 'w-[98px] h-[38px]'
                            : 'w-[100px] h-[46px]'
                      } ${r} border text-left flex flex-col justify-between transition-all ${
                        selected
                          ? 'border-amber-400 ring-1 ring-amber-400/90 bg-[#1c160a]'
                          : isCorp
                            ? 'border-cyan-800/75 bg-[#0a1524]'
                            : 'border-pink-800/75 bg-[#170b15]'
                      } ${dimUnplayable ? 'opacity-55' : ''}`}
                    >
                      {/* Vertical card-type color stripe */}
                      <span
                        aria-hidden="true"
                        className={`pointer-events-none absolute left-0 top-0 bottom-0 w-[3px] z-10 ${cardTypeStripeClass(def.type_code)}`}
                      />

                      {handExpanded ? (
                        <>
                          {/* Art window: standard cards put art in the top half; ice puts text on top and art in the lower half */}
                          <div
                            className={`relative w-full ${compact ? 'h-[46px]' : 'h-[54px]'} shrink-0 bg-slate-950 overflow-hidden border-b border-white/10`}
                          >
                            {showArt ? (
                              <img
                                src={getCardFaceImageUrl(card, state)}
                                alt=""
                                loading="lazy"
                                data-testid="mobile-hand-art"
                                onError={() => setBrokenArt(prev => new Set(prev).add(card.cardCode))}
                                className={`w-full h-full object-cover ${
                                  isIceCard
                                    ? 'object-[50%_86%] scale-[1.30] origin-[56%_50%]'
                                    : 'object-[50%_18%] scale-[1.06]'
                                }`}
                              />
                            ) : (
                              <div
                                className={`w-full h-full ${
                                  isCorp ? 'bg-gradient-to-br from-cyan-950/70 to-slate-950' : 'bg-gradient-to-br from-pink-950/70 to-slate-950'
                                }`}
                              />
                            )}
                            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-3.5 bg-gradient-to-t from-black/70 to-transparent" />
                            {(liveCost !== null || agendaRatio) && (
                              <span
                                className={`absolute top-1 right-1 px-1 rounded bg-slate-950/90 border border-slate-700/80 text-[10px] font-bold leading-tight shadow tabular-nums ${costColor}`}
                              >
                                {liveCost !== null ? `${liveCost}¢` : agendaRatio}
                              </span>
                            )}
                          </div>
                          <div className="flex-1 min-h-0 pl-2 pr-1.5 py-1 flex flex-col justify-between gap-0.5">
                            <span className="text-[11px] font-bold text-slate-100 leading-tight line-clamp-2">
                              {def.title}
                            </span>
                            <div className="flex items-center justify-between gap-1 mt-auto">
                              <span className="text-[9px] uppercase tracking-wider text-slate-400 truncate">
                                {def.type_code}
                              </span>
                              {cardTypeIcons.length > 0 && (
                                <IceTypeIcons
                                  types={cardTypeIcons}
                                  side={typeIconSide}
                                  row
                                  className="text-[7px] shrink-0"
                                />
                              )}
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="pl-2 pr-1.5 py-1 h-full flex flex-col justify-between">
                          <div className="flex items-start justify-between gap-1">
                            <span className="text-[11px] font-bold text-slate-100 leading-tight truncate">
                              {def.title}
                            </span>
                            {(liveCost !== null || agendaRatio) && (
                              <span className={`text-[10px] font-bold leading-tight shrink-0 tabular-nums ${costColor}`}>
                                {liveCost !== null ? `${liveCost}¢` : agendaRatio}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[9px] capitalize text-slate-400 truncate">
                              {def.type_code}
                            </span>
                            {cardTypeIcons.length > 0 && (
                              <IceTypeIcons
                                types={cardTypeIcons}
                                side={typeIconSide}
                                row
                                className={compact ? 'text-[5.5px] shrink-0' : 'text-[6.5px] shrink-0'}
                              />
                            )}
                          </div>
                        </div>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
