import React, { useEffect, useRef, useState } from 'react';
import { CardInstance } from '../../core/types/card';
import { cardDef, FLIP_CARDS, getCardFaceImageUrl, getCardBackUrl, shownCardDef } from '../../data/cards';
import { isHidden } from '../../core/cards';
import { Lock, Eye, ArrowRight } from 'lucide-react';
import { CardPopout } from './CardPopout';
import { motion, useAnimationControls } from 'framer-motion';
import { AdvancementIcon, AgendaIcon, Credits, PowerIcon, VirusIcon } from './CreditIcon';
import { Keyword } from './Keyword';
import { StatTumbler } from './StatTumbler';
import { CardArtImage } from './CardArtImage';
import { useIsTabletop } from '../tabletopHover';
import { hoverHoldRemaining } from '../hoverHold';
import { createPortal } from 'react-dom';
import { useBoardCardTarget, usePromptHighlight } from '../promptHighlight';
import { IceTypeIcons, breakerTypes } from './IceTypeIcons';
import { iceSubtypes } from '../../core/engine/ice';
import type { IceSubtype } from '../../core/scripts/types';
import { shouldReduceMotion } from '../animations';
import { cardConditionNote, cardTurnLimitStatus, liveCardModifiers, TurnLimitStatus, useLiveGameState } from '../liveValues';
import { CardSplitRimTrace } from './SectorRimTrace';
import {
  useBreakerBoosted,
  useCardCharged,
  useCardDerezzed,
  useCardTriggered,
  useCounterDeltas,
  useIceBroken,
  useIncomingCard,
  useLastActed,
} from '../tableFx';

/** Dwell delay before a tabletop card opens its floating hover popout, so passing across a busy board stays calm. */
export const BOARD_HOVER_DWELL_MS = 220;

function isTouchViewport(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: none), (pointer: coarse)').matches
  );
}

interface CardViewProps {
  card: CardInstance;
  isFaceDown?: boolean;
  canPeek?: boolean;
  /** Face down with nothing to explain (an R&D access the Corp can't see): just the card back, no text popout. */
  plainBack?: boolean;
  isSelectable?: boolean;
  isSelected?: boolean;
  onClick?: () => void;
  onInspect?: (card: CardInstance) => void;
  /** fit, fit-sm, and fit-xs follow the window height (--card-w in index.css); the rest are fixed. */
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'fit' | 'fit-sm' | 'fit-xs';
  /** Only installed cards are rezzed or unrezzed; hide the badge for cards in hand or in a pile. */
  notInstalled?: boolean;
  /** A card in hand that an open prompt may register as a click target, although it is not installed. */
  handTarget?: boolean;
  /**
   * Show the ice or icebreaker type icons (never on a hidden card): true reads them from the card,
   * a list gives them (ice with a subtype granted by Chromatophores).
   */
  typeIcons?: boolean | IceSubtype[];
  /** Turned 90 degrees by its parent (ice on the table); the badges are laid out upright all the same. */
  sideways?: boolean;
  /** A tag under the card's status, e.g. the ice a trojan is installed on. */
  tag?: React.ReactNode;
  /** Buttons over the card (Rez, Advance, Score), kept between the top and bottom badges. */
  actions?: React.ReactNode;
  /**
   * A facedown Corp card shown from the Runner's memory: they saw it before (rezzed or accessed) and may
   * remember it (rules 1.12.5, 10.2.2b). Faded and marked Seen so it never passes for a rezzed card.
   */
  seen?: boolean;
  /** Share of the card's width (its short side) that a neighbour lies over at the bottom (overlapped ice): the bottom badges sit above it. */
  coveredBottom?: number;
}

const CardFace: React.FC<
  CardViewProps & { showTooltip: boolean; setShowTooltip: (show: boolean) => void; stopClickPropagation?: boolean; chargeSeq?: number }
