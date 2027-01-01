import React from 'react';
import { Ban, FastForward, Hand, Menu, Play, Wifi, WifiOff } from 'lucide-react';
import { CardInstance, GameState, SideCode, knownInHandMarked } from '../../core';
import { shownCardDef } from '../../data/cards';
import { shouldReduceMotion } from '../animations';
import { knownSeenLabel } from '../knownSeen';
import { AgendaDiamondIcon, BadPublicityIcon, ClickIcon, CoreDamageIcon, CreditIcon, MuIcon, TagIcon } from '../components/CreditIcon';
import { StatTumbler } from '../components/StatTumbler';
import { StatCalloutTag } from '../components/TableFxOverlay';
import { PersonStops, STOP_LABELS, nextStops } from '../stops';
import {
  useBadPubPulse,
  useClickPulse,
  useCoreHit,
  useCreditPulse,
  useHandHit,
  useIdentityFlip,
  useIdentityPulse,
  useMuPulse,
  useTagFx,
} from '../tableFx';
import type { OnlineInfo } from '../useOnlineController';
import { canSeeCorpSecrets, canSeeRunnerSecrets, Viewer } from '../viewer';
import { cardConditionNote, cardTurnLimitStatus, runCreditPools } from '../liveValues';
import { removedCardsForSide, type ZoneId } from '../components/ZoneViewer';

interface MobileTopBarProps {
  state: GameState;
  online: OnlineInfo | null;
  aiThinking: boolean;
  stops: PersonStops;
  onStops: (level: PersonStops) => void;
  onOpenMenu: () => void;
  onOpenZone: (zone: ZoneId) => void;
  /** Chrome theme: sleek Obsidian Glass for Corp POV, sharp terminal for Runner POV. */
  themeSide?: SideCode;
  /** Trimmer vertical chrome for short phone landscape viewports. */
  compact?: boolean;
}

