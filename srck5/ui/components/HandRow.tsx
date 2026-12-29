import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, MotionConfig, motion, useIsPresent } from 'framer-motion';
import { CardInstance, SideCode } from '../../core/types/card';
import { CardView } from './CardView';
import { Keyword } from './Keyword';
import { animationsEnabled, useAnimationsEnabled } from '../animations';
import { holdHover } from '../hoverHold';
import { StatCalloutTag } from './TableFxOverlay';
import { useHandHit, useIncomingCard, useSideMulliganFx } from '../tableFx';
import { HandLimit } from './DamageHitFx';

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

interface HandCardSlotProps {
  card: CardInstance;
  side: SideCode;
  layoutReady: boolean;
  isMulliganing: boolean;
  exitCustom: ExitCustom;
  liftClass?: string;
  isSelected: boolean;
  glow: string;
  /** Called when this slot is still on screen well after its exit should have ended (see EXIT_STUCK_MS). */
  onExitStuck: () => void;
  children: React.ReactNode;
}

/**
 * Longest hand exit is 0.24 s. A slot still mounted this long after it left the hand is stuck: AnimatePresence
 * never got its exit-complete call, and once one slot is stuck it holds every later exit too, so played cards pile
 * up as invisible slots over the real ones (#95: hover shows the wrong card, some cards can't be clicked).
 */
const EXIT_STUCK_MS = 1500;

const HandCardSlot = React.forwardRef<HTMLDivElement, HandCardSlotProps>(function HandCardSlot(
  { card, side, layoutReady, isMulliganing, exitCustom, liftClass, isSelected, glow, onExitStuck, children },
  ref,
) {
  const isIncoming = useIncomingCard(card.instanceId);
  // A leaving card is no longer in the hand: it takes no pointer (no hover popout, no click) and is not counted
  // as a hand card, so even a slot whose exit never finishes can't cover the real cards
  const isPresent = useIsPresent();
  useEffect(() => {
    if (isPresent) return;
    const timer = window.setTimeout(onExitStuck, EXIT_STUCK_MS);
    return () => window.clearTimeout(timer);
  }, [isPresent, onExitStuck]);
  return (
    <motion.div
      ref={ref}
      layout={layoutReady && !isMulliganing}
      data-hand-card={isPresent ? '' : undefined}
      data-hand-card-id={isPresent ? card.instanceId : undefined}
      data-hand-card-leaving={isPresent ? undefined : card.instanceId}
      custom={exitCustom}
      // isolate: a card's type icons stay in its own layer, under the next card in the fan until hovered
      className={`relative isolate shrink-0 rounded-[2px] ${isPresent ? '' : 'pointer-events-none'} ${
        liftClass ? (isSelected ? 'z-10' : 'hover:z-10') : ''
      }`}
      initial={
        isIncoming
          ? { opacity: 0, scale: isMulliganing ? 1 : 0.96 }
          : { opacity: 0, scale: 0.94, boxShadow: `0 0 0px ${glow}` }
      }
      animate={
        isIncoming
          ? { opacity: 0, scale: isMulliganing ? 1 : 0.96 }
          : isMulliganing
            ? {
                opacity: 1,
                x: 0,
                y: 0,
                scale: 1,
                rotate: 0,
                boxShadow: '0 0 0px rgba(0,0,0,0)',
              }
            : {
                opacity: 1,
                x: 0,
                y: 0,
                scale: 1,
                rotate: 0,
                boxShadow: [`0 0 14px ${glow}`, '0 0 0px rgba(0,0,0,0)'],
              }
      }
      variants={{
        leave: (ctx: ExitCustom) =>
          ctx.mulliganing
            ? // Keep a non-zero 1-frame duration: duration: 0 completes synchronously before AnimatePresence's
              // layout effect registers the exiting key, trapping exiting nodes in renderedChildren forever (#86).
              { opacity: 0, transition: { duration: 0.016 } }
            : ctx.discarded.has(card.instanceId)
              ? { opacity: 0, y: 24, rotate: side === 'corp' ? -6 : 6, scale: 0.88, transition: { duration: 0.24, ease: 'easeIn' } }
              : { opacity: 0, y: -22, scale: 1.03, transition: { duration: 0.22, ease: 'easeOut' } },
      }}
      exit="leave"
      transition={
        isMulliganing
          ? { duration: 0.016 }
          : { duration: 0.18, ease: 'easeOut', layout: { duration: 0.24 }, boxShadow: { duration: 0.55 } }
      }
    >
      {liftClass ? <div className={liftClass}>{children}</div> : children}
    </motion.div>
  );
});