> = ({
  card,
  isFaceDown = false,
  canPeek = true,
  isSelectable = false,
  isSelected = false,
  onClick,
  onInspect,
  size = 'md',
  notInstalled = false,
  plainBack = false,
  typeIcons = false,
  sideways = false,
  tag,
  actions,
  seen = false,
  coveredBottom = 0,
  showTooltip,
  setShowTooltip,
  stopClickPropagation = false,
  chargeSeq = 0,
}) => {
  const [imageError, setImageError] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  // When a button over the card was last clicked: a quick second click near it (Advance, then the Score button
  // that takes its place) is a double click, and must not open the inspect view
  const lastButtonClick = useRef(-Infinity);
  const lastTouchTime = useRef(-Infinity);
  // The side that is up (a flipped identity shows its back's title and text)
  const liveState = useLiveGameState();
  const def = shownCardDef(card, liveState);

  // Sizing definitions: Much larger than original 64x96!
  // sm: 112x160 (75% larger than original sm)
  // md: 144x208 (2.25x larger)
  // lg: 176x256 (3x larger)
  // xl: 224x320 (4x larger)
  const sizeClasses = {
    xs: 'w-20 h-28 text-[11px]',
    sm: 'w-28 h-40 text-xs',
    md: 'w-36 h-52 text-xs',
    lg: 'w-44 h-64 text-sm',
    xl: 'w-56 h-80 text-base',
    fit: 'card-fit',
    'fit-sm': 'card-fit-sm',
    'fit-xs': 'card-fit-xs',
  }[size];

  // Hover opens the text popout beside the card on pointer devices; tabletop cards wait a brief dwell
  const onTable = useIsTabletop();
  const handleTouchStart = () => {
    lastTouchTime.current = Date.now();
  };
  const showHover = () => {
    // Suppress sticky hover popouts from synthesized mouseenter events on touch screens
    if (Date.now() - lastTouchTime.current < 1000 || isTouchViewport()) return;
    setShowTooltip(true);
  };
  const holdTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(holdTimer.current), []);
  const handleMouseEnter = () => {
    window.clearTimeout(holdTimer.current);
    // Suppress sticky hover popouts from synthesized mouseenter events on touch screens
    if (Date.now() - lastTouchTime.current < 1000 || isTouchViewport()) return;
    // A spreading hand slides cards under the pointer, and tabletop cards wait a brief dwell
    // so brushing the mouse across a busy board doesn't flash floating popouts.
    const held = hoverHoldRemaining();
    const delay = Math.max(held > 0 ? held + 20 : 0, onTable ? BOARD_HOVER_DWELL_MS : 0);
    if (delay > 0) {
      holdTimer.current = window.setTimeout(() => {
        if (cardRef.current?.matches(':hover')) showHover();
      }, delay);
      return;
    }
    showHover();
  };
  const handleMouseLeave = () => {
    window.clearTimeout(holdTimer.current);
    setShowTooltip(false);
  };

  // When face-down and viewer cannot peek (e.g. Runner looking at Corp ICE/Root)
  if (isFaceDown && !canPeek) {
    return (
      <div
        ref={cardRef}
        onTouchStart={handleTouchStart}
        onClick={isSelectable ? onClick : undefined}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        className={`relative ${sizeClasses} [container-type:inline-size] rounded-[3px] border-2 transition-all duration-200 select-none overflow-hidden flex flex-col items-center justify-center p-2 shadow-lg ${
          isSelected
            ? 'border-cyber-neonCyan ring-2 ring-cyber-neonCyan scale-105'
            : 'border-slate-800 bg-gradient-to-b from-slate-900 to-black hover:border-slate-600'
        } ${isSelectable ? 'cursor-pointer hover:scale-105' : ''}`}
      >
        {!imageError ? (
          <img
            src={getCardBackUrl(def.side_code || 'corp')}
            alt="Card back"
            className="w-full h-full object-cover rounded-[2px] shadow-inner"
            onError={() => setImageError(true)}
          />
        ) : (
          /* Fallback circuit badge only if image failed to load */
          <div className="absolute inset-1.5 rounded-[2px] border border-dashed border-slate-800/80 flex flex-col items-center justify-center opacity-70 pointer-events-none">
            <Lock className="w-6 h-6 text-slate-500 mb-1" />
            <span className="text-[11px] uppercase tracking-widest text-slate-500 font-mono font-bold">
              {def.side_code === 'runner' ? 'RUNNER' : 'CORP'}
            </span>
          </div>
        )}

        <CardOverlays card={card} sideways={sideways} tag={tag} actions={actions} hidden coveredBottom={coveredBottom} />

        {showTooltip && !plainBack && (
          <CardPopout
            card={card}
            targetRect={cardRef.current?.getBoundingClientRect() || null}
            isFaceDown={true}
            canPeek={false}
          />
        )}
      </div>
    );
  }

  // Card is visible (or Corp is peeking at their own unrezzed card!)
  const isCorp = def.side_code === 'corp';
  const isUnrezzed = !notInstalled && (isFaceDown || !card.isRezzed);
  const imageUrl = getCardFaceImageUrl(card, liveState);
  const hasLiveCondition = Boolean(
    liveState && !seen && (!notInstalled || def.type_code === 'identity') && cardConditionNote(liveState, card),
  );

  return (
    <div
      ref={cardRef}
      onTouchStart={handleTouchStart}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('button, [data-kw], [data-tip]')) return;
        if (isSelectable) {
          if (stopClickPropagation) e.stopPropagation();
          onClick?.();
        } else if (onInspect && (Date.now() - lastTouchTime.current < 1000 || isTouchViewport())) {
          onInspect(card);
        }
      }}
      onClickCapture={(e) => {
        if ((e.target as HTMLElement).closest('button')) lastButtonClick.current = e.timeStamp;
      }}
      onDoubleClick={(e) => {
        if ((e.target as HTMLElement).closest('button') || e.timeStamp - lastButtonClick.current < 800) return;
        onInspect?.(card);
      }}
      onContextMenu={(e) => {
        if (!onInspect) return;
        e.preventDefault();
        setShowTooltip(false);
        onInspect(card);
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`relative ${sizeClasses} [container-type:inline-size] rounded-[3px] border-2 transition-all duration-200 select-none overflow-hidden group shadow-md ${
        isSelected
          ? 'border-cyber-neonCyan ring-4 ring-cyber-neonCyan/50 scale-105 z-20 shadow-cyan-500/30'
          : hasLiveCondition
          ? isCorp
            ? 'fx-cond-frame-corp bg-slate-950'
            : 'fx-cond-frame-runner bg-slate-950'
          : isUnrezzed
          ? 'border-cyan-700/80 bg-slate-950 hover:border-cyan-400 hover:shadow-cyan-500/20'
          : isCorp
          ? 'border-cyan-800 hover:border-cyan-400 bg-slate-950 hover:shadow-cyan-500/20'
          : 'border-pink-800 hover:border-pink-400 bg-slate-950 hover:shadow-pink-500/20'
      } ${isSelectable ? 'cursor-pointer hover:scale-105' : ''}`}
    >
      {/* High-Resolution Card Image with calm placeholder and styled fallback */}
      <CardArtImage
        src={imageUrl}
        alt={def.title}
        def={def}
        className={`w-full h-full object-cover object-center rounded-[2px] ${
          seen ? 'opacity-60 grayscale-[50%]' : isUnrezzed ? 'opacity-85 brightness-95' : ''
        }`}
      />

      {/* Remembered, not visible: a card-back tint over the faded art */}
      {seen && <div data-testid="seen-veil" className="seen-veil absolute inset-0 rounded-[2px] pointer-events-none" />}

      <CardOverlays
        card={card}
        sideways={sideways}
        tag={tag}
        actions={actions}
        status={seen ? 'seen' : isUnrezzed ? (card.faceUp ? 'faceup' : 'unrezzed') : undefined}
        types={typeIcons === false ? [] : typeIcons === true ? (def.type_code === 'ice' ? iceSubtypes(card) : breakerTypes(card)) : typeIcons}
        typeSide={def.type_code === 'ice' ? 'ice' : 'breaker'}
        onInspect={onInspect}
        coveredBottom={coveredBottom}
        notInstalled={notInstalled}
        chargeSeq={chargeSeq}
      />

      {/* Hover Card Detail Popout (Rendered via Portal to Document Body) */}
      {showTooltip && (
        <CardPopout
          card={card}
          targetRect={cardRef.current?.getBoundingClientRect() || null}
          isFaceDown={isUnrezzed && !card.faceUp}
          canPeek={canPeek}
          seen={seen}
        />
      )}
    </div>
  );
};

