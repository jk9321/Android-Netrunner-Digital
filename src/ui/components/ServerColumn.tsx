import React from 'react';
import { motion } from 'framer-motion';
import { RunState, ServerState } from '../../core/types/state';
import { CardInstance, SideCode } from '../../core/types/card';
import type { Viewer } from '../viewer';
import { CardView } from './CardView';
import { cardDef } from '../../data/cards';
import { Database, Crosshair, ChevronsUp, Link2 } from 'lucide-react';
import { clearHostLink, lightHostLink, useHostLinkLit } from '../hostLinks';
import { hoverPromptServer, useBoardServerTarget, usePromptServerHighlight } from '../promptHighlight';
import type { IceSubtype } from '../../core/scripts/types';
import { advancementRequirement, rezCostOf } from '../../core';
import { serverRunStatus, useLiveGameState } from '../liveValues';
import { AgendaDiamondIcon, Credits } from './CreditIcon';
import { serverRunPreview } from '../encounterPlan';
import { useAnimationsEnabled } from '../animations';
import { markedServerOf, useConduitPlugging, useMarkCleared, useMarkIdentified, useMarkScanServer, useRemoteOpened, useRunEnded, useRunRedirect } from '../tableFx';

/** Card-flip icon representing rezzing (flipping a Corp card faceup). */
export function RezIcon({ className = 'w-[1.1em] h-[1.1em] shrink-0' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="5" y="3" width="14" height="18" rx="2" />
      <path d="M9 12l3-3 3 3" />
      <path d="M12 9v6" />
    </svg>
  );
}

interface ServerColumnProps {
  server: ServerState;
  activePlayer: SideCode;
  perspective?: Viewer;
  /** The run in progress, when it targets this server: highlights the server and the ice the Runner is at. */
  run?: RunState | null;
  onInitiateRun?: (serverId: string) => void;
  onSelectServer?: (serverId: string) => void;
  onRezCard?: (instanceId: string) => void;
  onAdvanceCard?: (instanceId: string, serverId: string) => void;
  onScoreCard?: (instanceId: string) => void;
  /** Legality checks from the engine; buttons only show when the action is legal. */
  canRez?: (card: CardInstance) => boolean;
  canAdvance?: (card: CardInstance) => boolean;
  canScore?: (card: CardInstance) => boolean;
  onInspectCard?: (card: CardInstance) => void;
  /** A central server's own card, first in its root: HQ's identity, R&D's deck, the Archives pile. */
  anchor?: React.ReactNode;
  /** Runner cards installed on a piece of this server's ice (Botulus, Tranquilizer). */
  hostedOnIce?: (ice: CardInstance) => CardInstance[];
  /** Installed cards targeting a piece of this server's ice via chosenCardId (Boomerang, Trieste Model Bioroids). */
  chosenForIce?: (ice: CardInstance) => CardInstance[];
  /** What a Corp root card chose via chosenCardId (e.g. Trieste Model Bioroids -> "HQ ice 1 · Biawak"). */
  chosenLabel?: (card: CardInstance) => string | undefined;
  /** The ice's subtypes (barrier, code gate, sentry), shown as icons when the viewer can see the ice. */
  iceTypes?: (ice: CardInstance) => IceSubtype[];
  /** True when the Corp board sits on the bottom half: ice grows upward toward the Runner and the root/header sit along the bottom. */
  mirrored?: boolean;
}


/**
 * A piece of ice lying sideways. Trojans hosted on it and cards targeting it (Boomerang, Trieste)
 * are named in tags, and hovering the ice outlines it with all linked cards (and vice versa).
 */