interface HandRowProps {
  cards: CardInstance[];
  side: SideCode;
  /** Can this viewer see the faces? If not, cards come and go face down. */
  canSee: boolean;
  isSelectable: boolean;
  selectedCardId: string | null;
  onSelect: (instanceId: string) => void;
  onInspect?: (card: CardInstance) => void;
  /** Instance ids now in the heap or Archives, so a card that left the hand that way drops instead of lifting. */
  discardedIds: ReadonlySet<string>;
  /** Rendered in a full-width top/bottom hand dock (applies .hand-dock sizing to the spread portal too). */
  docked?: boolean;
  /** Dock edge: top-docked Corp cards nudge downward on hover so they stay clear of the header. */
  position?: 'top' | 'bottom';
  /** Measured horizontal room (px) available inside DockedHandBar; when cards fit, they stay flat with no overlap. */
  availWidth?: number;
}

interface ExitCustom {
  discarded: ReadonlySet<string>;
  mulliganing: boolean;
}

const FLAT_GAP_PX = 4;

/**
 * How much each card overlaps the one before it, as a share of a card's width. Hands start fairly tight and
 * tighten as they grow; the opponent's hand (hidden faces, count shown elsewhere) is always tightest.
 */
export function handOverlap(count: number, hidden: boolean): number {
  if (hidden) return 0.75;
  if (count <= 3) return 0.5;
  return Math.min(0.72, 0.5 + (count - 3) * 0.037);
}

/**
 * Overlap for a full-width docked hand: 0 (flat side-by-side) whenever every card fits inside `avail` pixels,
 * tightening smoothly only once the hand outgrows the available space beside the action bar.
 */
export function dockedHandOverlap(count: number, cardPx: number, avail: number): number {
  if (count <= 1 || cardPx <= 0 || avail <= 0) return 0;
  if (count * cardPx <= avail) return 0;
  const needed = 1 - (avail - cardPx) / ((count - 1) * cardPx);
  return Math.min(0.72, Math.max(0, needed));
}

/** The overlap a spread hand uses: loose, but tightened just enough to fit `avail` pixels. */
export function spreadOverlap(count: number, cardPx: number, avail: number): number {
  if (count <= 1 || cardPx <= 0) return 0;
  const needed = 1 - (avail - cardPx) / ((count - 1) * cardPx);
  return Math.min(0.72, Math.max(0.04, needed));
}

const CLOSE_DELAY_MS = 160;
const SPREAD_SECONDS = 0.2;

/**
 * A hand of cards that sits flat when room allows and fans/overlaps when cramped, animating its changes:
 * drawn cards land directly into their hand slot via tabletop flight crossfade, played/installed cards lift
 * toward the table, discarded cards drop away, and the rest close the gap.
 * Memoized: the table re-renders whenever a card is selected, and a hand only
 * needs to when its own props change.
 */