/** Slim top bar (~44px + safe-area-top) for the mobile app shell: menu, scores, turn/clicks, stops, online indicator. */
export const MobileTopBar: React.FC<MobileTopBarProps> = ({
  state,
  online,
  aiThinking,
  stops,
  onStops,
  onOpenMenu,
  onOpenZone,
  themeSide = 'runner',
  compact = false,
}) => {
  const { corp, runner, activePlayer, turnNumber, winner } = state;
  const isCorpTheme = themeSide === 'corp';
  const r = isCorpTheme ? 'rounded-[6px]' : 'rounded-[2px]';
  const activeClicks =
    activePlayer === 'corp'
      ? `${corp.clicks}/${corp.maxClicks}`
      : `${runner.clicks}/${runner.maxClicks}`;
  const onlineConnected = online?.status === 'open';
  const clickPulse = useClickPulse(activePlayer);
  const reduced = shouldReduceMotion();

  return (
    <header
      data-testid="mobile-top-bar"
      data-theme-side={themeSide}
      className={`shrink-0 pt-[env(safe-area-inset-top)] border-b shadow-lg z-30 ${
        isCorpTheme
          ? 'bg-gradient-to-b from-[#0d1624] to-[#070c15] border-sky-300/20'
          : 'bg-gradient-to-b from-[#120a12] to-[#07050a] border-pink-400/20'
      }`}
    >
      <div className={`${compact ? 'h-9' : 'h-11'} px-2 flex items-center justify-between gap-1.5`}>
        {/* Menu Trigger */}
        <button
          type="button"
          onClick={onOpenMenu}
          aria-label="Open game menu"
          data-testid="mobile-menu-button"
          className={`${compact ? 'h-7 w-8' : 'h-9 w-9'} shrink-0 flex items-center justify-center ${r} border text-slate-200 ${
            isCorpTheme
              ? 'bg-white/[0.05] active:bg-white/[0.1] border-sky-300/25'
              : 'bg-[#170c15] active:bg-[#241220] border-pink-500/30'
          }`}
        >
          <Menu className="w-4 h-4" />
        </button>

        {/* Tappable Agenda Score Pill */}
        <div
          className={`flex items-center gap-1 bg-[#04070c]/90 border ${r} px-1 py-0.5 shrink-0 ${
            isCorpTheme ? 'border-sky-300/20' : 'border-slate-800'
          }`}
        >
          <button
            type="button"
            data-testid="header-corp-score"
            onClick={() => onOpenZone('corp-score')}
            aria-label="Browse Corp score area"
            className={`relative flex items-center gap-1 px-2 h-7 ${isCorpTheme ? 'rounded-[4px]' : 'rounded-[2px]'} bg-cyan-950/80 border border-cyan-800/75 text-cyan-200 text-xs font-bold`}
          >
            <AgendaDiamondIcon className="w-3 h-3 text-cyan-400" />
            <StatTumbler value={corp.score} />
            <StatCalloutTag slot="corp-score" boardSide="corp" position="below" />
          </button>
          <span className="text-[10px] text-slate-600 font-bold uppercase px-0.5">vs</span>
          <button
            type="button"
            data-testid="header-runner-score"
            onClick={() => onOpenZone('runner-score')}
            aria-label="Browse Runner score area"
            className={`relative flex items-center gap-1 px-2 h-7 ${isCorpTheme ? 'rounded-[4px]' : 'rounded-[2px]'} bg-pink-950/80 border border-pink-800/75 text-pink-200 text-xs font-bold`}
          >
            <AgendaDiamondIcon className="w-3 h-3 text-pink-400" />
            <StatTumbler value={runner.score} />
            <StatCalloutTag slot="runner-score" boardSide="runner" position="below" />
          </button>
        </div>

        {/* Turn / Clicks + Online Status + Stops Toggle */}
        <div className="flex items-center gap-1 min-w-0">
          {online && (
            <span
              data-testid="online-connection"
              aria-label={
                !onlineConnected
                  ? 'Reconnecting to server'
                  : !online.opponentConnected
                    ? 'Opponent disconnected'
                    : `Online · ${online.code}`
              }
              className={`shrink-0 p-1 ${
                !onlineConnected || !online.opponentConnected ? 'text-amber-400 animate-pulse' : 'text-emerald-400'
              }`}
              title={
                !onlineConnected
                  ? 'Reconnecting…'
                  : !online.opponentConnected
                    ? 'Opponent disconnected'
                    : `Online · ${online.code}`
              }
            >
              {onlineConnected && online.opponentConnected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            </span>
          )}
          {aiThinking && (
            <span
              data-testid="ai-status"
              role="status"
              className={`shrink-0 h-7 px-1.5 ${r} border border-amber-500 bg-amber-950/40 text-amber-300 text-[10px] font-bold inline-flex items-center whitespace-nowrap animate-pulse select-none`}
            >
              AI…
            </span>
          )}
          {!winner && (
            <span
              data-testid={`${activePlayer}-clicks-pill`}
              className={`relative px-1.5 h-7 inline-flex items-center gap-1 ${r} border text-[11px] font-bold whitespace-nowrap ${
                activePlayer === 'corp'
                  ? 'border-cyan-700/80 bg-cyan-950/50 text-cyan-300'
                  : 'border-pink-700/80 bg-pink-950/50 text-pink-300'
              } ${clickPulse?.kind === 'loss' && !reduced ? 'fx-hit-shake' : ''}`}
            >
              {clickPulse && !reduced && clickPulse.kind === 'gain' && (
                <>
                  <span
                    key={`m-click-gain-fill-${clickPulse.id}`}
                    aria-hidden="true"
                    className="fx-click-gain-fill pointer-events-none absolute inset-0 rounded-[inherit]"
                  />
                  <span
                    key={`m-click-gain-ring-${clickPulse.id}`}
                    aria-hidden="true"
                    className="fx-click-halo pointer-events-none absolute inset-0 rounded-[inherit]"
                  />
                </>
              )}
              {clickPulse && !reduced && clickPulse.kind === 'loss' && (
                <>
                  <span
                    key={`m-click-loss-fill-${clickPulse.id}`}
                    aria-hidden="true"
                    className="fx-click-loss-fill pointer-events-none absolute inset-0 rounded-[inherit]"
                  />
                  <span
                    key={`m-click-loss-ring-${clickPulse.id}`}
                    aria-hidden="true"
                    className="fx-click-loss-ring pointer-events-none absolute inset-0 rounded-[inherit]"
                  />
                </>
              )}
              <span>T{turnNumber}</span>
              <span className="opacity-60">·</span>
              <span className="inline-flex items-center gap-0.5">
                {activeClicks}
                <ClickIcon className="w-3 h-3 text-red-400" />
              </span>
              <StatCalloutTag
                slot={activePlayer === 'corp' ? 'corp-clicks' : 'runner-clicks'}
                boardSide={activePlayer}
                position="below"
              />
            </span>
          )}
          <button
            type="button"
            data-testid="stops-toggle"
            onClick={() => onStops(nextStops(stops))}
            aria-label={`Stops: ${stops}`}
            title={STOP_LABELS[stops].title}
            className={`shrink-0 h-7 px-1.5 ${r} border text-[10px] font-bold inline-flex items-center gap-1 whitespace-nowrap ${
              stops === 'full'
                ? 'border-cyan-500 bg-cyan-950/50 text-cyan-300'
                : isCorpTheme
                  ? 'border-sky-300/20 bg-white/[0.04] text-slate-300'
                  : 'border-slate-700/90 bg-slate-900/70 text-slate-300'
            }`}
          >
            {stops === 'full' ? <Hand className="w-3 h-3" /> : <FastForward className="w-3 h-3" />}
            <span>{STOP_LABELS[stops].short}</span>
          </button>
        </div>
      </div>
    </header>
  );
};

interface MobileSideStatusProps {
  side: SideCode;
  edge: 'top' | 'bottom';
  state: GameState;
  viewer: Viewer;
  /** True when the side's identity currently has a legal paid/click ability. */
  idActionable?: boolean;
  onInspect: (card: CardInstance) => void;
  onOpenZone: (zone: ZoneId) => void;
}

/** Ultra-compact 1-row player status strip for mobile halves (ID, credits, MU/tags/BP, opponent hand, Stack/Heap/Archives). */
export const MobileSideStatus: React.FC<MobileSideStatusProps> = ({
  side,
  edge,
  state,
  viewer,
  idActionable = false,
  onInspect,
  onOpenZone,
}) => {
  const isCorp = side === 'corp';
  const player = isCorp ? state.corp : state.runner;
  const { corp, runner } = state;
  const pools = runCreditPools(state);
  const showOppHand = isCorp ? !canSeeCorpSecrets(viewer) : !canSeeRunnerSecrets(viewer);
  const handCount = isCorp ? corp.hq.length : runner.grip.length;
  const handLimit = player.handSizeLimit;
  const known = showOppHand ? knownInHandMarked(state, side) : [];
  const knownCount = known.length;
  const archivesCount = corp.archives.faceUp.length + corp.archives.faceDown.length;
  const removedCount = removedCardsForSide(state, side).length;
  const isTurn = !state.winner && state.activePlayer === side;
  const idTitle = shownCardDef(player.identity, state).title;
  const flip = useIdentityFlip(side);
  const idPulse = useIdentityPulse(side);
  const creditPulse = useCreditPulse(side);
  const muPulse = useMuPulse();
  const tagFx = useTagFx();
  const coreHit = useCoreHit();
  const badPubPulse = useBadPubPulse();
  const handHit = useHandHit(side);
  const reduced = shouldReduceMotion();
  const calloutPos: 'above' | 'below' = edge === 'top' ? 'below' : 'above';
  const flipTone = flip?.flipped
    ? 'fx-id-flip-inboard-violet'
    : isCorp
      ? 'fx-id-flip-inboard-corp'
      : 'fx-id-flip-inboard-runner';

  const borderClass =
    edge === 'top'
      ? `border-b ${isCorp ? 'border-cyan-900/50 bg-[#07111d]/95' : 'border-pink-900/50 bg-[#130811]/95'}`
      : `border-t ${isCorp ? 'border-cyan-900/50 bg-[#07111d]/95' : 'border-pink-900/50 bg-[#130811]/95'}`;
  const showTagsPill = !isCorp && (runner.tags > 0 || tagFx?.kind === 'clear');

  const idTurnLimit = cardTurnLimitStatus(state, player.identity);
  const idConditionLive = Boolean(cardConditionNote(state, player.identity));

  return (
    <div
      data-testid={`mobile-status-${side}`}
      className={`shrink-0 px-2.5 h-7 flex items-center justify-between gap-2 text-[11px] font-mono ${borderClass}`}
    >
      <button
        type="button"
        data-testid={`${side}-identity`}
        data-turn-rail={idTurnLimit ?? undefined}
        data-condition-live={idConditionLive ? 'true' : undefined}
        onClick={() => onInspect(player.identity)}
        className={`relative flex items-center gap-1.5 min-w-0 text-left rounded-[2px] px-1 -mx-1 h-6 ${
          idActionable ? 'ring-1 ring-amber-400/90 bg-amber-950/40' : ''
        }`}
        title={`Inspect ${idTitle}`}
      >
        {idConditionLive && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[2px] overflow-hidden"
          >
            <span
              className={`absolute bottom-0 left-[12%] right-[12%] h-[1.5px] rounded-full ${
                isCorp ? 'fx-cond-rim-corp' : 'fx-cond-rim-runner'
              }`}
            />
          </span>
        )}
        {idTurnLimit && (
          <span
            data-testid={`mobile-turn-rail-${player.identity.instanceId}`}
            aria-hidden="true"
            className="pointer-events-none absolute -top-[1px] left-1/2 -translate-x-1/2 w-[26px] h-[3px] bg-[#050910]/90 border border-slate-400/30 p-[0.5px] overflow-hidden rounded-[1px] z-10"
          >
            <span
              className={`block w-full h-full rounded-[inherit] fx-turn-rail-fill ${
                idTurnLimit === 'spent'
                  ? 'fx-turn-rail-spent'
                  : isCorp
                    ? 'fx-turn-rail-armed-corp'
                    : 'fx-turn-rail-armed-runner'
              }`}
            />
          </span>
        )}
        {flip && !reduced && (
          <span
            key={`mobile-id-flip-${side}-${flip.id}`}
            data-testid={`mobile-identity-flip-${side}`}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 rounded-[2px] z-10 ${flipTone}`}
          />
        )}
        {idPulse > 0 && !reduced && (
          <span
            key={`mobile-id-pulse-${side}-${idPulse}`}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 rounded-[2px] z-10 ${
              isCorp ? 'fx-id-pulse-corp' : 'fx-id-pulse-runner'
            }`}
          />
        )}
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            isTurn
              ? isCorp
                ? 'bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.85)] animate-pulse'
                : 'bg-pink-400 shadow-[0_0_6px_rgba(244,114,182,0.85)] animate-pulse'
              : 'bg-slate-600'
          }`}
          aria-hidden="true"
        />
        <span className="text-slate-100 font-semibold truncate max-w-[8.75rem]">
          {idTitle}
        </span>
        {idActionable && <Play className="w-2.5 h-2.5 text-amber-400 fill-amber-400/30 shrink-0" />}
      </button>

      <div className="flex items-center gap-2 shrink-0 tabular-nums">
        {/* Credits */}
        <span
          data-testid={`${side}-credits`}
          className={`relative h-5 inline-flex items-center gap-0.5 rounded-[2px] font-bold text-amber-300 ${
            creditPulse > 0 && !reduced ? 'fx-pill-credit-up' : ''
          }`}
        >
          <CreditIcon className="w-3 h-3 text-amber-400" />
          <StatTumbler value={player.credits} />
          {!isCorp && (state.activeRun?.badPublicityCredits ?? 0) > 0 && (
            <span className="text-amber-200 text-[10px]">+{state.activeRun!.badPublicityCredits}</span>
          )}
          {isCorp && pools.corpRez && pools.corpRez.bonus > 0 && (
            <span className="text-emerald-300 text-[10px]">+{pools.corpRez.bonus}</span>
          )}
          <StatCalloutTag slot={isCorp ? 'corp-credits' : 'runner-credits'} boardSide={side} position={calloutPos} />
        </span>

        {/* MU (Runner) */}
        {!isCorp && (
          <span
            data-testid="runner-mu"
            className={`relative h-5 inline-flex items-center gap-0.5 rounded-[2px] text-cyan-300/95 font-bold ${
              muPulse > 0 && !reduced ? 'fx-mu-pulse' : ''
            }`}
          >
            <MuIcon className="w-3 h-3 text-cyan-400" />
            {runner.memoryUnitsUsed}/{runner.memoryUnitsTotal}
            <StatCalloutTag slot="runner-mu" boardSide="runner" position={calloutPos} />
          </span>
        )}

        {/* Tags (Runner, when > 0 or briefly during clear flash — urgent pill) */}
        {showTagsPill && (
          <span
            data-testid="runner-tags"
            className="relative px-1.5 h-5 inline-flex items-center gap-0.5 rounded-[2px] border border-red-500/80 bg-red-950/85 text-red-200 font-bold"
          >
            {tagFx && !reduced && tagFx.kind === 'clear' && (
              <span
                key={`m-tag-clear-${tagFx.id}`}
                aria-hidden="true"
                className="fx-tag-clear pointer-events-none absolute inset-0 rounded-[inherit]"
              />
            )}
            {tagFx && !reduced && tagFx.kind === 'lock' && (
              <span
                key={`m-tag-lock-${tagFx.id}`}
                aria-hidden="true"
                className="fx-mobile-flash pointer-events-none absolute inset-0 rounded-[inherit] bg-red-400/45"
              />
            )}
            <TagIcon className="w-3 h-3 text-red-400" />
            {runner.tags}
            <StatCalloutTag slot="runner-tags" boardSide="runner" position={calloutPos} />
          </span>
        )}

        {/* Core Damage (Runner, when > 0 — urgent pill) */}
        {!isCorp && runner.coreDamage > 0 && (
          <span
            data-testid="runner-core-damage"
            className={`relative px-1.5 h-5 inline-flex items-center gap-0.5 rounded-[2px] border border-red-600/80 bg-red-950/80 text-red-300 font-bold ${
              coreHit > 0 && !reduced ? 'fx-core-stamp' : ''
            }`}
          >
            <CoreDamageIcon className="w-3 h-3 text-red-400" />
            {runner.coreDamage}
            <StatCalloutTag slot="runner-core" boardSide="runner" position={calloutPos} />
          </span>
        )}

        {/* Bad Publicity (Corp, when > 0 — urgent pill) */}
        {isCorp && corp.badPublicity > 0 && (
          <span
            data-testid="corp-bad-publicity"
            className="relative px-1.5 h-5 inline-flex items-center gap-0.5 rounded-[2px] border border-amber-600/80 bg-amber-950/75 text-amber-300 font-bold"
          >
            {badPubPulse > 0 && !reduced && (
              <span
                key={`m-badpub-ring-${badPubPulse}`}
                aria-hidden="true"
                className="fx-badpub-ring pointer-events-none rounded-[inherit]"
              />
            )}
            <BadPublicityIcon className="w-3 h-3 text-amber-400" />
            {corp.badPublicity}
            <StatCalloutTag slot="corp-badpub" boardSide="corp" position={calloutPos} />
          </span>
        )}

        {/* Opponent Hidden Hand Count */}
        {showOppHand && (
          <button
            type="button"
            data-testid={`hand-${side}`}
            onClick={knownCount > 0 ? () => onOpenZone(isCorp ? 'known-hq' : 'known-grip') : undefined}
            className={`relative h-5 inline-flex items-center gap-0.5 rounded-[2px] font-semibold ${
              !isCorp && handCount <= 1
                ? 'px-1.5 border border-red-500/80 bg-red-950/80 text-red-200 font-bold'
                : 'text-slate-300'
            } ${handHit > 0 && !reduced ? 'fx-hand-recoil' : ''}`}
            title={`${isCorp ? 'Corp HQ' : 'Runner Grip'}: ${handCount}/${handLimit}`}
          >
            {handHit > 0 && !reduced && (
              <span
                key={`m-opp-hand-hit-${handHit}`}
                aria-hidden="true"
                className="fx-hand-hit-flash pointer-events-none absolute inset-0 rounded-[inherit]"
              />
            )}
            <span className="text-slate-400">{isCorp ? 'HQ' : 'Grip'}</span>
            <span className={!isCorp && handCount <= 1 ? '' : isCorp ? 'text-cyan-300 font-bold' : 'text-pink-300 font-bold'}>
              {handCount}/{handLimit}
            </span>
            {knownCount > 0 && <span className="text-amber-300">({knownSeenLabel(known)})</span>}
            <StatCalloutTag slot={isCorp ? 'corp-hand' : 'runner-hand'} boardSide={side} position={calloutPos} />
          </button>
        )}

        {/* Runner Stack Count (browsable once game ends) */}
        {!isCorp && (
          <button
            type="button"
            data-testid="pile-stack"
            onClick={state.winner ? () => onOpenZone('stack') : undefined}
            className="h-5 inline-flex items-center text-slate-400 font-semibold"
            title={`Stack: ${runner.stack.length} cards`}
          >
            Stk {runner.stack.length}
          </button>
        )}

        {/* Quick Discard Pile Link */}
        <button
          type="button"
          data-testid={isCorp ? 'pile-archives' : 'pile-heap'}
          onClick={() => onOpenZone(isCorp ? 'archives' : 'heap')}
          className="h-5 inline-flex items-center text-slate-300 active:text-white underline decoration-slate-600/80 underline-offset-2 font-semibold"
          title={isCorp ? 'Browse Archives' : 'Browse Heap'}
        >
          {isCorp ? `Arch ${archivesCount}` : `Heap ${runner.heap.length}`}
        </button>

        {/* Removed from game (when > 0) */}
        {removedCount > 0 && (
          <button
            type="button"
            data-testid={`zone-${side}-removed`}
            onClick={() => onOpenZone(isCorp ? 'corp-removed' : 'runner-removed')}
            className="h-5 inline-flex items-center gap-0.5 text-slate-300 active:text-white font-semibold"
            aria-label={isCorp ? 'Browse removed Corp cards' : 'Browse removed Runner cards'}
            title={isCorp ? `Removed Corp cards: ${removedCount}` : `Removed Runner cards: ${removedCount}`}
          >
            <Ban className="w-3 h-3 text-slate-400" />
            <span>{removedCount}</span>
          </button>
        )}
      </div>
    </div>
  );
};