const IceSlot: React.FC<{
  ice: CardInstance;
  hosted: CardInstance[];
  chosen: CardInstance[];
  atRunner: boolean;
  /** Share of the card's width this ice tucks under the one before it (a long ice stack takes less height). */
  overlap?: number;
  children: React.ReactNode;
}> = ({ ice, hosted, chosen, atRunner, overlap = 0, children }) => {
  const lit = useHostLinkLit(ice.instanceId);
  const linkedIds = [...hosted.map(h => h.instanceId), ...chosen.map(c => c.instanceId)];
  const link = linkedIds.length > 0 ? [ice.instanceId, ...linkedIds] : null;
  return (
    <div
      data-run-ice={atRunner || undefined}
      onMouseEnter={link ? () => lightHostLink(link) : undefined}
      onMouseLeave={link ? clearHostLink : undefined}
      style={overlap > 0 ? { marginTop: `calc(var(--card-w) * ${-overlap})` } : undefined}
      // Overlapped ice comes forward while hovered or at the run, so its whole face can be read
      className={`relative card-sideways rounded-[2px] hover:z-20 ${atRunner ? 'run-ice z-20' : ''} ${lit ? 'host-link-lit' : ''}`}
    >
      {children}
    </div>
  );
};

/** Root card wrapper that lights up alongside its chosen ice when hovered (e.g. Trieste Model Bioroids). */
const RootCardSlot: React.FC<{ card: CardInstance; children: React.ReactNode }> = ({ card, children }) => {
  const lit = useHostLinkLit(card.instanceId);
  const link = card.chosenCardId ? [card.instanceId, card.chosenCardId] : null;
  return (
    <div
      className={`relative rounded-[2px] ${lit ? 'host-link-lit' : ''}`}
      onMouseEnter={link ? () => lightHostLink(link) : undefined}
      onMouseLeave={link ? clearHostLink : undefined}
    >
      {children}
    </div>
  );
};

/** The trojans on a piece of ice, named in a tag on it. */
const HostedTag: React.FC<{ ice: CardInstance; hosted: CardInstance[] }> = ({ ice, hosted }) => (
  <div
    data-tip={`Installed on this ice: ${hosted.map(h => cardDef(h).title).join(', ')}`}
    className="pointer-events-auto max-w-full min-w-0 flex items-center gap-[0.2em] rounded bg-pink-950/95 border border-pink-500 px-[0.2em] text-[0.8em] leading-[1.3em] font-bold text-pink-100"
    data-testid={`hosts-${ice.instanceId}`}
  >
    <Link2 className="w-[1.1em] h-[1.1em] shrink-0" />
    <span className="truncate">{hosted.map(h => cardDef(h).title).join(', ')}</span>
  </div>
);

/** Cards targeting this piece of ice via chosenCardId (Boomerang, Trieste Model Bioroids). */
const ChosenTag: React.FC<{ ice: CardInstance; chosen: CardInstance[] }> = ({ ice, chosen }) => (
  <div
    data-tip={`Targeted by: ${chosen.map(c => cardDef(c).title).join(', ')}`}
    className="pointer-events-auto max-w-full min-w-0 flex items-center gap-[0.2em] rounded bg-amber-950/95 border border-amber-400 px-[0.2em] text-[0.8em] leading-[1.3em] font-bold text-amber-100"
    data-testid={`chosen-by-${ice.instanceId}`}
  >
    <Crosshair className="w-[1.1em] h-[1.1em] shrink-0 text-amber-300" />
    <span className="truncate">{chosen.map(c => cardDef(c).title).join(', ')}</span>
  </div>
);

/** Ice stacks of three or more overlap a little, and more as they grow, so tall servers fit the table. */
export function iceOverlap(count: number): number {
  if (count < 3) return 0;
  return count >= 5 ? 0.35 : 0.22;
}

const ICE_PHASE_LABEL: Partial<Record<RunState['phase'], string>> = {
  approach_ice: 'Approaching',
  encounter_ice: 'Encountering',
  movement: 'Passed',
};

/** Rez, advance and score sit over the card, so they cost no table height; the card keeps them clear of its badges. */
const smallButton =
  'pointer-events-auto px-[0.2em] w-full min-w-0 overflow-hidden bg-[#0e1b2a]/95 hover:bg-sky-900/90 text-sky-100 text-[0.82em] leading-[1.55em] font-corp font-semibold whitespace-nowrap rounded-[5px] border border-sky-400/50 shadow flex items-center justify-center gap-0.5 transition-all';