export const HandRow: React.FC<HandRowProps> = React.memo(({
  cards,
  side,
  canSee,
  isSelectable,
  selectedCardId,
  onSelect,
  onInspect,
  discardedIds,
  docked = false,
  position = 'bottom',
  availWidth,
}) => {
  const glow = side === 'corp' ? 'rgb(var(--corp-400) / 0.55)' : 'rgb(var(--runner-500) / 0.55)';
  const animationsOn = useAnimationsEnabled();

  // Your own hand spreads out while the pointer is over it (or after a tap on touch screens) when cards overlap
  const wrapRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const [spread, setSpread] = useState<{ left: number; top: number; shift: number; overlap: number } | null>(null);
  const [measuredCardPx, setMeasuredCardPx] = useState(0);
  // Bumped to remount the hand's AnimatePresence when a leaving slot is stuck, which drops every stuck slot at once
  const [presenceEpoch, setPresenceEpoch] = useState(0);
  const onExitStuck = useCallback(() => {
    console.warn('HandRow: a card stayed mounted after leaving the hand; remounting the hand (#95)');
    setPresenceEpoch(n => n + 1);
  }, []);

  // Track rendered card width (responds to viewport height & Normal/Large card size toggles) without reading overlap.
  useIsoLayoutEffect(() => {
    if (!docked) return;
    const wrap = wrapRef.current;
    const first = wrap?.querySelector<HTMLElement>('[data-hand-card]');
    if (!first) return;
    const update = () => {
      const w = first.getBoundingClientRect().width;
      if (w > 0) setMeasuredCardPx(prev => (Math.abs(prev - w) > 0.5 ? w : prev));
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(first);
    return () => ro.disconnect();
  }, [docked, cards.length]);

  const overlap =
    docked && canSee
      ? availWidth && measuredCardPx > 0
        ? dockedHandOverlap(cards.length, measuredCardPx, availWidth)
        : 0
      : handOverlap(cards.length, !canSee);
  const flatGap =
    docked &&
    canSee &&
    overlap === 0 &&
    (!availWidth || measuredCardPx === 0 || cards.length <= 1 || cards.length * measuredCardPx + (cards.length - 1) * FLAT_GAP_PX <= availWidth);
  const canSpread = canSee && cards.length > 1 && (!docked || overlap > 0.06);

  const open = useCallback(() => {
    window.clearTimeout(closeTimer.current);
    const wrap = wrapRef.current;
    if (!wrap) return;
    const first = wrap.querySelector<HTMLElement>('[data-hand-card]');
    const cardPx = first ? first.getBoundingClientRect().width : 0;
    const rect = (first?.parentElement ?? wrap).getBoundingClientRect();
    // Stay inside this tabletop column so the spread never covers the sidebar controls or log
    const board = wrap.closest('main, section')?.getBoundingClientRect();
    const minLeft = (board?.left ?? 0) + 6;
    const maxRight = (board?.right ?? window.innerWidth) - 6;
    const o = spreadOverlap(cards.length, cardPx, maxRight - minLeft);
    const width = cardPx + (cards.length - 1) * cardPx * (1 - o);
    const shift = Math.min(0, maxRight - (rect.left + width));
    // Hover previews wait while the cards slide apart
    if (animationsEnabled()) holdHover(SPREAD_SECONDS * 1000 + 60);
    setSpread({ left: rect.left, top: rect.top, shift: Math.max(shift, minLeft - rect.left), overlap: o });
  }, [cards.length]);
  const close = useCallback(() => {
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setSpread(null), CLOSE_DELAY_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);
  // A hand that changes while spread (a card played) or no longer needs spreading closes
  useEffect(() => setSpread(null), [cards.length]);
  useEffect(() => {
    if (!canSpread) setSpread(null);
  }, [canSpread]);
  // The spread also closes on where the pointer is, not only on its own mouseleave: a pointer that leaves within
  // tens of ms of the spread opening gets no mouseout (the node under it is replaced as the cards slide apart)
  const isSpread = spread !== null;
  useEffect(() => {
    if (!isSpread) return;
    let outside = false;
    const move = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !(e.target instanceof Node)) return;
      const over = !!wrapRef.current?.contains(e.target) || !!document.querySelector('[data-hand-spread]')?.contains(e.target);
      if (over) window.clearTimeout(closeTimer.current);
      else if (!outside) close();
      outside = !over;
    };
    document.addEventListener('pointermove', move);
    return () => document.removeEventListener('pointermove', move);
  }, [isSpread, close]);
  useEffect(() => {
    if (!spread) return;
    const away = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      if (!(e.target instanceof Node)) return;
      if (wrapRef.current?.contains(e.target) || document.querySelector('[data-hand-spread]')?.contains(e.target)) return;
      setSpread(null);
    };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [spread]);

  const cardView = (card: CardInstance) => (
    <CardView
      card={card}
      size="fit"
      notInstalled
      handTarget={canSee}
      isFaceDown={!canSee}
      canPeek={canSee}
      isSelectable={isSelectable}
      isSelected={selectedCardId === card.instanceId}
      onClick={() => onSelect(card.instanceId)}
      onInspect={canSee ? onInspect : undefined}
      typeIcons
    />
  );

  const mulliganFx = useSideMulliganFx(side);
  const isMulliganing = Boolean(mulliganFx);
  const exitCustom: ExitCustom = { discarded: discardedIds, mulliganing: isMulliganing };
  const duration = animationsOn ? SPREAD_SECONDS : 0;
  const flatDockCards = docked && canSee && !canSpread;
  // Don't let Framer Motion record a pre-measurement overlap=0 FLIP snapshot on mount.
  const layoutReady = !docked || !canSee || (availWidth !== undefined && measuredCardPx > 0);

  return (
    <MotionConfig reducedMotion={animationsOn ? 'user' : 'always'}>
      <div
        ref={wrapRef}
        data-testid={`hand-${side}`}
        data-spread={spread ? 'open' : undefined}
        className={`hand-fan relative flex min-w-0 px-1 ${docked ? 'py-0.5' : 'pt-2 pb-1'} ${flatGap ? 'gap-1' : ''}`}
        style={{ ['--hand-overlap' as string]: overlap, opacity: spread ? 0 : undefined }}
        onMouseEnter={canSpread ? open : undefined}
        onMouseLeave={canSpread ? close : undefined}
        // On touch screens there is no hover: the first tap spreads the hand instead of picking a card
        onClickCapture={
          canSpread
            ? e => {
                if (!spread && window.matchMedia('(hover: none)').matches) {
                  e.stopPropagation();
                  e.preventDefault();
                  open();
                }
              }
            : undefined
        }
      >
        <AnimatePresence key={presenceEpoch} initial={false} mode="popLayout" custom={exitCustom}>
          {cards.map(card => {
            const isSelected = selectedCardId === card.instanceId;
            const liftClass = flatDockCards
              ? isSelected
                ? `${position === 'top' ? 'translate-y-2' : '-translate-y-2'} transition-transform`
                : `${position === 'top' ? 'hover:translate-y-1.5' : 'hover:-translate-y-1.5'} transition-transform`
              : undefined;
            return (
              <HandCardSlot
                key={card.instanceId}
                card={card}
                side={side}
                layoutReady={layoutReady}
                isMulliganing={isMulliganing}
                exitCustom={exitCustom}
                liftClass={liftClass}
                isSelected={isSelected}
                glow={glow}
                onExitStuck={onExitStuck}
              >
                {cardView(card)}
              </HandCardSlot>
            );
          })}
        </AnimatePresence>
      </div>
      {spread &&
        createPortal(
          <motion.div
            data-hand-spread
            data-testid={`hand-${side}-spread`}
            className={`hand-fan ${docked ? 'hand-dock ' : ''}fixed z-40 flex px-1 ${docked ? 'py-0.5' : 'pt-2 pb-1'}`}
            style={{ left: spread.left, top: spread.top, ['--hand-overlap' as string]: overlap }}
            initial={{ x: 0 }}
            animate={{ x: spread.shift }}
            transition={{ duration }}
            onMouseEnter={() => window.clearTimeout(closeTimer.current)}
            onMouseLeave={close}
          >
            {cards.map(card => {
              const isSelected = selectedCardId === card.instanceId;
              return (
                <motion.div
                  key={card.instanceId}
                  className={`relative isolate shrink-0 rounded-[2px] ${
                    isSelected
                      ? `z-10 ${position === 'top' ? 'translate-y-2' : '-translate-y-2'}`
                      : `hover:z-10 ${position === 'top' ? 'hover:translate-y-1.5' : 'hover:-translate-y-1.5'}`
                  } transition-transform`}
                  initial={{ ['--hand-overlap' as string]: overlap }}
                  animate={{ ['--hand-overlap' as string]: spread.overlap }}
                  transition={{ duration }}
                >
                  {cardView(card)}
                </motion.div>
              );
            })}
          </motion.div>,
          document.body,
        )}
    </MotionConfig>
  );
});