// Overlay sizes are in em, and the layer's font follows the card's width, so the layout keeps its proportions at every card size
const badge = 'pointer-events-auto shrink-0 font-extrabold px-[0.5em] py-[0.1em] rounded-full leading-[1.2em] shadow-lg border';
const tagClass = 'pointer-events-auto max-w-full min-w-0 px-[0.4em] py-[0.1em] rounded text-[0.85em] leading-[1.2em] font-bold tracking-wider uppercase shadow border flex items-center gap-[0.3em]';

/**
 * Every badge and button over a card, laid out in rows and columns so none can cover another at any card size:
 * status and tags top-left, advancement top-right, Rez/Advance/Score buttons in between, type icons and the
 * inspect button bottom-left, hosted counters bottom-right. A sideways card's layer is turned back upright.
 * Its font is 12% of the card's width (capped at 12px), and every size in it is in em.
 */
const CardOverlays: React.FC<{
  card: CardInstance;
  sideways: boolean;
  tag?: React.ReactNode;
  actions?: React.ReactNode;
  status?: 'unrezzed' | 'faceup' | 'seen';
  hidden?: boolean;
  types?: IceSubtype[];
  typeSide?: 'ice' | 'breaker';
  onInspect?: (card: CardInstance) => void;
  coveredBottom?: number;
  notInstalled?: boolean;
  chargeSeq?: number;
}> = ({ card, sideways, tag, actions, status, hidden = false, types = [], typeSide = 'ice', onInspect, coveredBottom = 0, notInstalled = false, chargeSeq = 0 }) => {
  const gameState = useLiveGameState();
  const mods = gameState && !hidden && status !== 'seen' ? liveCardModifiers(gameState, card) : undefined;
  const def = !hidden ? cardDef(card) : null;
  const showBoardCues = Boolean(
    gameState && !hidden && status !== 'seen' && (!notInstalled || def?.type_code === 'identity'),
  );
  const turnLimit = showBoardCues ? cardTurnLimitStatus(gameState!, card) : null;
  const conditionNote = showBoardCues ? cardConditionNote(gameState!, card) : null;
  const prevTurnLimitRef = useRef<TurnLimitStatus | null>(turnLimit);
  const [rearmSeq, setRearmSeq] = useState(0);
  useEffect(() => {
    if (prevTurnLimitRef.current === 'spent' && turnLimit === 'armed' && !shouldReduceMotion()) {
      setRearmSeq(n => n + 1);
    }
    prevTurnLimitRef.current = turnLimit;
  }, [turnLimit]);
  const baseStrength =
    !mods?.strength &&
    !notInstalled &&
    !hidden &&
    status !== 'seen' &&
    def?.strength != null &&
    ((def.type_code === 'ice' && card.isRezzed) || def.type_code === 'program')
      ? def.strength
      : null;
  const t = card.tokens;
  const tokens = (t.credit ?? 0) > 0 || (t.virus ?? 0) > 0 || (t.power ?? 0) > 0 || (t.agenda ?? 0) > 0;
  const top = status || card.flipped || tag || card.advancementCounters > 0 || Boolean(mods?.cost);
  return (
    <div
      data-testid="card-overlays"
      className={`absolute z-20 pointer-events-none flex flex-col gap-[0.2em] p-[0.2em] ${
        sideways ? 'left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-90' : 'inset-0'
      }`}
      // Sideways, the layer is the card's box turned: as wide as the card is tall (140%)
      style={{
        fontSize: 'clamp(9.5px, 12cqw, 12px)',
        ...(sideways ? { width: '140cqw', height: '100cqw' } : {}),
        // A neighbour lies over the card's bottom edge: keep the bottom row (type icons, strength, inspect, counters) clear of it
        ...(coveredBottom > 0 ? { paddingBottom: `calc(${coveredBottom * 100}cqw + 0.2em)` } : {}),
      }}
    >
      {conditionNote && def && (
        <div
          data-testid={`condition-glow-${card.instanceId}`}
          data-condition-live="true"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[3px] overflow-hidden"
        >
          <div
            className={`absolute inset-0 ${
              def.side_code === 'corp' ? 'fx-cond-wash-corp' : 'fx-cond-wash-runner'
            }`}
          />
          <div
            className={`absolute bottom-0 left-[6%] right-[6%] h-[3px] rounded-full ${
              def.side_code === 'corp' ? 'fx-cond-rim-corp' : 'fx-cond-rim-runner'
            }`}
          />
        </div>
      )}
      {turnLimit && def && (
        <div
          data-testid={`turn-rail-${card.instanceId}`}
          data-turn-rail={turnLimit}
          title={
            turnLimit === 'armed'
              ? 'Once-per-turn ability ready'
              : 'Once-per-turn ability used this turn'
          }
          className={`pointer-events-none absolute top-[3px] left-1/2 -translate-x-1/2 z-20 w-[38cqw] min-w-[24px] max-w-[42px] h-[4px] bg-[#050910]/90 border border-slate-400/30 p-[0.5px] overflow-hidden ${
            def.side_code === 'corp' ? 'rounded-full' : 'rounded-[1px]'
          }`}
        >
          <div
            key={rearmSeq > 0 ? `rearm-${rearmSeq}` : 'rail'}
            className={`w-full h-full rounded-[inherit] fx-turn-rail-fill ${
              turnLimit === 'spent'
                ? 'fx-turn-rail-spent'
                : def.side_code === 'corp'
                  ? 'fx-turn-rail-armed-corp'
                  : 'fx-turn-rail-armed-runner'
            } ${rearmSeq > 0 && turnLimit === 'armed' ? 'fx-rail-rearm' : ''}`}
          />
        </div>
      )}
      {top && (
        <div className="flex items-start gap-[0.2em] min-w-0">
          <div className="flex-1 min-w-0 flex flex-col items-start gap-[0.2em]">
            {mods?.cost && (
              <span
                data-testid="live-cost-badge"
                title={`${mods.cost.label}: ${mods.cost.current} credits (printed ${mods.cost.printed})`}
                className={`${badge} inline-flex items-center gap-[0.2em] ${
                  mods.cost.current < mods.cost.printed
                    ? 'bg-emerald-950/95 text-emerald-300 border-emerald-400'
                    : 'bg-amber-950/95 text-amber-300 border-amber-400'
                }`}
              >
                <span>{mods.cost.printed}</span><ArrowRight className="w-[0.75em] h-[0.75em] shrink-0 stroke-[2.75] opacity-80" aria-hidden="true" />
                <Credits amount={<StatTumbler value={mods.cost.current} />} />
              </span>
            )}
            {status === 'faceup' && <div className={`${tagClass} bg-amber-950/90 text-amber-300 border-amber-700/80`}><span className="truncate">Faceup</span></div>}
            {status === 'unrezzed' && (
              <div className={`${tagClass} bg-cyan-950/90 text-cyan-300 border-cyan-700/80`}>
                <Eye className="w-[1em] h-[1em] shrink-0 text-cyan-400" />
                <Keyword id="unrezzed" className="truncate">Unrezzed</Keyword>
              </div>
            )}
            {status === 'seen' && (
              <div data-testid="seen-tag" className={`${tagClass} bg-slate-950/90 text-slate-200 border-slate-500`}>
                <Eye className="w-[1em] h-[1em] shrink-0 text-slate-400" />
                <Keyword id="seen" className="truncate">Seen</Keyword>
              </div>
            )}
            {/* A flipped identity (Nebula Talent Management) */}
            {card.flipped && <div className={`${tagClass} bg-violet-950/90 text-violet-200 border-violet-600`}><span className="truncate">Flipped</span></div>}
            {tag}
          </div>
          {card.advancementCounters > 0 && (() => {
            const info = !hidden ? cardDef(card) : null;
            return (
              <span
                key={`adv-${card.advancementCounters}`}
                data-kw="advance"
                className={`${badge} ${!notInstalled ? 'fx-counter-pop' : ''} bg-amber-400 text-black border-amber-200 inline-flex items-center gap-[0.2em]`}
              >
                <AdvancementIcon className="w-[1.25em] h-[1.25em]" />
                <StatTumbler value={card.advancementCounters} />
                {info?.type_code === 'agenda' && info.advancement_cost ? (
                  <span className="opacity-80">/{info.advancement_cost}</span>
                ) : null}
              </span>
            );
          })()}
        </div>
      )}
      <div className={`flex-1 min-h-0 flex justify-end gap-[0.2em] ${sideways ? 'flex-row items-end' : 'flex-col'}`}>{actions}</div>
      <div className="flex items-end justify-between gap-[0.2em]">
        <div className={`flex gap-[0.2em] ${sideways ? 'flex-row items-end' : 'flex-col items-start'}`}>
          <IceTypeIcons types={types} side={typeSide} row={sideways} />
          {mods?.strength ? (
            <span
              data-testid="live-strength-badge"
              title={`${mods.strength.onceInstalled ? 'Strength once installed' : 'Strength'}: ${mods.strength.current} (printed ${mods.strength.printed})`}
              className={`${badge} inline-flex items-center gap-[0.2em] ${
                mods.strength.current > mods.strength.printed
                  ? 'bg-emerald-950/95 text-emerald-300 border-emerald-400'
                : 'bg-amber-950/95 text-amber-300 border-amber-400'
              }`}
            >
              <span>STR {mods.strength.printed}</span><ArrowRight className="w-[0.75em] h-[0.75em] shrink-0 stroke-[2.75] opacity-80" aria-hidden="true" />
              <StatTumbler value={mods.strength.current} />
            </span>
          ) : baseStrength !== null ? (
            <span
              data-testid="card-strength-badge"
              title={`Strength: ${baseStrength}`}
              className={`${badge} inline-flex items-center bg-slate-950/90 text-slate-200 border-slate-500/80`}
            >
              STR {baseStrength}
            </span>
          ) : null}
          {/* Quick inspect: always visible on touch screens, shown on hover with a mouse (at any window width) */}
          {onInspect && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onInspect(card);
              }}
              aria-label={`Inspect ${cardDef(card).title}`}
              className="pointer-events-auto bg-black/85 hover:bg-slate-800 text-slate-200 hover:text-white p-[0.25em] rounded-md opacity-0 group-hover:opacity-100 [@media(hover:none)]:opacity-95 [@media(pointer:coarse)]:opacity-95 transition-opacity border border-slate-700"
              title="Inspect full card details"
            >
              <Eye className="w-[1.4em] h-[1.4em]" />
            </button>
          )}
        </div>
        {tokens && (
          <div className="flex flex-col items-end gap-[0.2em]">
            {(t.credit ?? 0) > 0 && (
              <span key={`cr-${t.credit}`} className={`${badge} ${!notInstalled ? 'fx-counter-pop' : ''} bg-amber-500 text-black border-amber-200`} data-kw="credit">
                <Credits amount={<StatTumbler value={t.credit!} />} />
              </span>
            )}
            {(t.virus ?? 0) > 0 && (
              <span key={`vr-${t.virus}`} className={`${badge} ${!notInstalled ? 'fx-counter-pop' : ''} bg-lime-500 text-black border-lime-200 inline-flex items-center gap-[0.2em]`} data-kw="virus-counter">
                <VirusIcon className="w-[1.4em] h-[1.4em]" />
                <StatTumbler value={t.virus!} />
              </span>
            )}
            {(t.power ?? 0) > 0 && (
              <span
                key={chargeSeq > 0 ? `pw-${t.power}-c${chargeSeq}` : `pw-${t.power}`}
                className={`${badge} ${!notInstalled ? (chargeSeq > 0 ? 'fx-charge-badge-impact' : 'fx-counter-pop') : ''} bg-violet-500 text-white border-violet-200 inline-flex items-center gap-[0.2em]`}
                title="Power counters"
              >
                <PowerIcon className="w-[1.25em] h-[1.25em]" />
                <StatTumbler value={t.power!} />
              </span>
            )}
            {(t.agenda ?? 0) > 0 && (
              <span key={`ag-${t.agenda}`} className={`${badge} ${!notInstalled ? 'fx-counter-pop' : ''} bg-teal-400 text-black border-teal-100 inline-flex items-center gap-[0.2em]`} title="Agenda counters">
                <AgendaIcon className="w-[1.25em] h-[1.25em]" />
                <StatTumbler value={t.agenda!} />
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * A card that flips when it turns over: dealt face down or face up, rezzed,
 * revealed, or a double-sided identity turning to its other side. The key changes with what the viewer sees, which replays the flip.
 */
export const CardView: React.FC<CardViewProps> = props =>
  // A placeholder (a card this screen may not see, core/view/reconstruct.ts) only ever shows its back
  isHidden(props.card) ? <FlippingCard {...props} isFaceDown canPeek={false} /> : <FlippingCard {...props} />;

const FlippingCard: React.FC<CardViewProps> = props => {
  const showsBack = Boolean(props.isFaceDown) && props.canPeek === false;
  const shown = showsBack ? 'back' : props.card.isRezzed ? 'rezzed' : props.seen ? 'seen' : 'face';
  // A double-sided identity turning over plays the same flip as a rez
  const face = !showsBack && props.card.flipped && FLIP_CARDS[props.card.cardCode] ? `${shown}-flipped` : shown;
  // Only table cards (inside TabletopHoverContext) answer to the prompt's hover/clicks; the prompt's own copies don't
  const onTable = useIsTabletop();
  const mark = usePromptHighlight(props.card.instanceId);
  const registeredTarget = useBoardCardTarget(props.card.instanceId);
  const tableTarget = onTable && (!props.notInstalled || props.handTarget) ? registeredTarget : undefined;
  const ref = useRef<HTMLDivElement>(null);
  const markClass = !onTable
    ? ''
    : mark.hovered
      ? 'prompt-target-hover'
      : mark.selected
        ? 'prompt-target-picked'
        : tableTarget
          ? 'prompt-target-eligible'
          : '';
  const [showTooltip, setShowTooltip] = useState(false);

  const isInstalledOnTable = !props.notInstalled && onTable;
  const lastActed = useLastActed(isInstalledOnTable ? props.card.instanceId : null);
  const boostSeq = useBreakerBoosted(isInstalledOnTable ? props.card.instanceId : null);
  const brokenFx = useIceBroken(isInstalledOnTable ? props.card.instanceId : null);
  const isIncoming = useIncomingCard(isInstalledOnTable ? props.card.instanceId : null);
  const derezSeq = useCardDerezzed(isInstalledOnTable ? props.card.instanceId : null);
  const chargeSeq = useCardCharged(isInstalledOnTable ? props.card.instanceId : null);
  const triggerFx = useCardTriggered(isInstalledOnTable ? props.card.instanceId : null);
  const counterDeltas = useCounterDeltas(onTable ? props.card.instanceId : null);
  const lastActedRing =
    !markClass && lastActed
      ? lastActed.side === 'corp'
        ? 'fx-last-acted-corp'
        : 'fx-last-acted-runner'
      : '';

  const controls = useAnimationControls();
  const prevFace = useRef(face);
  const prevDerezSeq = useRef(derezSeq);
  const prevTriggerSeq = useRef(triggerFx?.seq ?? 0);
  const [rezFlashSeq, setRezFlashSeq] = useState(0);
  const prefersReduced = shouldReduceMotion();

  // Seamless install handoff: while an install flight is mid-air toward this card, stay hidden so the
  // flying card lands directly into this slot, then crossfade cleanly into place.
  useEffect(() => {
    if (prefersReduced || !isInstalledOnTable) return;
    if (isIncoming) {
      controls.set({ opacity: 0, scale: 0.96, y: 0 });
      return;
    }
    void controls.start({
      y: 0,
      scale: 1,
      opacity: 1,
      transition: { duration: 0.18, ease: [0.16, 1, 0.3, 1] },
    });
  }, [isIncoming, isInstalledOnTable, prefersReduced, controls]);

  // Tactile micro-pop accompanying the Split Rim Trace when a passive/triggered ability fires.
  useEffect(() => {
    const seq = triggerFx?.seq ?? 0;
    if (seq === 0 || seq === prevTriggerSeq.current) return;
    prevTriggerSeq.current = seq;
    if (prefersReduced || isIncoming) return;
    void controls.start({
      scale: [1, 1.035, 1],
      transition: { duration: 0.4, ease: [0.16, 1, 0.3, 1] },
    });
  }, [triggerFx?.seq, prefersReduced, isIncoming, controls]);

  // Face flip (rez / derez / reveal / double-sided identity): 2D horizontal snap without remounting CardFace / <img>.
  // Uses scaleX instead of 3D perspective rotateY so the near edge never projects outside the card's height
  // and expands scrollHeight inside overflow-auto AutoFit areas (issue #88).
  useEffect(() => {
    const faceChanged = prevFace.current !== face;
    const derezFired = derezSeq > 0 && prevDerezSeq.current !== derezSeq;
    prevFace.current = face;
    prevDerezSeq.current = derezSeq;
    if (!faceChanged && !derezFired) return;
    if (faceChanged && props.card.isRezzed && face === 'rezzed') {
      setRezFlashSeq(n => n + 1);
    }
    if (shouldReduceMotion()) return;
    controls.set({ scaleX: 0.04, opacity: 0.85 });
    void controls.start({
      scaleX: 1,
      opacity: 1,
      transition: { duration: 0.16, ease: [0.16, 1, 0.3, 1] },
    });
  }, [face, derezSeq, props.card.isRezzed, controls]);

  const lastActedText = lastActed ? (lastActed.count > 1 ? `${lastActed.label} ×${lastActed.count}` : lastActed.label) : null;

  return (
    <motion.div
      ref={ref}
      data-card-id={isInstalledOnTable ? props.card.instanceId : undefined}
      data-board-target={tableTarget ? 'true' : undefined}
      data-last-acted={lastActed ? lastActed.label : undefined}
      data-derezzed={derezSeq > 0 ? 'true' : undefined}
      className={`relative shrink-0 rounded-[3px] ${markClass || lastActedRing}`}
      initial={
        prefersReduced || !isInstalledOnTable
          ? false
          : isIncoming
            ? { opacity: 0, scale: 0.96, y: 0 }
            : { y: -6, opacity: 0.82 }
      }
      animate={controls}
    >
      <CardFace
        {...props}
        isSelectable={props.isSelectable || Boolean(tableTarget)}
        onClick={tableTarget ? tableTarget.onClick : props.onClick}
        stopClickPropagation={Boolean(tableTarget)}
        showTooltip={showTooltip}
        setShowTooltip={setShowTooltip}
        chargeSeq={prefersReduced ? 0 : chargeSeq}
      />
      {triggerFx && !prefersReduced && (
        <CardSplitRimTrace key={`trig-${triggerFx.seq}`} side={triggerFx.side} cardId={props.card.instanceId} />
      )}
      {chargeSeq > 0 && !prefersReduced && (
        <div
          key={`charge-${chargeSeq}`}
          data-testid={`charge-fx-${props.card.instanceId}`}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-[3px] z-20"
        >
          <div className="fx-charge-glow" />
          <div className={`fx-charge-ring ${props.sideways ? 'fx-charge-ring-sideways' : ''}`} />
          <div className={`fx-charge-ring fx-charge-ring-2 ${props.sideways ? 'fx-charge-ring-sideways' : ''}`} />
        </div>
      )}
      {boostSeq > 0 && !prefersReduced && (
        <div
          key={`boost-${boostSeq}`}
          data-testid={`breaker-boost-fx-${props.card.instanceId}`}
          aria-hidden="true"
          className="fx-boost-pulse pointer-events-none absolute inset-0 rounded-[3px] z-20"
        />
      )}
      {brokenFx && !prefersReduced && (
        <div
          key={`crack-${brokenFx.seq}`}
          data-testid={`ice-break-fx-${props.card.instanceId}`}
          aria-hidden="true"
          className="fx-ice-crack pointer-events-none absolute inset-0 rounded-[3px] z-20"
        />
      )}
      {rezFlashSeq > 0 && !prefersReduced && (
        <motion.div
          key={rezFlashSeq}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[3px] shadow-[0_0_18px_4px_rgba(34,211,238,0.55)]"
          initial={{ opacity: 0 }}
          animate={{ opacity: [0, 1, 0] }}
          transition={{ duration: 0.5, times: [0, 0.2, 1], ease: 'easeOut' }}
        />
      )}
      {counterDeltas && counterDeltas.length > 0 && !prefersReduced && (
        <div
          data-testid={`counter-delta-${props.card.instanceId}`}
          aria-hidden="true"
          className={`pointer-events-none select-none absolute z-30 flex flex-col items-end gap-0.5 ${
            props.sideways
              ? 'right-1 top-1/2 -translate-y-1/2 -rotate-90'
              : 'bottom-1 right-1'
          }`}
        >
          {counterDeltas.slice(0, 2).map(c => {
            const sign = c.delta > 0 ? '+' : '−';
            const abs = Math.abs(c.delta);
            const tone =
              c.counter === 'credit'
                ? 'bg-amber-950/95 border-amber-400 text-amber-200'
                : c.counter === 'virus'
                  ? 'bg-lime-950/95 border-lime-400 text-lime-200'
                  : c.counter === 'power'
                    ? 'bg-violet-950/95 border-violet-400 text-violet-200'
                    : c.counter === 'agenda'
                      ? 'bg-teal-950/95 border-teal-400 text-teal-200'
                      : 'bg-cyan-950/95 border-cyan-400 text-cyan-200';
            return (
              <span
                key={c.id}
                data-counter-kind={c.counter}
                className={`fx-counter-delta inline-flex items-center gap-0.5 rounded-full border px-1.5 py-[2px] text-[10px] leading-none font-mono font-extrabold whitespace-nowrap shadow-lg ${tone}`}
              >
                {c.counter === 'credit' ? (
                  <Credits amount={`${sign}${abs}`} />
                ) : (
                  <>
                    <span>{sign}{abs}</span>
                    {c.counter === 'virus' && <VirusIcon className="w-[1.15em] h-[1.15em]" />}
                    {c.counter === 'power' && <PowerIcon className="w-[1.05em] h-[1.05em]" />}
                    {c.counter === 'agenda' && <AgendaIcon className="w-[1.05em] h-[1.05em]" />}
                  </>
                )}
              </span>
            );
          })}
        </div>
      )}
      {lastActed && lastActedText && lastActed.label !== 'Advanced' && (
        <div
          key={lastActed.seq}
          data-testid={`last-acted-${props.card.instanceId}`}
          aria-hidden="true"
          className={`fx-last-acted-badge pointer-events-none select-none absolute z-30 whitespace-nowrap shadow-lg ${
            props.sideways
              ? 'left-[12px] top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-90'
              : 'top-1 left-1/2 -translate-x-1/2'
          } ${
            lastActed.side === 'corp'
              ? 'inline-flex items-center gap-1 rounded-full bg-[#0d1829]/95 border border-sky-400/55 px-2 py-[2px] text-[9.5px] leading-none font-corp font-semibold text-sky-200'
              : 'inline-flex items-center rounded-[2px] bg-[#080d14]/95 border border-slate-700/80 border-l-2 border-l-pink-400 px-1.5 py-[2px] text-[9px] leading-none font-mono font-bold uppercase tracking-wider text-pink-200'
          }`}
        >
          {lastActed.side === 'corp' && (
            <span className="w-1.5 h-1.5 rounded-full bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.85)] shrink-0" />
          )}
          <span>{lastActedText}</span>
        </div>
      )}
      {onTable && mark.hovered && <PromptTargetLabel anchor={ref.current} label={mark.label} />}
    </motion.div>
  );
};

/** The hovered option's position, floated above its board card and over the prompt panel. */
const PromptTargetLabel: React.FC<{ anchor: HTMLElement | null; label: string | null }> = ({ anchor, label }) => {
  if (!anchor || !label) return null;
  const rect = anchor.getBoundingClientRect();
  const above = rect.top > 40;
  return createPortal(
    <div
      data-testid="prompt-target-label"
      className="fixed z-[60] -translate-x-1/2 pointer-events-none whitespace-nowrap px-2 py-1 text-[12px] font-mono font-bold bg-black/90 border border-amber-300 text-amber-200 shadow-lg"
      // Kept clear of the window's edges: board columns at the far left would cut it off
      style={{ left: Math.min(Math.max(rect.left + rect.width / 2, 130), window.innerWidth - 130), top: above ? rect.top - 30 : rect.bottom + 6 }}
    >
      {label}
    </div>,
    document.body,
  );
};