/** Non-overlapping glowing left-edge Runner trace indicator that glides smoothly from Outer Ice -> Inner Ice -> Root (and across redirected servers). */
const RunnerTraceIndicator: React.FC<{ animated: boolean; plugging?: boolean }> = ({ animated, plugging = false }) => (
  <motion.div
    layoutId={animated ? 'runner-trace' : undefined}
    transition={animated ? { type: 'spring', stiffness: 460, damping: 34 } : { duration: 0 }}
    data-testid="runner-trace-indicator"
    aria-hidden="true"
    className={`pointer-events-none absolute -left-[7px] top-1.5 bottom-1.5 z-30 flex items-center transition-opacity duration-150 ${
      plugging ? 'opacity-0' : 'opacity-100'
    }`}
  >
    <span className="block w-[3px] h-full rounded-full bg-pink-400 shadow-[0_0_8px_rgba(244,114,182,0.95)]" />
    <span className="ml-[1px] text-[9px] leading-none text-pink-300 drop-shadow-[0_0_4px_rgba(244,114,182,0.9)]">▸</span>
  </motion.div>
);

export const ServerColumn: React.FC<ServerColumnProps> = ({
  server,
  activePlayer,
  perspective = 'both',
  run = null,
  onInitiateRun,
  onSelectServer,
  onRezCard,
  onAdvanceCard,
  onScoreCard,
  canRez = () => false,
  canAdvance = () => false,
  canScore = () => false,
  onInspectCard,
  anchor,
  hostedOnIce = () => [],
  chosenForIce = () => [],
  chosenLabel,
  iceTypes = () => [],
  mirrored = false,
}) => {
  const canCorpPeek = perspective !== 'runner';
  const gameState = useLiveGameState();
  const animationsOn = useAnimationsEnabled();
  const redirect = useRunRedirect();
  const runEnded = useRunEnded();
  const conduitPlugging = useConduitPlugging();
  const markScanServer = useMarkScanServer();
  const markLocked = useMarkIdentified();
  const markCleared = useMarkCleared();
  const remoteOpenSeq = useRemoteOpened(server.isRemote ? server.id : null);
  const isOpeningRemote = animationsOn && remoteOpenSeq > 0;
  const isMarked = (gameState ? markedServerOf(gameState) : null) === server.id;
  const isMarkScanning = animationsOn && markScanServer === server.id;
  const showMarkBrackets = isMarked && (!animationsOn || markScanServer === null);
  const showMarkLockFx = animationsOn && markLocked?.serverId === server.id;
  const isMarkClearing = animationsOn && !isMarked && markCleared?.serverId === server.id;
  const isRedirectTarget = redirect?.toServer === server.id;
  const isRunEndTarget = !run && runEnded?.serverId === server.id;
  const delayRail = animationsOn && conduitPlugging;
  const renderRezCost = (c: CardInstance) => {
    const printed = cardDef(c).cost || 0;
    const live = gameState ? rezCostOf(gameState, c) : printed;
    if (live !== printed) {
      return (
        <span className={live < printed ? 'text-emerald-300' : 'text-amber-300'}>
          <s className="opacity-60 mr-0.5">{printed}</s>
          <Credits amount={live} />
        </span>
      );
    }
    return <Credits amount={live} />;
  };
  const isHighlighted = usePromptServerHighlight(server.id);
  const serverTarget = useBoardServerTarget(server.id);
  const isRunTarget = run !== null;
  // Shorten "Remote Server 1" -> "Remote 1" so un-iced columns keep the server number readable beside the Run button
  const displayName = server.name.replace(/^Remote Server\b/, 'Remote');
  // The ice the Runner is at, and what they're doing there
  const runIceId =
    run && (run.phase === 'approach_ice' || run.phase === 'encounter_ice' || run.phase === 'movement')
      ? (run.encounter?.iceId ?? (run.icePosition !== null && !run.positionEmpty ? server.ice[run.icePosition]?.instanceId : undefined))
      : undefined;
  const iceLabel = run ? ICE_PHASE_LABEL[run.phase] : undefined;
  const atRoot = run !== null && (run.phase === 'approach_server' || run.phase === 'access');
  const isBreaching = run !== null && run.phase === 'access';
  // Visual top-to-bottom ice order: outermost always faces the Runner across the center line
  const orderedIce = mirrored ? [...server.ice].reverse() : server.ice;

  const runPreview =
    activePlayer === 'runner' && onInitiateRun && !isRunTarget && gameState
      ? serverRunPreview(gameState, server, canCorpPeek)
      : undefined;

  const runStatus = gameState ? serverRunStatus(gameState, server.id) : null;
  const runStatusNote =
    runStatus === 'success'
      ? 'Successful run this turn'
      : runStatus === 'attempted'
        ? 'Run attempted this turn'
        : null;
  const headerTitle = [
    server.name,
    isMarked ? "Runner's mark this turn" : null,
    runStatusNote,
  ]
    .filter(Boolean)
    .join(' — ');

  const headerEl = (
    <div className="flex items-center justify-between gap-1 w-full min-w-0 text-[12px] font-corp">
      <span
        className="font-semibold text-slate-200 flex items-center gap-1 min-w-0"
        title={headerTitle}
      >
        <Database className="w-3 h-3 text-sky-400/90 shrink-0" />
        <span className="truncate">{displayName}</span>
      </span>
      {activePlayer === 'runner' && onInitiateRun && !isRunTarget && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onInitiateRun(server.id);
          }}
          className="px-1.5 py-px text-[11px] font-mono uppercase tracking-wider bg-pink-950/90 text-pink-200 hover:bg-cyber-neonPink hover:text-white rounded-[2px] border border-pink-500 transition-colors flex items-center gap-0.5 font-bold shrink-0"
          data-tip={runPreview}
          data-tip-title={runPreview ? `Run ${displayName}` : undefined}
          title={runPreview ? undefined : 'Initiate Run on this server'}
        >
          <Crosshair className="w-3 h-3" /> Run
        </button>
      )}
    </div>
  );

  const runBannerEl = isRunTarget && (
    <div className="w-full px-1.5 py-0.5 rounded-[2px] bg-cyber-neonPink text-white text-[10px] font-bold font-mono uppercase tracking-wider shadow flex items-center justify-center gap-1 whitespace-nowrap">
      <Crosshair className="w-3 h-3 shrink-0" />
      <span>{atRoot ? (run?.phase === 'access' ? 'Breaching' : 'Approaching') : (iceLabel ?? 'Run target')}</span>
    </div>
  );

  const rootEl = (
    <div
      className={`relative flex gap-1 flex-nowrap justify-center items-start w-full rounded-[2px] transition-colors ${
        atRoot ? 'bg-pink-500/10 ring-1 ring-cyber-neonPink/60' : ''
      } ${isBreaching ? 'fx-breach-wave' : ''}`}
    >
      {atRoot && <RunnerTraceIndicator animated={animationsOn} plugging={delayRail} />}
      {anchor &&
        (serverTarget ? (
          <div
            className="contents"
            onClickCapture={(e) => {
              e.preventDefault();
              e.stopPropagation();
              hoverPromptServer(null);
              serverTarget.onClick();
            }}
          >
            {anchor}
          </div>
        ) : (
          anchor
        ))}
      {server.root.length === 0 && !anchor ? (
        <div className="card-fit rounded-[2px] border border-dashed border-slate-800 flex items-center justify-center text-[11px] text-slate-400 italic">
          Empty
        </div>
      ) : (
        server.root.map((card) => {
          const rootChosen = chosenLabel?.(card);
          const rootTag = card.chosenCardId ? (
            <div
              data-testid={`chosen-target-${card.instanceId}`}
              data-tip={`Chosen ice: ${rootChosen ?? 'installed ice'}`}
              className="pointer-events-auto max-w-full min-w-0 flex items-center gap-[0.2em] rounded bg-amber-950/95 border border-amber-400 px-[0.2em] text-[0.8em] leading-[1.3em] font-bold text-amber-100"
            >
              <Crosshair className="w-[1.1em] h-[1.1em] shrink-0 text-amber-300" />
              <span className="truncate">{rootChosen ?? 'Chosen ice'}</span>
            </div>
          ) : undefined;
          return (
          <RootCardSlot key={card.instanceId} card={card}>
            <CardView
              card={card}
              isFaceDown={!card.isRezzed && !card.faceUp}
              canPeek={canCorpPeek || !!card.runnerKnows}
              seen={!canCorpPeek && !!card.runnerKnows && !card.isRezzed && !card.faceUp}
              size="fit"
              onInspect={onInspectCard}
              tag={rootTag}
              actions={<>
              {canRez(card) && onRezCard && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRezCard(card.instanceId);
                  }}
                  className={smallButton}
                >
                  <RezIcon className="w-[1.1em] h-[1.1em] text-amber-400" /> Rez ({renderRezCost(card)})
                </button>
              )}
              {canAdvance(card) && onAdvanceCard && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onAdvanceCard(card.instanceId, server.id);
                  }}
                  className={smallButton}
                >
                  <ChevronsUp className="w-[1.1em] h-[1.1em] text-amber-400" /> Adv ({card.advancementCounters}
                  {cardDef(card).advancement_cost ? `/${gameState ? advancementRequirement(gameState, card) : cardDef(card).advancement_cost}` : ''})
                </button>
              )}
              {canScore(card) && onScoreCard && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onScoreCard(card.instanceId);
                  }}
                  className={smallButton}
                >
                  <AgendaDiamondIcon className="w-[1.1em] h-[1.1em] text-amber-400" /> Score
                </button>
              )}
              </>}
            />
          </RootCardSlot>
          );
        })
      )}
    </div>
  );

  const iceEl = orderedIce.length > 0 && (
    <div className="flex flex-col gap-1 items-center" title={`${orderedIce.length} ice`}>
      {orderedIce.map((iceCard, i) => {
        const isAtThisIce = runIceId === iceCard.instanceId;
        const hosted = hostedOnIce(iceCard);
        const chosen = chosenForIce(iceCard);
        const iceTag =
          hosted.length > 0 && chosen.length > 0 ? (
            <div className="flex flex-col gap-[0.2em] max-w-full min-w-0">
              <HostedTag ice={iceCard} hosted={hosted} />
              <ChosenTag ice={iceCard} chosen={chosen} />
            </div>
          ) : hosted.length > 0 ? (
            <HostedTag ice={iceCard} hosted={hosted} />
          ) : chosen.length > 0 ? (
            <ChosenTag ice={iceCard} chosen={chosen} />
          ) : undefined;
        return (
          <IceSlot
            key={iceCard.instanceId}
            overlap={i > 0 ? iceOverlap(orderedIce.length) : 0}
            ice={iceCard}
            hosted={hosted}
            chosen={chosen}
            atRunner={isAtThisIce}
          >
            {isAtThisIce && <RunnerTraceIndicator animated={animationsOn} plugging={delayRail} />}
            {/* Ice lies sideways, as on the table; the zoom panel shows it upright */}
            <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rotate-90">
              <CardView
                card={iceCard}
                isFaceDown={!iceCard.isRezzed && !iceCard.faceUp}
                canPeek={canCorpPeek || !!iceCard.runnerKnows}
                seen={!canCorpPeek && !!iceCard.runnerKnows && !iceCard.isRezzed && !iceCard.faceUp}
                size="fit"
                sideways
                // The next ice in the stack lies over this one's bottom edge
                coveredBottom={i + 1 < orderedIce.length ? iceOverlap(orderedIce.length) : 0}
                onInspect={onInspectCard}
                // Unrezzed ice keeps its type secret from the Runner
                typeIcons={iceCard.isRezzed || iceCard.faceUp || canCorpPeek || iceCard.runnerKnows ? iceTypes(iceCard) : []}
                tag={iceTag}
                actions={<>
              {canRez(iceCard) && onRezCard && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onRezCard(iceCard.instanceId);
                  }}
                  className={smallButton}
                  title={`Rez ${cardDef(iceCard).title} for ${gameState ? rezCostOf(gameState, iceCard) : cardDef(iceCard).cost || 0} credits`}
                >
                  <RezIcon className="w-[1.1em] h-[1.1em] text-amber-400" /> Rez ({renderRezCost(iceCard)})
                </button>
              )}
              {canAdvance(iceCard) && onAdvanceCard && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onAdvanceCard(iceCard.instanceId, server.id);
                  }}
                  className={smallButton}
                >
                  <ChevronsUp className="w-[1.1em] h-[1.1em] text-amber-400" /> Adv ({iceCard.advancementCounters})
                </button>
              )}
                </>}
              />
            </div>
          </IceSlot>
        );
      })}
    </div>
  );

  return (
    <div
      onClick={() => {
        if (serverTarget) {
          hoverPromptServer(null);
          serverTarget.onClick();
        } else {
          onSelectServer?.(server.id);
        }
      }}
      data-testid={`server-${server.id}`}
      data-server-id={server.id}
      data-scroll-item-id={server.id}
      data-run-target={isRunTarget || undefined}
      data-marked-server={isMarked ? 'true' : undefined}
      data-server-highlighted={isHighlighted || undefined}
      data-server-target={serverTarget ? 'true' : undefined}
      title={serverTarget?.title}
      style={{ minWidth: server.ice.length > 0 ? 'calc(var(--card-h) + 0.75rem)' : 'calc(var(--card-w) + 0.75rem)' }}
      className={`${mirrored ? 'mt-auto ' : ''}relative shrink-0 flex flex-col items-center gap-1.5 border rounded-[9px] px-2 pt-1.5 pb-2 transition-[background-color,border-color,box-shadow,opacity,transform] duration-200 ${
        isHighlighted
          ? 'prompt-server-target bg-[#070b12]/80'
          : serverTarget
            ? 'prompt-server-eligible cursor-pointer corp-server-card'
            : isRunTarget
              ? 'border-cyber-neonPink ring-2 ring-cyber-neonPink/60 bg-pink-950/30 run-target shadow-lg'
              : showMarkBrackets
                ? 'corp-server-card border-orange-400/75 shadow-[inset_0_0_0_1px_rgba(251,146,60,0.2),0_0_14px_rgba(249,115,22,0.2)]'
                : 'corp-server-card'
      } ${isMarkScanning ? 'fx-mark-roulette' : ''} ${isOpeningRemote ? 'fx-remote-open' : ''}`}
    >
      {/* Flush SVG corner tick (1C) for runs against this server this turn */}
      {runStatus && (
        <div
          data-testid={`server-run-tick-${server.id}`}
          data-server-run-status={runStatus}
          aria-hidden="true"
          className="pointer-events-none absolute top-0 right-0 w-[14px] h-[14px] rounded-tr-[8px] overflow-hidden z-20"
        >
          <svg viewBox="0 0 14 14" className="w-full h-full block">
            {runStatus === 'success' ? (
              <polygon
                points="0,0 14,0 14,14"
                fill={perspective === 'corp' ? '#fb7185' : '#f472b6'}
                fillOpacity="0.92"
              />
            ) : (
              <polygon
                points="1.5,0.8 13.2,0.8 13.2,12.5"
                fill="rgba(148,163,184,0.12)"
                stroke="#94a3b8"
                strokeWidth="1.2"
                strokeLinejoin="miter"
              />
            )}
          </svg>
        </div>
      )}
      {/* Mirror Unfold shell for newly created remote servers — direct inverse of fx-remote-collapse-slot */}
      {isOpeningRemote && (
        <div
          key={`remote-open-${remoteOpenSeq}`}
          data-testid={`remote-open-${server.id}`}
          aria-hidden="true"
          className="fx-remote-open-shell pointer-events-none absolute inset-0 rounded-[9px] border-2 border-dashed border-sky-400/80 bg-sky-500/15 z-20"
        />
      )}
      {/* Amber corner targeting brackets for the Runner's mark (rules 10.11) — zero header crowding & AutoFit-safe */}
      {showMarkBrackets && !isRunTarget && !isHighlighted && (
        <svg
          data-testid="mark-brackets"
          className="fx-mark-brackets pointer-events-none absolute inset-0 w-full h-full z-10"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M 1 11 L 1 1 L 11 1" fill="none" stroke="#fb923c" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
          <path d="M 89 1 L 99 1 L 99 11" fill="none" stroke="#fb923c" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
          <path d="M 1 89 L 1 99 L 11 99" fill="none" stroke="#fb923c" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
          <path d="M 89 99 L 99 99 L 99 89" fill="none" stroke="#fb923c" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      {isMarkClearing && markCleared && !isRunTarget && !isHighlighted && (
        <svg
          key={`mark-clear-${markCleared.id}`}
          data-testid="mark-brackets-out"
          className="fx-mark-brackets-out pointer-events-none absolute inset-0 w-full h-full z-10"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <path d="M 1 11 L 1 1 L 11 1" fill="none" stroke="#fb923c" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
          <path d="M 89 1 L 99 1 L 99 11" fill="none" stroke="#fb923c" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
          <path d="M 1 89 L 1 99 L 11 99" fill="none" stroke="#fb923c" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
          <path d="M 89 99 L 99 99 L 99 89" fill="none" stroke="#fb923c" strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
        </svg>
      )}
      {showMarkLockFx && markLocked && (
        <div
          key={`mark-pulse-${markLocked.id}`}
          data-testid="mark-lock-pulse"
          aria-hidden="true"
          className="fx-mark-pulse pointer-events-none absolute inset-0 rounded-[9px] z-20"
        />
      )}
      {/* Subtle non-overlapping left-edge trace rail during active run */}
      {isRunTarget && (
        <div
          data-testid="runner-trace-rail"
          aria-hidden="true"
          className={`pointer-events-none absolute left-[2px] top-1.5 bottom-1.5 w-[2px] rounded-full bg-pink-500/25 transition-opacity duration-150 ${
            delayRail ? 'opacity-0' : 'opacity-100'
          }`}
        />
      )}
      {/* Jack-out retract or ETR sever fade on the left rail when a run ends */}
      {isRunEndTarget && runEnded && (
        <div
          key={runEnded.id}
          data-testid="runner-trace-end"
          data-run-end-kind={runEnded.kind}
          aria-hidden="true"
          className={`pointer-events-none absolute left-[2px] top-2 bottom-2 w-[3px] rounded-full ${
            runEnded.kind === 'etr' ? 'fx-trace-sever bg-rose-400' : 'fx-trace-retract bg-pink-400'
          }`}
        />
      )}
      {isRedirectTarget && redirect && (
        <div
          key={redirect.id}
          data-testid="redirect-hud-tag"
          className="fx-hud-tag pointer-events-none select-none absolute -top-1.5 left-1/2 -translate-x-1/2 z-40 inline-flex items-center rounded-[2px] bg-[#080d14]/95 border border-slate-700/80 border-l-2 border-l-pink-400 px-1.5 py-[3px] text-[10px] leading-none font-mono font-bold uppercase tracking-wider text-pink-200 whitespace-nowrap shadow-lg"
        >
          Redirected → {redirect.toLabel}
        </div>
      )}
      {showMarkLockFx && markLocked && !isRedirectTarget && (
        <div
          key={`mark-tag-${markLocked.id}`}
          data-testid="mark-hud-tag"
          aria-hidden="true"
          className="fx-hud-tag pointer-events-none select-none absolute -top-1.5 left-1/2 -translate-x-1/2 z-40 inline-flex items-center rounded-[2px] bg-[#140b06]/95 border border-orange-400/85 border-l-2 border-l-orange-400 px-1.5 py-[3px] text-[10px] leading-none font-mono font-bold uppercase tracking-wider text-orange-200 whitespace-nowrap shadow-lg"
        >
          Marked
        </div>
      )}
      {mirrored ? (
        <>
          {iceEl}
          {rootEl}
          {headerEl}
          {runBannerEl}
        </>
      ) : (
        <>
          {runBannerEl}
          {headerEl}
          {rootEl}
          {iceEl}
        </>
      )}
    </div>
  );
};