/**
 * Full-width hand dock placed at the bottom of the tabletop for single-seat / hotseat play (and at the top
 * for Corp only in Open Table mode when both hands are visible), with the hand on the left and actions on the right.
 */
export function DockedHandBar({
  side,
  cards,
  handSizeLimit,
  isSelectable,
  selectedCardId,
  onSelect,
  onInspect,
  discardedIds,
  position,
  actions,
  promptHint,
}: {
  side: SideCode;
  cards: CardInstance[];
  handSizeLimit: number;
  isSelectable: boolean;
  selectedCardId: string | null;
  onSelect: (instanceId: string) => void;
  onInspect?: (card: CardInstance) => void;
  discardedIds: ReadonlySet<string>;
  position: 'top' | 'bottom';
  /** Common click actions + Play/Install + End Turn placed on the right side of the dock beside the sidebar. */
  actions?: React.ReactNode;
  /** Optional guidance shown when an active prompt accepts direct clicks on cards in this hand. */
  promptHint?: string;
}) {
  const isCorp = side === 'corp';
  const overLimit = cards.length > handSizeLimit;
  const lowDanger = !isCorp && cards.length <= 1;
  const animationsOn = useAnimationsEnabled();
  const handHit = useHandHit(side);
  const isHandHit = animationsOn && handHit > 0;
  const handSlotRef = useRef<HTMLDivElement>(null);
  const [handAvail, setHandAvail] = useState<number | undefined>(undefined);

  // handSlotRef is `md:flex-1 min-w-0` beside the `shrink-0` action panel, so its clientWidth is always
  // the exact room available for the hand without ever letting a large hand crush the action buttons.
  useIsoLayoutEffect(() => {
    const slot = handSlotRef.current;
    if (!slot) return;
    const measure = () => {
      const next = Math.max(120, Math.floor(slot.clientWidth) - 8); // HandRow px-1 horizontal padding
      setHandAvail(prev => (prev !== undefined && Math.abs(prev - next) <= 2 ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(slot);
    return () => ro.disconnect();
  }, []);

  const handLabel = (
    <div
      data-testid={`hand-label-${side}`}
      className={`h-[20px] flex items-center gap-1.5 text-[12px] leading-none ${
        isCorp
          ? 'font-corp font-semibold tabular-nums text-sky-300'
          : 'font-mono font-bold uppercase tracking-wider text-pink-400'
      }`}
    >
      <span>
        <Keyword id={isCorp ? 'hq' : 'grip'}>{isCorp ? 'HQ' : 'Grip'}</Keyword> Hand
      </span>
      <span
        data-testid={`hand-count-${side}`}
        data-low-danger={lowDanger ? 'true' : undefined}
        title={lowDanger ? 'Low Grip — flatline risk if you take damage' : undefined}
        className={lowDanger ? 'text-red-400 font-extrabold' : overLimit ? 'text-amber-300' : 'opacity-90'}
      >
        (<Keyword id="hand-size">{cards.length} / <HandLimit value={handSizeLimit} runner={!isCorp} /></Keyword>)
      </span>
      {lowDanger && (
        <span className="text-[10px] px-1 py-px rounded-[2px] bg-red-950/90 border border-red-600/80 text-red-300 font-bold tracking-wider">
          FLATLINE RISK
        </span>
      )}
      <StatCalloutTag slot={isCorp ? 'corp-hand' : 'runner-hand'} boardSide={side} position="inline" />
    </div>
  );

  return (
    <div
      data-testid={`hand-dock-${side}`}
      className={`relative hand-dock shrink-0 w-full flex flex-wrap md:flex-nowrap items-center justify-between gap-x-3 gap-y-1.5 px-3 py-1.5 border shadow-lg ${
        lowDanger
          ? 'rounded-[2px] bg-gradient-to-r from-[#220a0f] to-[#0e0508] border-red-700/80'
          : isCorp
            ? 'rounded-[12px] corp-glass-panel font-corp'
            : 'rounded-[2px] bg-gradient-to-r from-[#140a10] to-[#0a0609] border-pink-900/70'
      }`}
    >
      {isHandHit && (
        <div
          key={`hand-hit-${handHit}`}
          data-testid="hand-damage-flash"
          aria-hidden="true"
          className="fx-hand-hit-flash pointer-events-none absolute inset-0 rounded-[inherit] z-20"
        />
      )}
      <div ref={handSlotRef} className={`w-full md:w-auto md:flex-1 min-w-0 flex flex-col items-start gap-0.5 ${isHandHit ? 'fx-hand-recoil' : ''}`}>
        {handLabel}
        <div className="min-w-0 max-w-full min-h-[calc(var(--card-h)+4px)] flex items-center justify-start">
          {cards.length === 0 ? (
            <div className={`text-[11px] text-slate-400 italic px-2 py-1 ${isCorp ? 'font-corp' : 'font-mono'}`} data-testid={`hand-${side}`}>
              No cards in hand
            </div>
          ) : (
            <HandRow
              cards={cards}
              side={side}
              canSee
              isSelectable={isSelectable}
              selectedCardId={selectedCardId}
              onSelect={onSelect}
              onInspect={onInspect}
              discardedIds={discardedIds}
              docked
              position={position}
              availWidth={handAvail}
            />
          )}
        </div>
      </div>
      <div className="shrink-0 max-w-full ml-auto flex justify-end">
        {actions ?? (
          <span className={`hidden sm:inline text-[11px] text-right ${isCorp ? 'font-corp' : 'font-mono'} ${promptHint ? 'text-amber-300 font-semibold' : 'text-slate-400'}`}>
            {promptHint ?? (cards.length === 0 ? 'Hand empty' : isSelectable ? 'Click card to select' : 'Hover card to inspect')}
          </span>
        )}
      </div>
    </div>
  );
}
