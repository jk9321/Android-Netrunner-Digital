import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Crosshair, Link2, Lock } from 'lucide-react';
import { type CardInstance, type RunState, type SideCode, getCardDefinition } from '../../core';
import { getCardBackUrl, getCardImageUrl } from '../../data/cards';
import { shouldReduceMotion } from '../animations';
import { CardArtImage } from './CardArtImage';
import { DamageHitLayer, type MeasuredDamageHit, measureLostCards } from './DamageHitFx';
import { SabotageLayer, type MeasuredSabotage } from './SabotageFx';
import {
  AgendaDiamondIcon,
  BadPublicityIcon,
  ClickIcon,
  CreditIcon,
  Credits,
  FiveCreditsIcon,
  SubroutineIcon,
  renderSymbols,
} from './CreditIcon';
import {
  type CardFlightAnchor,
  type CardFlightEvent,
  type CardMoveEvent,
  type HostTetherEvent,
  MULLIGAN_DEAL_MEASURE_MS,
  MULLIGAN_DEAL_STAGGER_MS,
  MULLIGAN_DEAL_START_MS,
  type MulliganFxEvent,
  type RevealFxEvent,
  type StatCalloutSlot,
  type StatCalloutTone,
  type TagBeamEvent,
  type TokenHopEvent,
  BADPUB_FUSE_MS,
  BADPUB_MAX_TOKENS,
  BADPUB_STAGGER_MS,
  TAG_LOCK_STAGGER_MS,
  TAG_MAX_LOCKS,
  useCardFlights,
  useCardMoves,
  useCardReveals,
  useCreditStreams,
  useDamageHits,
  useHostTethers,
  useIdentityFlip,
  useIdentityPulse,
  type IdentityFlipEvent,
  useRunConduitState,
  useSideMulliganFx,
  useStatCallout,
  useSubroutineToasts,
  useTagBeams,
  useTokenHops,
  useSabotageFx,
} from '../tableFx';

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;
/** Tag lock-on: the four bracket corners (x side, y side, rotation) and when they reach the tag counter. */
const TAG_CORNERS = [[0, 0, 0], [1, 0, 90], [1, 1, 180], [0, 1, 270]] as const;
const TAG_BRACKETS_ARRIVE_MS = 480;
// One shared empty list, so clearing an already empty effect list does not re-render the stage
const EMPTY: never[] = [];

const RUNNER_TONE: Record<StatCalloutTone, string> = {
  damage: 'border-l-rose-400 text-rose-200',
  core: 'border-l-violet-400 text-violet-200',
  tag: 'border-l-amber-400 text-amber-200',
  badpub: 'border-l-amber-400 text-amber-200',
  'credit-up': 'border-l-emerald-400 text-emerald-200',
  'credit-down': 'border-l-amber-300/80 text-amber-200/90',
  click: 'border-l-cyan-400 text-cyan-200',
  draw: 'border-l-cyan-400 text-cyan-200',
  mu: 'border-l-cyan-400 text-cyan-200',
  score: 'border-l-amber-400 text-amber-200',
};

const CORP_TONE: Record<StatCalloutTone, { frame: string; dot: string }> = {
  damage: { frame: 'border-rose-400/50 text-rose-200', dot: 'bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.8)]' },
  core: { frame: 'border-violet-400/50 text-violet-200', dot: 'bg-violet-400 shadow-[0_0_6px_rgba(167,139,250,0.8)]' },
  tag: { frame: 'border-amber-400/50 text-amber-200', dot: 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)]' },
  badpub: { frame: 'border-amber-400/55 text-amber-200', dot: 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)]' },
  'credit-up': { frame: 'border-emerald-400/45 text-emerald-200', dot: 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]' },
  'credit-down': { frame: 'border-sky-300/35 text-slate-200', dot: 'bg-amber-300 shadow-[0_0_5px_rgba(252,211,77,0.7)]' },
  click: { frame: 'border-cyan-400/55 text-cyan-200', dot: 'bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.85)]' },
  draw: { frame: 'border-sky-400/50 text-sky-200', dot: 'bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.8)]' },
  mu: { frame: 'border-cyan-400/55 text-cyan-200', dot: 'bg-cyan-400 shadow-[0_0_6px_rgba(34,211,238,0.85)]' },
  score: { frame: 'border-amber-400/60 text-amber-200', dot: 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.85)]' },
};

/** Brief perimeter ring on an identity card when its ability triggers or when a double-faced ID flips. */
export const IdentityPulseRing: React.FC<{ side: SideCode }> = ({ side }) => {
  const seq = useIdentityPulse(side);
  const flip = useIdentityFlip(side);
  if (shouldReduceMotion() || (seq <= 0 && !flip)) return null;
  const flipTone = flip?.flipped
    ? 'fx-id-flip-inboard-violet'
    : side === 'corp'
      ? 'fx-id-flip-inboard-corp'
      : 'fx-id-flip-inboard-runner';
  return (
    <>
      {seq > 0 && (
        <div
          key={`id-pulse-${side}-${seq}`}
          data-testid={`identity-pulse-${side}`}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-[3px] z-20 ${
            side === 'corp' ? 'fx-id-pulse-corp' : 'fx-id-pulse-runner'
          }`}
        />
      )}
      {flip && (
        <div
          key={`id-flip-inboard-${side}-${flip.id}`}
          data-testid={`identity-flip-inboard-${side}`}
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 rounded-[3px] z-20 ${flipTone}`}
        />
      )}
    </>
  );
};

/** Breaks a credit gain into physical-tabletop denominations (official 5-credit clusters + 1-credit coins, capped cleanly). */
export function decomposeCreditTokens(amount: number): { value: number; five: boolean }[] {
  const safe = Math.max(1, Math.round(amount));
  const fives = Math.min(3, Math.floor(safe / 5));
  const rem = safe - fives * 5;
  const ones = Math.min(4, rem);
  const out: { value: number; five: boolean }[] = [];
  for (let i = 0; i < fives; i++) out.push({ value: 5, five: true });
  let left = rem;
  for (let i = 0; i < ones; i++) {
    const v = i === ones - 1 ? left : Math.max(1, Math.floor(left / (ones - i)));
    left -= v;
    out.push({ value: v, five: false });
  }
  if (out.length === 0) out.push({ value: safe, five: false });
  return out;
}

/**
 * Board-matched Slim HUD Tag anchored to a stat pill, hand badge, or scoreboard slot.
 * Corp slots render as Obsidian Glass pill + glowing dot; Runner slots render as sharp
 * 2px left-accented monospace tags. Rapid consecutive changes replace cleanly in place.
 */
export const StatCalloutTag: React.FC<{
  slot: StatCalloutSlot;
  boardSide: SideCode;
  position?: 'above' | 'below' | 'inline';
  className?: string;
}> = ({ slot, boardSide, position = 'above', className = '' }) => {
  const callout = useStatCallout(slot);
  if (!callout) return null;

  const isCorp = boardSide === 'corp';
  const isCredit = callout.tone === 'credit-up' || callout.tone === 'credit-down';
  const isClick = callout.tone === 'click';
  const content = isCredit ? (
    <Credits amount={callout.label} />
  ) : isClick ? (
    <span className="inline-flex items-center gap-0.5">
      <span>{callout.label}</span>
      <ClickIcon className="inline-block w-[1.05em] h-[1.05em]" />
    </span>
  ) : (
    <span>{callout.label}</span>
  );
  const posClass =
    position === 'inline'
      ? 'inline-callout inline-flex items-center'
      : position === 'below'
        ? 'absolute top-full left-1/2 -translate-x-1/2 mt-1 z-40'
        : 'absolute bottom-full left-1/2 -translate-x-1/2 mb-1 z-40';

  if (isCorp) {
    const tone = CORP_TONE[callout.tone];
    return (
      <span
        key={callout.id}
        data-testid={`stat-callout-${slot}`}
        data-callout-tone={callout.tone}
        data-callout-style="corp"
        aria-live="polite"
        className={`fx-hud-tag pointer-events-none select-none ${posClass} inline-flex items-center gap-1 rounded-full bg-[#0d1829]/95 border px-2 py-[3px] text-[10.5px] leading-none font-corp font-semibold whitespace-nowrap shadow-lg ${tone.frame} ${className}`}
      >
        {callout.tone !== 'score' && (
          <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tone.dot}`} aria-hidden="true" />
        )}
        {content}
      </span>
    );
  }

  return (
    <span
      key={callout.id}
      data-testid={`stat-callout-${slot}`}
      data-callout-tone={callout.tone}
      data-callout-style="runner"
      aria-live="polite"
      className={`fx-hud-tag pointer-events-none select-none ${posClass} inline-flex items-center rounded-[2px] bg-[#080d14]/95 border border-slate-700/80 border-l-2 px-1.5 py-[3px] text-[10px] leading-none font-mono font-bold uppercase tracking-wider whitespace-nowrap shadow-lg ${RUNNER_TONE[callout.tone]} ${className}`}
    >
      {content}
    </span>
  );
};

/**
 * Non-blocking stack announcing unbroken subroutines that fired during an encounter.
 * On desktop (`positioned="tabletop"`), mounts inside `<main>` top-right so it sits over the board
 * and never covers the right-hand Activity Log sidebar.
 */
export const SubroutineToastStack: React.FC<{ positioned?: 'viewport' | 'tabletop' }> = ({
  positioned = 'viewport',
}) => {
  const toasts = useSubroutineToasts();
  if (toasts.length === 0) return null;

  const posClass =
    positioned === 'tabletop'
      ? 'absolute top-2 right-2 z-[55]'
      : 'fixed top-[calc(env(safe-area-inset-top)+3.25rem)] right-3 z-[64]';

  return (
    <div
      data-testid="subroutine-toast-stack"
      data-positioned={positioned}
      className={`${posClass} pointer-events-none flex flex-col gap-1.5 max-w-[18.5rem]`}
      aria-live="polite"
    >
      {toasts.map(toast => (
        <div
          key={toast.id}
          data-testid="subroutine-toast"
          role="status"
          className="fx-sub-toast rounded-[3px] bg-[#0a0f18]/95 border border-rose-500/45 border-l-2 border-l-rose-400 px-2.5 py-1.5 shadow-xl"
        >
          <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-rose-300">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-400 shrink-0" aria-hidden="true" />
            <span className="truncate">Subroutine Fired · {toast.iceTitle}</span>
          </div>
          <ul className="mt-1 space-y-0.5 text-[11px] font-mono text-slate-200">
            {toast.subs.slice(0, 4).map((sub, i) => (
              <li key={i} className="truncate">
                <SubroutineIcon className="inline-block w-[0.95em] h-[0.95em] align-[-0.1em] text-rose-400/90 mr-1 shrink-0" />
                {renderSymbols(sub)}
              </li>
            ))}
            {toast.subs.length > 4 && (
              <li className="text-[10px] text-slate-400">+{toast.subs.length - 4} more</li>
            )}
          </ul>
        </div>
      ))}
    </div>
  );
};

interface RelativeRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface PersistentConduitGeometry {
  initSeq: number;
  redirectSeq: number;
  entryPath: string;
  reverseEntryPath: string;
  entryX2: number;
  entryY2: number;
  backdoorPath: string | null;
  reverseBackdoorPath: string | null;
  backdoorX2: number;
  backdoorY2: number;
  endingKind: 'jack_out' | 'etr' | null;
  hudCutouts: RelativeRect[];
}

interface MeasuredTagBeam {
  beam: TagBeamEvent;
  from: RelativeRect;
  x2: number;
  y2: number;
}

interface MeasuredCreditCoin {
  key: string;
  five: boolean;
  size: number;
  fx: number;
  fy: number;
  mx: number;
  my: number;
  tx: number;
  ty: number;
  delayMs: number;
}

interface MeasuredTokenHop {
  hop: TokenHopEvent;
  /** The source's width (bad publicity minis rise across it). */
  fw: number;
  fx: number;
  fy: number;
  mx: number;
  my: number;
  tx: number;
  ty: number;
}

interface MeasuredMulliganCard {
  key: string;
  side: SideCode;
  phase: 'out' | 'in';
  cardCode: string | null;
  w: number;
  h: number;
  fx: number;
  fy: number;
  tx: number;
  ty: number;
  rot: number;
  delayMs: number;
}

/** Builds a crisp 90-degree orthogonal PCB conduit path routing through the centerline channel between boards. */
export function buildCircuitConduitPath(x1: number, y1: number, x2: number, y2: number, cyMid: number): string {
  const dx = x2 - x1;
  const goingUp = y2 < y1;
  const vDir = goingUp ? -1 : 1;
  if (Math.abs(dx) < 20) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const hDir = dx >= 0 ? 1 : -1;
  const r = Math.min(10, Math.abs(dx) * 0.4, Math.abs(cyMid - y1) * 0.45, Math.abs(y2 - cyMid) * 0.45);
  if (r < 2) {
    return `M ${x1} ${y1} L ${x1} ${cyMid} L ${x2} ${cyMid} L ${x2} ${y2}`;
  }
  return [
    `M ${x1} ${y1}`,
    `L ${x1} ${cyMid - vDir * r}`,
    `Q ${x1} ${cyMid} ${x1 + hDir * r} ${cyMid}`,
    `L ${x2 - hDir * r} ${cyMid}`,
    `Q ${x2} ${cyMid} ${x2} ${cyMid + vDir * r}`,
    `L ${x2} ${y2}`,
  ].join(' ');
}

/**
 * Computes the conduit plug point attached to the bottom edge (or top edge when mirrored) of the active
 * `RunnerTraceIndicator` sidebar bar on a server column. Reads the indicator's parent slot rect so the
 * destination stays exact even while framer-motion's layoutId spring is mid-glide.
 */
export function resolveTracePlugPoint(
  serverRect: { left: number; right: number; top: number; bottom: number; width: number },
  slotRect: { left: number; top: number; bottom: number; width: number; height: number } | null,
  box: { left: number; top: number },
  runnerOnBottom: boolean,
): { x: number; y: number } {
  if (slotRect && slotRect.width > 0 && slotRect.height > 0) {
    // RunnerTraceIndicator sits at `-left-[7px] top-1.5 bottom-1.5` with a 3px bar (center at -5.5px, ends inset 6px)
    const minX = serverRect.left - box.left + 2;
    const maxX = serverRect.right - box.left - 2;
    const x = Math.max(minX, Math.min(maxX, slotRect.left - box.left - 5.5));
    const y = runnerOnBottom ? slotRect.bottom - box.top - 6 : slotRect.top - box.top + 6;
    return { x, y };
  }
  return {
    x: serverRect.left - box.left + 4,
    y: runnerOnBottom ? serverRect.bottom - box.top - 22 : serverRect.top - box.top + 22,
  };
}

/**
 * Computes the horizontal bus Y coordinate in the clean dark seam right below the top board's bottom
 * border (above ScoreBoard, PhaseTracker, and the bottom board's header tab) so the horizontal wire
 * never slices across centerline HUD text.
 */
function computeConduitSeamY(
  container: HTMLElement,
  box: DOMRect,
  runnerOnBottom: boolean,
  y1: number,
  y2: number,
): number {
  const topBoardEl = container.querySelector<HTMLElement>(runnerOnBottom ? '#corp-board' : '#runner-board');
  const hudEls = container.querySelectorAll<HTMLElement>(
    `[data-testid="scoreboard"], [data-testid="phase-tracker"], [data-board-tab="${runnerOnBottom ? 'runner' : 'corp'}"]`,
  );
  let minHudTop: number | null = null;
  hudEls.forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      const top = r.top - box.top;
      if (minHudTop === null || top < minHudTop) minHudTop = top;
    }
  });
  const centerEl = container.querySelector<HTMLElement>('[data-testid="centerline-hud"]');
  if (minHudTop === null && centerEl) {
    const cr = centerEl.getBoundingClientRect();
    if (cr.width > 0 && cr.height > 0) minHudTop = cr.top - box.top;
  }

  if (topBoardEl) {
    const tb = topBoardEl.getBoundingClientRect();
    if (tb.width > 0 && tb.height > 0) {
      const topBottom = tb.bottom - box.top;
      if (minHudTop !== null && minHudTop > topBottom) {
        return topBottom + Math.max(1.5, Math.min(5, (minHudTop - topBottom) * 0.5));
      }
      return topBottom + 2.5;
    }
  }
  if (minHudTop !== null) {
    return Math.max(4, minHudTop - 3);
  }
  return (y1 + y2) * 0.5;
}

/** Measures opaque board header tabs and centerline HUD plates so vertical conduit stems tuck cleanly behind text. */
function measureConduitHudCutouts(container: HTMLElement, box: DOMRect): RelativeRect[] {
  const cutouts: RelativeRect[] = [];
  const els = container.querySelectorAll<HTMLElement>(
    '[data-board-tab], [data-testid="scoreboard"], [data-testid="phase-tracker"]',
  );
  els.forEach(el => {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      cutouts.push({
        left: r.left - box.left - 2,
        top: r.top - box.top - 1,
        width: r.width + 4,
        height: r.height + 2,
      });
    }
  });
  return cutouts;
}

function escapeAttr(val: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(val) : val;
}

function measureAnchorRect(
  container: HTMLElement,
  box: DOMRect,
  anchor: CardFlightAnchor,
  cachedServers: Map<string, RelativeRect>,
): RelativeRect | null {
  if (anchor === 'centerline') {
    const centerEl = container.querySelector<HTMLElement>('[data-testid="centerline-hud"]');
    const cy = centerEl
      ? centerEl.getBoundingClientRect().top - box.top + centerEl.getBoundingClientRect().height * 0.5
      : box.height * 0.5;
    return { left: box.width * 0.5 - 24, top: cy - 24, width: 48, height: 48 };
  }
  if (anchor === 'score-corp') {
    const el = container.querySelector<HTMLElement>('[data-testid="header-corp-score"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 ? { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height } : null;
  }
  if (anchor === 'score-runner') {
    const el = container.querySelector<HTMLElement>('[data-testid="header-runner-score"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 ? { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height } : null;
  }
  if (anchor.startsWith('hand-card:')) {
    const id = anchor.slice('hand-card:'.length);
    const el = container.querySelector<HTMLElement>(`[data-hand-card-id="${escapeAttr(id)}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 ? { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height } : null;
  }
  if (anchor.startsWith('card:')) {
    const id = anchor.slice('card:'.length);
    const el = container.querySelector<HTMLElement>(`[data-card-id="${escapeAttr(id)}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 ? { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height } : null;
  }
  if (anchor.startsWith('server:')) {
    const id = anchor.slice('server:'.length);
    const el = container.querySelector<HTMLElement>(`[data-server-id="${escapeAttr(id)}"]`);
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 0) return { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height };
    }
    return cachedServers.get(id) ?? null;
  }
  if (anchor.startsWith('rig-')) {
    const bucket = anchor.slice('rig-'.length);
    const el =
      container.querySelector<HTMLElement>(`[data-rig-bucket="${escapeAttr(bucket)}"]`) ??
      container.querySelector<HTMLElement>('#runner-board');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 0 ? { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height } : null;
  }
  if (anchor === 'corp-lockdown') {
    const el = container.querySelector<HTMLElement>('[data-testid="corp-lockdown"]');
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.width > 0) return { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height };
    }
    return cachedServers.get('__corp-lockdown__') ?? null;
  }
  const el = container.querySelector<HTMLElement>(`[data-testid="${escapeAttr(anchor)}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return r.width > 0 ? { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height } : null;
}

interface MeasuredFlight {
  flight: CardFlightEvent;
  w: number;
  h: number;
  fx: number;
  fy: number;
  mx: number;
  my: number;
  tx: number;
  ty: number;
  rot: number;
}

interface MeasuredReveal {
  reveal: RevealFxEvent;
  x: number;
  y: number;
  cardW: number;
  cardH: number;
}

interface MeasuredMove {
  move: CardMoveEvent;
  w: number;
  h: number;
  fx: number;
  fy: number;
  mx: number;
  my: number;
  tx: number;
  ty: number;
}

interface MeasuredHostTether {
  tether: HostTetherEvent;
  d: string;
  mx: number;
  my: number;
  r1: RelativeRect;
  r2: RelativeRect;
}

function measureMulliganSlots(
  container: HTMLElement,
  box: DOMRect,
  side: SideCode,
  cardIds: readonly string[],
  handRect: RelativeRect,
  cachedServers: Map<string, RelativeRect>,
  cachedHandSlots: Map<SideCode, RelativeRect[]>,
  preferCache: boolean,
): RelativeRect[] {
  const w = 52;
  const h = 72;
  const fallbackSlots = (count: number): RelativeRect[] =>
    Array.from({ length: count }, (_, i) => ({
      left: handRect.left + (handRect.width * (i + 0.5)) / count - w * 0.5,
      top: handRect.top + handRect.height * 0.5 - h * 0.5,
      width: w,
      height: h,
    }));

  if (preferCache) {
    const cached = cachedHandSlots.get(side);
    if (cached && cached.length > 0) return cached.slice(0, 5);
  }

  if (cardIds.length > 0) {
    const ids = cardIds.slice(0, 5);
    const measured = ids.map((cardId, i) => {
      const rect = measureAnchorRect(container, box, `hand-card:${cardId}`, cachedServers);
      if (rect) return rect;
      return {
        left: handRect.left + (handRect.width * (i + 0.5)) / ids.length - w * 0.5,
        top: handRect.top + handRect.height * 0.5 - h * 0.5,
        width: w,
        height: h,
      };
    });
    return measured;
  }

  const liveEls = Array.from(container.querySelectorAll<HTMLElement>(`[data-testid="hand-${side}"] [data-hand-card]`));
  const liveSlots: RelativeRect[] = [];
  for (const el of liveEls.slice(0, 5)) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      liveSlots.push({ left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height });
    }
  }
  return liveSlots.length > 0 ? liveSlots : fallbackSlots(5);
}

function useMeasuredSideMulligan(
  mulliganFx: MulliganFxEvent | null,
  containerRef: React.RefObject<HTMLElement | null>,
  cachedServersRef: React.RefObject<Map<string, RelativeRect>>,
  cachedHandSlotsRef: React.RefObject<Map<SideCode, RelativeRect[]>>,
): MeasuredMulliganCard[] {
  const [cards, setCards] = useState<MeasuredMulliganCard[]>(EMPTY);

  useIsoLayoutEffect(() => {
    if (!mulliganFx || shouldReduceMotion()) {
      setCards(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setCards(EMPTY);
      return;
    }
    const deckAnchor: CardFlightAnchor = mulliganFx.side === 'corp' ? 'pile-rd' : 'pile-stack';
    const handAnchor: CardFlightAnchor = mulliganFx.side === 'corp' ? 'hand-corp' : 'hand-runner';
    const deckRect = measureAnchorRect(container, box, deckAnchor, cachedServersRef.current);
    const handRect = measureAnchorRect(container, box, handAnchor, cachedServersRef.current);
    if (!deckRect || !handRect) {
      setCards(EMPTY);
      return;
    }

    const dcx = deckRect.left + deckRect.width * 0.5;
    const dcy = deckRect.top + deckRect.height * 0.5;

    // Phase 1: Peel 5 cards directly from their cached pre-mulligan hand slots into the deck
    const outSlots = measureMulliganSlots(
      container,
      box,
      mulliganFx.side,
      mulliganFx.newHandCardIds,
      handRect,
      cachedServersRef.current,
      cachedHandSlotsRef.current,
      true,
    );
    const phase1: MeasuredMulliganCard[] = outSlots.map((slot, i) => {
      const cw = Math.max(32, Math.round(slot.width));
      const ch = Math.max(44, Math.round(slot.height));
      return {
        key: `mul-out-${mulliganFx.id}-${i}`,
        side: mulliganFx.side,
        phase: 'out',
        cardCode: mulliganFx.oldHandCardCodes?.[i] ?? null,
        w: cw,
        h: ch,
        fx: slot.left,
        fy: slot.top,
        tx: dcx - cw * 0.5,
        ty: dcy - ch * 0.5,
        rot: (i - 2) * 3,
        delayMs: i * 28,
      };
    });
    setCards(phase1);

    // Phase 2: Re-measure the settled live hand slots right before dealing back so cards always
    // land directly over their exact final DOM slots (even after AnimatePresence cleanup or Turn 1 dock resize).
    const dealTimer = window.setTimeout(() => {
      const liveContainer = containerRef.current;
      if (!liveContainer) return;
      const liveBox = liveContainer.getBoundingClientRect();
      if (liveBox.width === 0 || liveBox.height === 0) return;
      const liveDeck = measureAnchorRect(liveContainer, liveBox, deckAnchor, cachedServersRef.current);
      const liveHand = measureAnchorRect(liveContainer, liveBox, handAnchor, cachedServersRef.current);
      if (!liveDeck || !liveHand) return;
      const ldcx = liveDeck.left + liveDeck.width * 0.5;
      const ldcy = liveDeck.top + liveDeck.height * 0.5;
      const inSlots = measureMulliganSlots(
        liveContainer,
        liveBox,
        mulliganFx.side,
        mulliganFx.newHandCardIds,
        liveHand,
        cachedServersRef.current,
        cachedHandSlotsRef.current,
        false,
      );
      const baseDelay = Math.max(0, MULLIGAN_DEAL_START_MS - MULLIGAN_DEAL_MEASURE_MS);
      const phase2: MeasuredMulliganCard[] = inSlots.map((slot, i) => {
        const cw = Math.max(32, Math.round(slot.width));
        const ch = Math.max(44, Math.round(slot.height));
        return {
          key: `mul-in-${mulliganFx.id}-${i}`,
          side: mulliganFx.side,
          phase: 'in',
          cardCode: mulliganFx.newHandCardCodes?.[i] ?? null,
          w: cw,
          h: ch,
          fx: ldcx - cw * 0.5,
          fy: ldcy - ch * 0.5,
          tx: slot.left,
          ty: slot.top,
          rot: -5,
          delayMs: baseDelay + i * MULLIGAN_DEAL_STAGGER_MS,
        };
      });
      setCards(phase2);
    }, MULLIGAN_DEAL_MEASURE_MS);

    return () => window.clearTimeout(dealTimer);
  }, [mulliganFx, containerRef, cachedServersRef, cachedHandSlotsRef]);

  return cards;
}

/**
 * Full-tabletop FX layer spanning both Corp and Runner boards inside `<main>`:
 * 1. Persistent Spliced Circuit Conduit (Runner Identity -> Entry Server + lateral Backdoor Jump Arc on redirects)
 * 2. Damage hits (DamageHitFx), Amber Tag lock-on brackets, Host Chainlink Tethers, & MU/Hand-Size Limit Beams
 * 3. Gain-Only Official NSG Credit Streams (5-credit clusters + 1-credit coins -> Credit pool)
 * 4. Floating Bad Publicity newspaper & Advancement token hops
 * 5. Collapsing Remote Server dissolves (from cached server rects) & Turn 0 Mulligan Sweep
 * 6. Viewer-safe Card Flights, Swapped/Moved Ice Glides, and In-Place Card Reveals
 */
/**
 * Bad publicity gained (lore: the Corp's scandal spreads): mini tokens rise off the source, swirl in and fuse into one
 * big token per point gained (at most BADPUB_MAX_TOKENS drawn), which plunk into the counter one after another; the
 * counter ticks once per token (tableFx holds its shown value).
 */
const BadPubGather: React.FC<{ hop: TokenHopEvent; fw: number; fcx: number; fcy: number; tcx: number; tcy: number }> = ({ hop, fw, fcx, fcy, tcx, tcy }) => {
  const n = Math.min(Math.max(hop.amount ?? 1, 1), BADPUB_MAX_TOKENS);
  const minis = n > 1 ? 8 : 6;
  const dir = tcy < fcy ? -1 : 1;
  const gx0 = fcx + (tcx - fcx) * 0.68;
  const gy0 = fcy + (tcy - fcy) * 0.68;
  const gx = (g: number) => gx0 + (g - (n - 1) / 2) * 36;
  const span = Math.max(fw - 16, 24);
  const token = 'pointer-events-none absolute top-0 left-0 rounded-full flex items-center justify-center bg-amber-950/95 border border-amber-400 text-amber-300';
  return (
    <>
      {Array.from({ length: minis }, (_, i) => {
        const sx = fcx - span / 2 + (i * span) / (minis - 1);
        // A fixed scatter (no randomness: the same hop draws the same way on every render)
        const ux = sx + (((i * 37) % 11) - 5) * 3;
        const uy = fcy + dir * (22 + ((i * 17) % 7) * 2);
        return (
          <div
            key={`m${i}`}
            data-testid="badpub-mini"
            aria-hidden="true"
            className={`fx-bp-mini w-4 h-4 p-[2px] ${token}`}
            style={{
              ['--sx' as string]: `${sx - 8}px`,
              ['--sy' as string]: `${fcy - 8}px`,
              ['--ux' as string]: `${ux - 8}px`,
              ['--uy' as string]: `${uy - 8}px`,
              ['--gx' as string]: `${gx(i % n) - 8}px`,
              ['--gy' as string]: `${gy0 - 8}px`,
              animationDelay: `${i * 40}ms`,
            }}
          >
            <BadPublicityIcon className="w-full h-full" />
          </div>
        );
      })}
      {Array.from({ length: n }, (_, i) => (
        <div
          key={`b${i}`}
          data-testid="token-hop-badpub"
          aria-hidden="true"
          className={`fx-bp-big w-7 h-7 p-1 shadow-xl ${token}`}
          style={{
            ['--gx' as string]: `${gx(i) - 14}px`,
            ['--gy' as string]: `${gy0 - 14}px`,
            ['--tx' as string]: `${tcx - 14}px`,
            ['--ty' as string]: `${tcy - 14}px`,
            ['--lift' as string]: `${-dir * 8}px`,
            animationDelay: `${BADPUB_FUSE_MS - 60}ms, ${BADPUB_FUSE_MS + 100 + i * BADPUB_STAGGER_MS}ms`,
          }}
        >
          <BadPublicityIcon className="w-full h-full" />
        </div>
      ))}
    </>
  );
};

export const TabletopFxStage: React.FC<{
  containerRef: React.RefObject<HTMLElement | null>;
  activeRun?: RunState | null;
  onInspectCard?: (card: CardInstance) => void;
}> = ({ containerRef, activeRun = null, onInspectCard }) => {
  const conduitState = useRunConduitState();
  const flights = useCardFlights();
  const damageHits = useDamageHits();
  const creditStreams = useCreditStreams();
  const tagBeams = useTagBeams();
  const tokenHops = useTokenHops();
  const sabotages = useSabotageFx();
  const corpMulliganFx = useSideMulliganFx('corp');
  const runnerMulliganFx = useSideMulliganFx('runner');
  const reveals = useCardReveals();
  const cardMoves = useCardMoves();
  const hostTethers = useHostTethers();
  const corpFlip = useIdentityFlip('corp');
  const runnerFlip = useIdentityFlip('runner');

  const conduitMaskId = useId();
  const cachedServersRef = useRef<Map<string, RelativeRect>>(new Map());
  const cachedCardsRef = useRef<Map<string, RelativeRect>>(new Map());
  const cachedHandSlotsRef = useRef<Map<SideCode, RelativeRect[]>>(new Map());
  const conduitRef = useRef<PersistentConduitGeometry | null>(null);
  const conduitPosKeyRef = useRef<string | null>(null);
  const [layoutTick, setLayoutTick] = useState(0);
  const [conduit, setConduit] = useState<PersistentConduitGeometry | null>(null);
  const [measuredFlights, setMeasuredFlights] = useState<MeasuredFlight[]>(EMPTY);
  const [measuredDamage, setMeasuredDamage] = useState<MeasuredDamageHit[]>(EMPTY);
  const [measuredTagBeams, setMeasuredTagBeams] = useState<MeasuredTagBeam[]>(EMPTY);
  const [measuredCoins, setMeasuredCoins] = useState<MeasuredCreditCoin[]>(EMPTY);
  const [measuredHops, setMeasuredHops] = useState<MeasuredTokenHop[]>(EMPTY);
  const [measuredSabotage, setMeasuredSabotage] = useState<MeasuredSabotage[]>(EMPTY);
  const measuredCorpMulligan = useMeasuredSideMulligan(corpMulliganFx, containerRef, cachedServersRef, cachedHandSlotsRef);
  const measuredRunnerMulligan = useMeasuredSideMulligan(runnerMulliganFx, containerRef, cachedServersRef, cachedHandSlotsRef);
  const [measuredReveals, setMeasuredReveals] = useState<MeasuredReveal[]>(EMPTY);
  const [measuredMoves, setMeasuredMoves] = useState<MeasuredMove[]>(EMPTY);
  const [measuredHostTethers, setMeasuredHostTethers] = useState<MeasuredHostTether[]>(EMPTY);
  const [measuredFlips, setMeasuredFlips] = useState<{ flip: IdentityFlipEvent; rect: RelativeRect; boxW: number }[]>(EMPTY);
  const cachedThisTaskRef = useRef(false);

  // Re-measure persistent conduit when container resizes or Corp server strip scrolls during a run
  const hasConduit = Boolean(conduitState || (activeRun && !activeRun.accessOnly));
  useEffect(() => {
    if (!hasConduit) return;
    const container = containerRef.current;
    if (!container) return;
    // Scroll and resize fire many times a frame: re-measure at most once per frame
    let frame = 0;
    const bump = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        setLayoutTick(t => t + 1);
      });
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(bump) : null;
    ro?.observe(container);
    const scroller = container.querySelector<HTMLElement>('[data-scroll-container]');
    scroller?.addEventListener('scroll', bump, { passive: true });
    window.addEventListener('resize', bump, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      ro?.disconnect();
      scroller?.removeEventListener('scroll', bump);
      window.removeEventListener('resize', bump);
    };
  }, [hasConduit, containerRef]);

  // Measure Persistent Spliced Circuit Conduit (routed in top-board seam + masked behind header tabs & centerline HUD)
  useIsoLayoutEffect(() => {
    if (shouldReduceMotion()) {
      conduitRef.current = null;
      conduitPosKeyRef.current = null;
      setConduit(null);
      return;
    }
    const runBreachRedirect =
      activeRun &&
      !activeRun.accessOnly &&
      activeRun.phase === 'access' &&
      activeRun.breachInstead &&
      activeRun.breachInstead !== 'none' &&
      activeRun.breachInstead !== activeRun.server
        ? activeRun.breachInstead
        : null;
    const targetServer =
      conduitState?.activeServer ?? (runBreachRedirect ?? (activeRun && !activeRun.accessOnly ? activeRun.server : null));
    if (!targetServer) {
      conduitRef.current = null;
      conduitPosKeyRef.current = null;
      setConduit(null);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const entryServer = conduitState?.entryServer ?? (runBreachRedirect && activeRun ? activeRun.server : targetServer);
    const backdoorFrom = conduitState?.backdoorFrom ?? (runBreachRedirect && activeRun ? activeRun.server : null);

    const entryEl = container.querySelector<HTMLElement>(`[data-server-id="${escapeAttr(entryServer)}"]`);
    const originEl =
      container.querySelector<HTMLElement>('[data-testid="runner-identity"]') ??
      container.querySelector<HTMLElement>('#runner-board');
    if (!entryEl || !originEl) {
      conduitRef.current = null;
      conduitPosKeyRef.current = null;
      setConduit(null);
      return;
    }
    const box = container.getBoundingClientRect();
    const oRect = originEl.getBoundingClientRect();
    const sRect = entryEl.getBoundingClientRect();
    if (box.width === 0 || oRect.width === 0 || sRect.width === 0) {
      conduitRef.current = null;
      conduitPosKeyRef.current = null;
      setConduit(null);
      return;
    }
    const nextInitSeq = conduitState?.initSeq ?? 1;
    const prevConduit = conduitRef.current;
    const sameRun = prevConduit !== null && prevConduit.initSeq === nextInitSeq;
    const runnerOnBottom = oRect.top > sRect.top;
    const x1 = oRect.left - box.left + oRect.width * 0.5;
    const y1 = runnerOnBottom ? oRect.top - box.top + 4 : oRect.bottom - box.top - 4;

    // Attach to the bottom (or mirrored top) of the live RunnerTraceIndicator bar on the entry server so the
    // trace wire extends upward as the Runner progresses from outer ice -> inner ice -> server root.
    const entryIndicator = entryEl.querySelector<HTMLElement>('[data-testid="runner-trace-indicator"]');
    const entrySlotRect = entryIndicator ? (entryIndicator.parentElement ?? entryIndicator).getBoundingClientRect() : null;
    let x2: number;
    let y2: number;
    if (entrySlotRect && entrySlotRect.width > 0 && entrySlotRect.height > 0) {
      const plug = resolveTracePlugPoint(sRect, entrySlotRect, box, runnerOnBottom);
      x2 = plug.x;
      y2 = plug.y;
    } else if (sameRun && !backdoorFrom) {
      // Preserve last reached position on jack-out / ETR or mid-run positionEmpty so the wire retracts from where the Runner was
      x2 = Math.max(sRect.left - box.left + 2, Math.min(sRect.right - box.left - 2, prevConduit.entryX2));
      y2 = Math.max(sRect.top - box.top + 6, Math.min(sRect.bottom - box.top - 6, prevConduit.entryY2));
    } else {
      const plug = resolveTracePlugPoint(sRect, null, box, runnerOnBottom);
      x2 = plug.x;
      y2 = plug.y;
    }
    const cyMid = computeConduitSeamY(container, box, runnerOnBottom, y1, y2);
    const hudCutouts = measureConduitHudCutouts(container, box);

    let backdoorPath: string | null = null;
    let reverseBackdoorPath: string | null = null;
    let backdoorX2 = x2;
    let backdoorY2 = y2;
    if (backdoorFrom && backdoorFrom !== targetServer) {
      const fromEl = container.querySelector<HTMLElement>(`[data-server-id="${escapeAttr(backdoorFrom)}"]`);
      const toEl = container.querySelector<HTMLElement>(`[data-server-id="${escapeAttr(targetServer)}"]`);
      if (fromEl && toEl) {
        const rf = fromEl.getBoundingClientRect();
        const rt = toEl.getBoundingClientRect();
        if (rf.width > 0 && rt.width > 0) {
          const jx1 = rf.left - box.left + rf.width * 0.5;
          const jy1 = runnerOnBottom ? rf.top - box.top + Math.min(rf.height * 0.35, 48) : rf.bottom - box.top - Math.min(rf.height * 0.35, 48);
          const toIndicator = toEl.querySelector<HTMLElement>('[data-testid="runner-trace-indicator"]');
          const toSlotRect = toIndicator ? (toIndicator.parentElement ?? toIndicator).getBoundingClientRect() : null;
          const toPlug =
            toSlotRect && toSlotRect.width > 0 && toSlotRect.height > 0
              ? resolveTracePlugPoint(rt, toSlotRect, box, runnerOnBottom)
              : {
                  x: rt.left - box.left + 6,
                  y: runnerOnBottom ? rt.top - box.top + Math.min(rt.height * 0.35, 48) : rt.bottom - box.top - Math.min(rt.height * 0.35, 48),
                };
          const jx2 = toPlug.x;
          const jy2 = toPlug.y;
          const dist = Math.hypot(jx2 - jx1, jy2 - jy1);
          const lift = Math.min(52, Math.max(26, dist * 0.22));
          const midX = (jx1 + jx2) * 0.5;
          const arcY = runnerOnBottom ? Math.min(jy1, jy2) - lift : Math.max(jy1, jy2) + lift;
          backdoorPath = `M ${jx1} ${jy1} Q ${midX} ${arcY} ${jx2} ${jy2}`;
          reverseBackdoorPath = `M ${jx2} ${jy2} Q ${midX} ${arcY} ${jx1} ${jy1}`;
          backdoorX2 = jx2;
          backdoorY2 = jy2;
        }
      }
    }

    const buildGeometry = (curX2: number, curY2: number): PersistentConduitGeometry => ({
      initSeq: nextInitSeq,
      redirectSeq: conduitState?.redirectSeq ?? 0,
      entryPath: buildCircuitConduitPath(x1, y1, curX2, curY2, cyMid),
      reverseEntryPath: buildCircuitConduitPath(curX2, curY2, x1, y1, cyMid),
      entryX2: curX2,
      entryY2: curY2,
      backdoorPath,
      reverseBackdoorPath,
      backdoorX2,
      backdoorY2,
      endingKind: conduitState?.ending?.kind ?? null,
      hudCutouts,
    });

    const posKey = `${entryServer}:${activeRun?.phase ?? ''}:${activeRun?.icePosition ?? 'root'}`;
    const posChanged = conduitPosKeyRef.current !== null && conduitPosKeyRef.current !== posKey;
    conduitPosKeyRef.current = posKey;

    const shouldGlide =
      sameRun &&
      posChanged &&
      !conduitState?.ending &&
      !backdoorPath &&
      typeof requestAnimationFrame === 'function' &&
      (Math.abs(y2 - prevConduit.entryY2) > 2 || Math.abs(x2 - prevConduit.entryX2) > 2);

    if (!shouldGlide) {
      const nextConduit = buildGeometry(x2, y2);
      conduitRef.current = nextConduit;
      setConduit(nextConduit);
      return;
    }

    // Ease conduit endpoint in lockstep with RunnerTraceIndicator's ~190ms layoutId spring glide
    const startX = prevConduit.entryX2;
    const startY = prevConduit.entryY2;
    const durationMs = 190;
    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let frame = 0;
    const step = () => {
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const t = Math.min(1, (now - startTime) / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const curX = startX + (x2 - startX) * eased;
      const curY = startY + (y2 - startY) * eased;
      const nextConduit = buildGeometry(curX, curY);
      conduitRef.current = nextConduit;
      setConduit(nextConduit);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      if (frame) cancelAnimationFrame(frame);
    };
  }, [conduitState, activeRun, containerRef, layoutTick]);

  // Measure Card Flights
  useIsoLayoutEffect(() => {
    if (flights.length === 0 || shouldReduceMotion()) {
      setMeasuredFlights(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setMeasuredFlights(EMPTY);
      return;
    }
    const centerEl = container.querySelector<HTMLElement>('[data-testid="centerline-hud"]');
    const centerY = centerEl
      ? centerEl.getBoundingClientRect().top - box.top + centerEl.getBoundingClientRect().height * 0.5
      : box.height * 0.5;

    const nextMeasured: MeasuredFlight[] = [];
    for (const flight of flights) {
      const f =
        measureAnchorRect(container, box, flight.from, cachedServersRef.current) ??
        (flight.fallbackFrom ? measureAnchorRect(container, box, flight.fallbackFrom, cachedServersRef.current) : null);
      const t =
        measureAnchorRect(container, box, flight.to, cachedServersRef.current) ??
        (flight.fallbackTo ? measureAnchorRect(container, box, flight.fallbackTo, cachedServersRef.current) : null);
      if (!f || !t) continue;

      const isPlay = flight.kind === 'play';
      const isScore = flight.kind === 'score';
      const isStagedTrash = flight.kind === 'trash' && Boolean(flight.staged);
      const isSpotlight = isPlay || isScore || isStagedTrash;
      const isSlotMatched =
        (flight.kind === 'draw' && flight.to.startsWith('hand-card:')) ||
        (flight.kind === 'install' && flight.to.startsWith('card:'));

      const w = isPlay
        ? 136
        : isScore || isStagedTrash
          ? 126
          : isSlotMatched
            ? Math.max(46, Math.min(140, Math.round(t.width)))
            : 52;
      const h = isPlay
        ? 190
        : isScore || isStagedTrash
          ? 176
          : isSlotMatched
            ? Math.max(64, Math.min(196, Math.round(t.height)))
            : 72;

      const fx = f.left + f.width * 0.5 - w * 0.5;
      const fy = f.top + f.height * 0.5 - h * 0.5;
      const tx = isSlotMatched ? t.left + (t.width - w) * 0.5 : t.left + t.width * 0.5 - w * 0.5;
      const ty = isSlotMatched ? t.top + (t.height - h) * 0.5 : t.top + t.height * 0.5 - h * 0.5;
      let mx = (fx + tx) * 0.5;
      if (isSpotlight) {
        const lane = flight.stageLane ?? 0;
        const centerLeft = box.width * 0.5 - w * 0.5;
        const maxHalfSpan = Math.max(0, centerLeft - 12);
        const step = Math.min(w + 18, Math.abs(lane) > 0 && maxHalfSpan > 0 ? maxHalfSpan / Math.abs(lane) : w + 18);
        mx = centerLeft + lane * step;
      }
      const my = isSpotlight ? centerY - h * 0.5 : Math.min(fy, ty) - 18;

      nextMeasured.push({
        flight,
        w,
        h,
        fx,
        fy,
        mx,
        my,
        tx,
        ty,
        rot: tx < fx ? -12 : 12,
      });
    }
    setMeasuredFlights(nextMeasured);
  }, [flights, containerRef]);

  // Measure damage hits: the strike's source box, the heap, and where each lost card is held and breaks
  useIsoLayoutEffect(() => {
    if (damageHits.length === 0 || shouldReduceMotion()) {
      setMeasuredDamage(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setMeasuredDamage(EMPTY);
      return;
    }
    const measure = (a: CardFlightAnchor) => measureAnchorRect(container, box, a, cachedServersRef.current);
    const next: MeasuredDamageHit[] = [];
    for (const hit of damageHits) {
      let source: RelativeRect | null = null;
      if (hit.from) {
        const f = measure(hit.from) ?? (hit.fallbackFrom ? measure(hit.fallbackFrom) : null);
        // A card shown at the centerline: the spotlight's own size (136 x 190, as the play flight draws it)
        source = f && hit.from === 'centerline'
          ? { left: f.left + f.width * 0.5 - 68, top: f.top + f.height * 0.5 - 95, width: 136, height: 190 }
          : f;
      }
      next.push({ hit, source, heap: measure('pile-heap'), cards: measureLostCards(hit, box, measure(hit.to)) });
    }
    setMeasuredDamage(next);
  }, [damageHits, containerRef]);

  // Measure Amber Tag Target-Lock Lasers
  useIsoLayoutEffect(() => {
    if (tagBeams.length === 0 || shouldReduceMotion()) {
      setMeasuredTagBeams(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setMeasuredTagBeams(EMPTY);
      return;
    }
    const next: MeasuredTagBeam[] = [];
    for (const beam of tagBeams) {
      const f =
        measureAnchorRect(container, box, beam.from, cachedServersRef.current) ??
        (beam.fallbackFrom ? measureAnchorRect(container, box, beam.fallbackFrom, cachedServersRef.current) : null);
      const t = measureAnchorRect(container, box, beam.to, cachedServersRef.current);
      if (!f || !t) continue;
      next.push({ beam, from: f, x2: t.left + t.width * 0.5, y2: t.top + t.height * 0.5 });
    }
    setMeasuredTagBeams(next);
  }, [tagBeams, containerRef]);

  // Measure Gain-Only Credit Streams (5-credit cluster + 1-credit coins)
  useIsoLayoutEffect(() => {
    if (creditStreams.length === 0 || shouldReduceMotion()) {
      setMeasuredCoins(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setMeasuredCoins(EMPTY);
      return;
    }
    const coins: MeasuredCreditCoin[] = [];
    for (const stream of creditStreams) {
      const f =
        measureAnchorRect(container, box, stream.from, cachedServersRef.current) ??
        (stream.fallbackFrom ? measureAnchorRect(container, box, stream.fallbackFrom, cachedServersRef.current) : null);
      const t = measureAnchorRect(container, box, stream.to, cachedServersRef.current);
      if (!f || !t) continue;
      const fcx = f.left + f.width * 0.5;
      const fcy = f.top + f.height * 0.5;
      const tcx = t.left + t.width * 0.5;
      const tcy = t.top + t.height * 0.5;
      const tokens = decomposeCreditTokens(stream.amount);
      tokens.forEach((tok, i) => {
        const size = tok.five ? 28 : 20;
        const half = size * 0.5;
        const spreadX = (i - (tokens.length - 1) * 0.5) * 20;
        const spreadY = i % 2 === 0 ? -18 : 14;
        coins.push({
          key: `${stream.id}-${i}`,
          five: tok.five,
          size,
          fx: fcx - half,
          fy: fcy - half,
          mx: (fcx + tcx) * 0.5 + spreadX - half,
          my: (fcy + tcy) * 0.5 + spreadY - half,
          tx: tcx - half,
          ty: tcy - half,
          delayMs: i * 65,
        });
      });
    }
    setMeasuredCoins(coins);
  }, [creditStreams, containerRef]);

  // Measure Sabotage charges (source -> HQ / R&D)
  useIsoLayoutEffect(() => {
    if (sabotages.length === 0 || shouldReduceMotion()) {
      setMeasuredSabotage(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setMeasuredSabotage(EMPTY);
      return;
    }
    const at = (a: CardFlightAnchor, b?: CardFlightAnchor) =>
      measureAnchorRect(container, box, a, cachedServersRef.current) ?? (b ? measureAnchorRect(container, box, b, cachedServersRef.current) : null);
    const next: MeasuredSabotage[] = [];
    for (const ev of sabotages) {
      const from = at(ev.from, ev.fallbackFrom);
      const hq = at('server:hq', 'hand-corp');
      const rd = at('pile-rd', 'server:rd');
      if (!from || (!hq && !rd)) continue;
      next.push({ ev, from, hq, rd, boxH: box.height });
    }
    setMeasuredSabotage(next);
  }, [sabotages, containerRef]);

  // Measure Floating Token Hops (Bad Publicity newspaper & Advancement token)
  useIsoLayoutEffect(() => {
    if (tokenHops.length === 0 || shouldReduceMotion()) {
      setMeasuredHops(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setMeasuredHops(EMPTY);
      return;
    }
    const next: MeasuredTokenHop[] = [];
    for (const hop of tokenHops) {
      const f =
        measureAnchorRect(container, box, hop.from, cachedServersRef.current) ??
        (hop.fallbackFrom ? measureAnchorRect(container, box, hop.fallbackFrom, cachedServersRef.current) : null);
      const t =
        measureAnchorRect(container, box, hop.to, cachedServersRef.current) ??
        (hop.fallbackTo ? measureAnchorRect(container, box, hop.fallbackTo, cachedServersRef.current) : null);
      if (!f || !t) continue;
      const half = hop.kind === 'badpub' ? 14 : 10;
      const fcx = f.left + f.width * 0.5;
      const fcy = f.top + f.height * 0.5;
      const tcx = t.left + t.width * 0.5;
      const tcy = t.top + t.height * 0.5;
      next.push({
        hop,
        fw: f.width,
        fx: fcx - half,
        fy: fcy - half,
        mx: (fcx + tcx) * 0.5 - half,
        my: Math.min(fcy, tcy) - 24 - half,
        tx: tcx - half,
        ty: tcy - half,
      });
    }
    setMeasuredHops(next);
  }, [tokenHops, containerRef]);

  // Measure In-Place & Search Card Reveals
  useIsoLayoutEffect(() => {
    if (reveals.length === 0 || shouldReduceMotion()) {
      setMeasuredReveals(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setMeasuredReveals(EMPTY);
      return;
    }
    const next: MeasuredReveal[] = [];
    for (const reveal of reveals) {
      const f =
        measureAnchorRect(container, box, reveal.from, cachedServersRef.current) ??
        (reveal.fallbackFrom ? measureAnchorRect(container, box, reveal.fallbackFrom, cachedServersRef.current) : null) ??
        measureAnchorRect(container, box, 'centerline', cachedServersRef.current);
      if (!f) continue;
      const cardW = reveal.cards.length > 1 ? 104 : 124;
      const cardH = Math.round(cardW * 1.4);
      const groupW = reveal.cards.length * cardW + Math.max(0, reveal.cards.length - 1) * 8;
      const x = Math.max(12, Math.min(box.width - groupW - 12, f.left + f.width * 0.5 - groupW * 0.5));
      const y = Math.max(12, Math.min(box.height - cardH - 12, f.top + f.height * 0.5 - cardH * 0.5));
      next.push({ reveal, x, y, cardW, cardH });
    }
    setMeasuredReveals(next);
  }, [reveals, containerRef]);

  // Measure Installed Ice / Root Swaps & Relocations (reads pre-move card rects from cachedCardsRef)
  useIsoLayoutEffect(() => {
    if (cardMoves.length === 0 || shouldReduceMotion()) {
      setMeasuredMoves(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setMeasuredMoves(EMPTY);
      return;
    }
    const next: MeasuredMove[] = [];
    cardMoves.forEach((move, idx) => {
      const f =
        cachedCardsRef.current.get(move.cardId) ??
        measureAnchorRect(container, box, `server:${move.fromServer}`, cachedServersRef.current);
      const t =
        measureAnchorRect(container, box, `card:${move.cardId}`, cachedServersRef.current) ??
        measureAnchorRect(container, box, `server:${move.toServer}`, cachedServersRef.current);
      if (!f || !t) return;
      const w = Math.max(48, Math.min(180, Math.round(t.width)));
      const h = Math.max(48, Math.min(180, Math.round(t.height)));
      const fx = f.left + f.width * 0.5 - w * 0.5;
      const fy = f.top + f.height * 0.5 - h * 0.5;
      const tx = t.left + t.width * 0.5 - w * 0.5;
      const ty = t.top + t.height * 0.5 - h * 0.5;
      const arc = idx % 2 === 0 ? -28 : 28;
      next.push({ move, w, h, fx, fy, mx: (fx + tx) * 0.5, my: (fy + ty) * 0.5 + arc, tx, ty });
    });
    setMeasuredMoves(next);
  }, [cardMoves, containerRef]);

  // Measure Chainlink Host Tethers (hosted rig/board card <-> host ice/card)
  useIsoLayoutEffect(() => {
    if (hostTethers.length === 0 || shouldReduceMotion()) {
      setMeasuredHostTethers(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setMeasuredHostTethers(EMPTY);
      return;
    }
    const next: MeasuredHostTether[] = [];
    for (const tether of hostTethers) {
      const r1 =
        measureAnchorRect(container, box, `card:${tether.cardId}`, cachedServersRef.current) ??
        cachedCardsRef.current.get(tether.cardId) ??
        null;
      const r2 =
        measureAnchorRect(container, box, `card:${tether.hostId}`, cachedServersRef.current) ??
        cachedCardsRef.current.get(tether.hostId) ??
        null;
      if (!r1 || !r2) continue;
      const x1 = r1.left + r1.width * 0.5;
      const y1 = r1.top + r1.height * 0.5;
      const x2 = r2.left + r2.width * 0.5;
      const y2 = r2.top + r2.height * 0.5;
      const cx = (x1 + x2) * 0.5 + (x1 < x2 ? -20 : 20);
      const cy = (y1 + y2) * 0.5;
      const mx = 0.25 * x1 + 0.5 * cx + 0.25 * x2;
      const my = 0.25 * y1 + 0.5 * cy + 0.25 * y2;
      next.push({ tether, d: `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`, mx, my, r1, r2 });
    }
    setMeasuredHostTethers(next);
  }, [hostTethers, containerRef]);

  // Cache live server and card rects AFTER move/tether effects read the previous commit's positions,
  // so collapsing Remotes, swapped ice, and detached hosted cards keep their pre-transition coordinates.
  useIsoLayoutEffect(() => {
    if (cachedThisTaskRef.current) return;
    const container = containerRef.current;
    if (!container) return;
    cachedThisTaskRef.current = true;
    queueMicrotask(() => {
      cachedThisTaskRef.current = false;
    });
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    container.querySelectorAll<HTMLElement>('[data-server-id]').forEach(el => {
      const id = el.dataset.serverId;
      if (!id) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        cachedServersRef.current.set(id, {
          left: r.left - box.left,
          top: r.top - box.top,
          width: r.width,
          height: r.height,
        });
      }
    });
    const lockdownEl = container.querySelector<HTMLElement>('[data-testid="corp-lockdown"]');
    if (lockdownEl) {
      const r = lockdownEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        cachedServersRef.current.set('__corp-lockdown__', {
          left: r.left - box.left,
          top: r.top - box.top,
          width: r.width,
          height: r.height,
        });
      }
    }
    container.querySelectorAll<HTMLElement>('[data-card-id]').forEach(el => {
      const id = el.dataset.cardId;
      if (!id) return;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        cachedCardsRef.current.set(id, {
          left: r.left - box.left,
          top: r.top - box.top,
          width: r.width,
          height: r.height,
        });
      }
    });
    for (const [side, active] of [
      ['corp', corpMulliganFx],
      ['runner', runnerMulliganFx],
    ] as const) {
      if (active) continue;
      const slots: RelativeRect[] = [];
      container.querySelectorAll<HTMLElement>(`[data-testid="hand-${side}"] [data-hand-card]`).forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          slots.push({ left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height });
        }
      });
      if (slots.length > 0) cachedHandSlotsRef.current.set(side, slots);
    }
  });

  useIsoLayoutEffect(() => {
    const active = [corpFlip, runnerFlip].filter((f): f is IdentityFlipEvent => f !== null);
    if (active.length === 0 || shouldReduceMotion()) {
      setMeasuredFlips(EMPTY);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const out: { flip: IdentityFlipEvent; rect: RelativeRect; boxW: number }[] = [];
    for (const flip of active) {
      const el = container.querySelector<HTMLElement>(`[data-testid="${flip.side}-identity"]`);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      out.push({
        flip,
        rect: { left: r.left - box.left, top: r.top - box.top, width: r.width, height: r.height },
        boxW: box.width,
      });
    }
    setMeasuredFlips(out.length > 0 ? out : EMPTY);
  }, [corpFlip, runnerFlip, containerRef]);

  const measuredMulligan =
    measuredCorpMulligan.length === 0
      ? measuredRunnerMulligan
      : measuredRunnerMulligan.length === 0
        ? measuredCorpMulligan
        : [...measuredCorpMulligan, ...measuredRunnerMulligan];

  if (
    !conduit &&
    measuredFlights.length === 0 &&
    measuredDamage.length === 0 &&
    measuredTagBeams.length === 0 &&
    measuredCoins.length === 0 &&
    measuredHops.length === 0 &&
    measuredSabotage.length === 0 &&
    measuredMulligan.length === 0 &&
    measuredReveals.length === 0 &&
    measuredMoves.length === 0 &&
    measuredHostTethers.length === 0 &&
    measuredFlips.length === 0
  ) {
    return null;
  }


  const inspectByCode = (key: string, cardCode: string) => {
    if (!onInspectCard) return;
    onInspectCard({
      instanceId: `${key}-${cardCode}`,
      cardCode,
      isRezzed: true,
      faceUp: true,
      advancementCounters: 0,
      tokens: {},
      hostedCardIds: [],
    });
  };

  return (
    <div
      data-testid="tabletop-fx-stage"
      className="pointer-events-none absolute inset-0 z-40 overflow-hidden [contain:layout_style]"
    >
      {/* 1. Persistent Spliced Circuit Conduit (seam-routed + masked behind board tabs & centerline HUD) */}
      {conduit && (
        <svg
          data-testid="run-jackin-conduit"
          data-backdoor={conduit.backdoorPath ? 'true' : undefined}
          data-hud-masked={conduit.hudCutouts.length > 0 ? 'true' : undefined}
          className="pointer-events-none absolute inset-0 w-full h-full overflow-visible"
          aria-hidden="true"
        >
          {conduit.hudCutouts.length > 0 && (
            <defs>
              <mask id={conduitMaskId} maskUnits="userSpaceOnUse">
                <rect x={-200} y={-200} width={9999} height={9999} fill="white" />
                {conduit.hudCutouts.map((c, idx) => (
                  <rect
                    key={idx}
                    data-testid="conduit-hud-cutout"
                    x={c.left}
                    y={c.top}
                    width={c.width}
                    height={c.height}
                    rx={3}
                    fill="black"
                  />
                ))}
              </mask>
            </defs>
          )}
          <g mask={conduit.hudCutouts.length > 0 ? `url(#${conduitMaskId})` : undefined}>
            <path
              key={`wire-${conduit.initSeq}-${conduit.endingKind ?? 'live'}`}
              d={conduit.entryPath}
              fill="none"
              stroke={conduit.backdoorPath ? 'rgba(244, 114, 182, 0.34)' : 'rgba(244, 114, 182, 0.54)'}
              strokeWidth={conduit.backdoorPath ? 1.5 : 1.75}
              strokeLinecap="round"
              strokeDasharray={conduit.backdoorPath && !conduit.endingKind ? '4 4' : undefined}
              pathLength={100}
              className={
                conduit.endingKind === 'jack_out'
                  ? 'fx-conduit-retract'
                  : conduit.endingKind === 'etr'
                    ? 'fx-conduit-sever'
                    : 'fx-conduit-wire'
              }
            />
            {!conduit.backdoorPath && !conduit.endingKind && (
              <>
                <path
                  key={`glow-${conduit.initSeq}`}
                  d={conduit.entryPath}
                  fill="none"
                  stroke="rgba(236, 72, 153, 0.28)"
                  strokeWidth={6}
                  strokeLinecap="round"
                  className="fx-conduit-glow"
                />
                <path
                  key={`beam-${conduit.initSeq}`}
                  d={conduit.entryPath}
                  fill="none"
                  stroke="#f472b6"
                  strokeWidth={2.75}
                  strokeLinecap="round"
                  pathLength={100}
                  className="fx-conduit-beam"
                />
                <circle
                  key={`dock-${conduit.initSeq}`}
                  cx={conduit.entryX2}
                  cy={conduit.entryY2}
                  r={6}
                  fill="none"
                  stroke="#f472b6"
                  strokeWidth={2}
                  className="fx-conduit-dock"
                />
              </>
            )}
            {conduit.backdoorPath && (
              <>
                <circle cx={conduit.entryX2} cy={conduit.entryY2} r={3} fill="rgba(244, 114, 182, 0.55)" />
                <path
                  key={`bd-wire-${conduit.redirectSeq}-${conduit.endingKind ?? 'live'}`}
                  d={conduit.backdoorPath}
                  fill="none"
                  stroke="rgba(244, 114, 182, 0.72)"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeDasharray={!conduit.endingKind ? '5 3' : undefined}
                  pathLength={100}
                  className={
                    conduit.endingKind === 'jack_out'
                      ? 'fx-conduit-retract'
                      : conduit.endingKind === 'etr'
                        ? 'fx-conduit-sever'
                        : 'fx-conduit-wire'
                  }
                />
                {!conduit.endingKind && (
                  <>
                    <path
                      key={`bd-glow-${conduit.redirectSeq}`}
                      d={conduit.backdoorPath}
                      fill="none"
                      stroke="rgba(236, 72, 153, 0.3)"
                      strokeWidth={7}
                      strokeLinecap="round"
                      className="fx-conduit-glow"
                    />
                    <path
                      key={`bd-beam-${conduit.redirectSeq}`}
                      d={conduit.backdoorPath}
                      fill="none"
                      stroke="#f9a8d4"
                      strokeWidth={3}
                      strokeLinecap="round"
                      pathLength={100}
                      className="fx-conduit-beam"
                    />
                    <circle
                      key={`bd-dock-${conduit.redirectSeq}`}
                      cx={conduit.backdoorX2}
                      cy={conduit.backdoorY2}
                      r={7}
                      fill="none"
                      stroke="#f472b6"
                      strokeWidth={2}
                      className="fx-conduit-dock"
                    />
                  </>
                )}
              </>
            )}
          </g>
        </svg>
      )}

      {/* 2. Tag lock-on, Chainlink Host Tethers & Limit Beams */}
      {(measuredTagBeams.length > 0 || measuredHostTethers.length > 0) && (
        <svg
          data-testid="beam-fx-layer"
          className="pointer-events-none absolute inset-0 w-full h-full overflow-visible"
          aria-hidden="true"
        >
          {measuredTagBeams.flatMap(({ beam, x2, y2 }) =>
            Array.from({ length: Math.min(Math.max(beam.amount, 1), TAG_MAX_LOCKS) }, (_, i) => (
            <circle
              key={`tag-${beam.id}-${i}`}
              data-testid="tag-lock-ring"
              cx={x2}
              cy={y2}
              r={12}
              fill="none"
              stroke="#fbbf24"
              strokeWidth={1.5}
              strokeDasharray="4 3"
              className="fx-tag-lock"
              style={{ animationDelay: `${TAG_BRACKETS_ARRIVE_MS + i * TAG_LOCK_STAGGER_MS}ms` }}
            />
          )),
          )}
          {measuredHostTethers.map(({ tether, d, r1, r2 }) => {
            const isAttach = tether.kind === 'attach';
            const isTarget = tether.kind === 'target';
            const stroke = isTarget ? '#f59e0b' : '#ff3d68';
            const glow = isTarget ? 'rgba(245, 158, 11, 0.32)' : 'rgba(255, 61, 104, 0.3)';
            const solidBeam = isAttach || isTarget;
            return (
              <g key={`host-${tether.id}`} data-testid="host-tether-fx" data-host-kind={tether.kind}>
                <path
                  d={d}
                  fill="none"
                  stroke={glow}
                  strokeWidth={7}
                  strokeLinecap="round"
                  className={solidBeam ? 'fx-conduit-glow' : 'fx-host-detach-line'}
                />
                <path
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2.25}
                  strokeLinecap="round"
                  strokeDasharray={solidBeam ? undefined : '6 4'}
                  pathLength={solidBeam ? 100 : undefined}
                  className={solidBeam ? 'fx-tag-laser' : 'fx-host-detach-line'}
                />
                <rect
                  x={r1.left - 2}
                  y={r1.top - 2}
                  width={r1.width + 4}
                  height={r1.height + 4}
                  rx={4}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2}
                  className="fx-host-endpoint"
                />
                <rect
                  x={r2.left - 2}
                  y={r2.top - 2}
                  width={r2.width + 4}
                  height={r2.height + 4}
                  rx={4}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2}
                  className="fx-host-endpoint"
                />
              </g>
            );
          })}
        </svg>
      )}

      {/* 2b. Damage hits: strike from the source, then each lost card breaks in place */}
      <DamageHitLayer hits={measuredDamage} />

      {/* 2b'. Sabotage: demolition charges on HQ / R&D go off, cards blown to Archives (card flights) */}
      <SabotageLayer items={measuredSabotage} />

      {/* 2c. Tag lock-on: brackets frame the source, fly to the tag counter and close onto the lock ring */}
      {measuredTagBeams.map(({ beam, from, x2, y2 }) =>
        Array.from({ length: Math.min(Math.max(beam.amount, 1), TAG_MAX_LOCKS) }, (_, i) =>
          TAG_CORNERS.map(([ox, oy, rot]) => (
            <div
              key={`tag-br-${beam.id}-${i}-${rot}`}
              data-testid="tag-lock-bracket"
              aria-hidden="true"
              className="fx-tag-bracket absolute top-0 left-0 pointer-events-none"
              style={{
                ['--bx0' as string]: `${from.left - 6 + ox * from.width}px`,
                ['--by0' as string]: `${from.top - 6 + oy * from.height}px`,
                ['--bx' as string]: `${x2 - 18 + ox * 24}px`,
                ['--by' as string]: `${y2 - 18 + oy * 24}px`,
                ['--bo' as string]: ox ? '1' : '-1',
                ['--bp' as string]: oy ? '1' : '-1',
                animationDelay: `${i * TAG_LOCK_STAGGER_MS}ms`,
              }}
            >
              <span className="block w-3 h-3 border-t-2 border-l-2 border-amber-400" style={{ transform: `rotate(${rot}deg)` }} />
            </div>
          )),
        ),
      )}

      {/* 3. Gain-Only Official NSG Credit Streams (5-credit cluster + 1-credit coins) */}
      {measuredCoins.map(coin => (
        <div
          key={coin.key}
          data-testid={coin.five ? 'credit-coin-5' : 'credit-coin-1'}
          aria-hidden="true"
          style={{
            width: `${coin.size}px`,
            height: `${coin.size}px`,
            ['--fx' as string]: `${coin.fx}px`,
            ['--fy' as string]: `${coin.fy}px`,
            ['--mx' as string]: `${coin.mx}px`,
            ['--my' as string]: `${coin.my}px`,
            ['--tx' as string]: `${coin.tx}px`,
            ['--ty' as string]: `${coin.ty}px`,
            animationDelay: `${coin.delayMs}ms`,
          }}
          className={`fx-coin-arc pointer-events-none absolute top-0 left-0 rounded-full flex items-center justify-center shadow-lg ${
            coin.five
              ? 'p-1 bg-emerald-950/95 border-2 border-amber-300/90 text-emerald-200 shadow-emerald-400/50'
              : 'p-0.5 bg-emerald-950/95 border border-emerald-400 text-emerald-300 shadow-emerald-500/40'
          }`}
        >
          {coin.five ? <FiveCreditsIcon className="w-full h-full" /> : <CreditIcon className="w-full h-full" />}
        </div>
      ))}

      {/* 4. Floating Bad Publicity Newspaper & Advancement Token Hops */}
      {measuredHops.map(({ hop, fw, fx, fy, mx, my, tx, ty }) => {
        const isBadPub = hop.kind === 'badpub';
        if (isBadPub) return <BadPubGather key={hop.id} hop={hop} fw={fw} fcx={fx + 14} fcy={fy + 14} tcx={tx + 14} tcy={ty + 14} />;
        return (
          <div
            key={hop.id}
            data-testid={`token-hop-${hop.kind}`}
            aria-hidden="true"
            style={{
              ['--fx' as string]: `${fx}px`,
              ['--fy' as string]: `${fy}px`,
              ['--mx' as string]: `${mx}px`,
              ['--my' as string]: `${my}px`,
              ['--tx' as string]: `${tx}px`,
              ['--ty' as string]: `${ty}px`,
            }}
            className={`fx-token-hop pointer-events-none absolute top-0 left-0 rounded-full flex items-center justify-center shadow-xl ${
              isBadPub
                ? 'w-7 h-7 p-1 bg-amber-950/95 border border-amber-400 text-amber-300'
                : 'w-5 h-5 bg-amber-400 text-slate-950 font-mono font-extrabold text-[10px]'
            }`}
          >
            {isBadPub ? <BadPublicityIcon className="w-full h-full" /> : '▲'}
          </div>
        );
      })}

      {/* 5. Turn 0 Mulligan Sweep Cards */}
      {measuredMulligan.map(card => {
        const def = card.cardCode ? getCardDefinition(card.cardCode) : null;
        return (
          <div
            key={card.key}
            data-testid="mulligan-flight-card"
            data-mulligan-phase={card.phase}
            aria-hidden="true"
            style={{
              width: `${card.w}px`,
              height: `${card.h}px`,
              ['--fx' as string]: `${card.fx}px`,
              ['--fy' as string]: `${card.fy}px`,
              ['--tx' as string]: `${card.tx}px`,
              ['--ty' as string]: `${card.ty}px`,
              ['--r0' as string]: `${card.rot}deg`,
              animationDelay: `${card.delayMs}ms`,
            }}
            className={`${card.phase === 'out' ? 'fx-mulligan-out' : 'fx-mulligan-in'} pointer-events-none absolute top-0 left-0 overflow-hidden rounded-[3px] border shadow-xl ${
              card.side === 'corp' ? 'border-sky-400/80 bg-slate-900' : 'border-pink-400/80 bg-slate-900'
            }`}
          >
            {def && card.cardCode ? (
              <>
                <CardArtImage
                  src={getCardImageUrl(card.cardCode)}
                  alt={def.title}
                  def={def}
                  compact
                  loading="eager"
                  className="w-full h-full object-cover"
                />
                <img
                  src={getCardBackUrl(card.side)}
                  alt=""
                  style={{ animationDelay: `${card.delayMs}ms` }}
                  className={`${card.phase === 'out' ? 'fx-mulligan-back-in' : 'fx-mulligan-back-out'} absolute inset-0 w-full h-full object-cover`}
                />
              </>
            ) : (
              <img src={getCardBackUrl(card.side)} alt="" className="w-full h-full object-cover" />
            )}
          </div>
        );
      })}

      {/* 7. Tabletop Card Flights */}
      {measuredFlights.map(({ flight, w, h, fx, fy, mx, my, tx, ty, rot }) => {
        const isPlay = flight.kind === 'play';
        const isScore = flight.kind === 'score';
        const isStagedTrash = flight.kind === 'trash' && Boolean(flight.staged);
        const isTrash = flight.kind === 'trash' && !flight.staged;
        const isReturn = flight.kind === 'return';
        const isCorp = flight.side === 'corp';
        const animClass = isPlay
          ? 'fx-card-play'
          : isScore
            ? 'fx-card-score'
            : isStagedTrash
              ? 'fx-trash-staged'
              : isTrash
                ? 'fx-card-trash'
                : isReturn
                  ? 'fx-card-return'
                  : 'fx-card-fly';

        const isLockdownPlay = isPlay && flight.badge === 'Lockdown';
        const style = {
          width: `${w}px`,
          height: `${h}px`,
          ['--fx' as string]: `${fx}px`,
          ['--fy' as string]: `${fy}px`,
          ['--mx' as string]: `${mx}px`,
          ['--my' as string]: `${my}px`,
          ['--tx' as string]: `${tx}px`,
          ['--ty' as string]: `${ty}px`,
          ['--r0' as string]: flight.kind === 'draw' ? '-5deg' : '4deg',
          ['--rot' as string]: `${rot}deg`,
          ['--rot2' as string]: `${rot * 1.6}deg`,
          ['--glow' as string]: isLockdownPlay
            ? 'rgba(251, 191, 36, 0.62)'
            : isCorp
              ? 'rgba(56, 189, 248, 0.58)'
              : 'rgba(244, 114, 182, 0.6)',
          animationDelay: flight.delayMs ? `${flight.delayMs}ms` : undefined,
        } as React.CSSProperties;

        if (isPlay && flight.cardCode) {
          const def = getCardDefinition(flight.cardCode);
          return (
            <button
              key={flight.id}
              type="button"
              data-testid="card-flight-play"
              data-stage-lane={flight.stageLane ?? 0}
              onClick={() => flight.cardCode && inspectByCode(`flight-${flight.id}`, flight.cardCode)}
              title={`Inspect ${def.title}`}
              style={style}
              className={`${animClass} z-[35] pointer-events-auto cursor-pointer absolute top-0 left-0 overflow-hidden border-2 shadow-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                isLockdownPlay
                  ? 'rounded-[8px] border-amber-400/95 bg-[#161108]'
                  : isCorp
                    ? 'rounded-[8px] border-sky-400/90 bg-[#0b1526]'
                    : 'rounded-[4px] border-pink-400/90 bg-[#180812]'
              }`}
            >
              <CardArtImage
                src={getCardImageUrl(flight.cardCode)}
                alt={def.title}
                def={def}
                loading="eager"
                className="w-full h-full object-cover"
              />
              <div
                className={`absolute inset-x-0 bottom-0 px-1.5 py-1 bg-black/85 border-t flex items-center justify-between gap-1 ${
                  isLockdownPlay ? 'border-amber-400/50' : isCorp ? 'border-sky-400/40' : 'border-pink-400/40'
                }`}
              >
                <span
                  className={`inline-flex items-center gap-0.5 text-[9px] font-bold uppercase tracking-wider shrink-0 ${
                    isLockdownPlay
                      ? 'text-amber-300 font-mono'
                      : isCorp
                        ? 'text-sky-300 font-corp'
                        : 'text-pink-300 font-mono'
                  }`}
                >
                  {isLockdownPlay && <Lock className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />}
                  {isLockdownPlay ? 'Lockdown' : isCorp ? 'Corp' : 'Runner'}
                </span>
                <span className="text-[10px] font-bold text-slate-100 truncate">{flight.title ?? def.title}</span>
              </div>
            </button>
          );
        }

        if (isScore && flight.cardCode) {
          const def = getCardDefinition(flight.cardCode);
          return (
            <div
              key={flight.id}
              data-testid="card-flight-score"
              data-stage-lane={flight.stageLane ?? 0}
              aria-hidden="true"
              style={style}
              className={`${animClass} z-[36] pointer-events-none absolute top-0 left-0 overflow-hidden border-2 shadow-2xl ${
                isCorp
                  ? 'rounded-[8px] border-cyan-400 bg-[#0b1829]'
                  : 'rounded-[4px] border-pink-400 bg-[#1f0816]'
              }`}
            >
              <CardArtImage
                src={getCardImageUrl(flight.cardCode)}
                alt={def.title}
                def={def}
                loading="eager"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-x-0 top-1.5 flex justify-center">
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-[2px] border text-[10px] font-cyber font-bold uppercase tracking-wider shadow-lg ${
                    isCorp
                      ? 'bg-cyan-500/95 text-slate-950 border-cyan-100'
                      : 'bg-cyber-neonPink/95 text-white border-pink-200'
                  }`}
                >
                  <AgendaDiamondIcon className="w-3 h-3" />
                  {flight.badge ?? (isCorp ? 'Scored' : 'Stolen')}
                </span>
              </div>
              {flight.points !== undefined && (
                <div className="absolute inset-x-0 bottom-1.5 flex justify-center">
                  <span className="px-2 py-0.5 rounded bg-amber-400 text-slate-950 text-[11px] font-mono font-extrabold shadow-lg">
                    +{flight.points} PTS
                  </span>
                </div>
              )}
            </div>
          );
        }

        if (isStagedTrash) {
          const def = flight.cardCode ? getCardDefinition(flight.cardCode) : null;
          return (
            <div
              key={flight.id}
              data-testid="card-flight-trash-staged"
              data-stage-lane={flight.stageLane ?? 0}
              aria-hidden="true"
              style={style}
              className={`${animClass} z-[34] pointer-events-none absolute top-0 left-0 overflow-hidden border-2 shadow-2xl ${
                isCorp
                  ? 'rounded-[7px] border-rose-400/85 bg-[#120b12]'
                  : 'rounded-[4px] border-rose-400/85 bg-[#160910]'
              }`}
            >
              {def && flight.cardCode ? (
                <CardArtImage
                  src={getCardImageUrl(flight.cardCode)}
                  alt={def.title}
                  def={def}
                  loading="eager"
                  className="w-full h-full object-cover"
                />
              ) : (
                <img src={getCardBackUrl(flight.side)} alt="" className="w-full h-full object-cover" />
              )}
              <div className="fx-trash-stamp absolute left-1/2 top-1/2 px-2.5 py-0.5 rounded-[2px] border-2 border-rose-200 bg-rose-700/95 text-white font-cyber font-bold uppercase tracking-[0.18em] text-xs shadow-xl whitespace-nowrap">
                TRASHED
              </div>
            </div>
          );
        }

        return (
          <div
            key={flight.id}
            data-testid={`card-flight-${flight.kind}`}
            aria-hidden="true"
            style={style}
            className={`${animClass} pointer-events-none absolute top-0 left-0 overflow-hidden rounded-[3px] border shadow-xl ${
              isTrash
                ? 'border-rose-400/85 bg-rose-950/90'
                : isReturn
                  ? 'border-amber-400/80 bg-slate-900'
                  : isCorp
                    ? 'border-sky-400/75 bg-slate-900'
                    : 'border-pink-400/75 bg-slate-900'
            }`}
          >
            {flight.cardCode ? (
              <CardArtImage
                src={getCardImageUrl(flight.cardCode)}
                alt={getCardDefinition(flight.cardCode).title}
                def={getCardDefinition(flight.cardCode)}
                compact
                loading="eager"
                className="w-full h-full object-cover"
              />
            ) : (
              <img src={getCardBackUrl(flight.side)} alt="" className="w-full h-full object-cover" />
            )}
            {(isTrash || isReturn) && flight.badge && (
              <div
                className={`absolute inset-x-0 bottom-0 text-[8px] font-mono font-bold uppercase tracking-wider text-center py-px ${
                  isTrash ? 'bg-rose-950/90 text-rose-200' : 'bg-slate-950/90 text-amber-200'
                }`}
              >
                {flight.badge}
              </div>
            )}
          </div>
        );
      })}

      {/* 8. Chainlink Host & Target Tether Midpoint Badge */}
      {measuredHostTethers.map(({ tether, mx, my }) => {
        const isTarget = tether.kind === 'target';
        const isAttach = tether.kind === 'attach';
        return (
          <div
            key={`host-chip-${tether.id}`}
            data-testid="host-tether-chip"
            data-host-kind={tether.kind}
            aria-hidden="true"
            style={{ left: `${mx}px`, top: `${my}px` }}
            className={`${
              isAttach || isTarget ? 'fx-host-link-chip' : 'fx-host-unlink-chip'
            } pointer-events-none absolute z-30 inline-flex items-center gap-1 rounded-full border bg-[#0b1116]/95 px-2 py-0.5 text-[10px] font-mono font-bold uppercase tracking-wider whitespace-nowrap ${
              isTarget
                ? 'border-amber-400 text-amber-200 shadow-[0_0_16px_rgba(245,158,11,0.5)]'
                : 'border-pink-400 text-pink-200 shadow-[0_0_16px_rgba(255,61,104,0.5)]'
            }`}
          >
            {isTarget ? (
              <Crosshair className="w-3 h-3 text-amber-400 shrink-0" />
            ) : (
              <Link2 className="w-3 h-3 text-pink-400 shrink-0" />
            )}
            <span>{isTarget ? 'Targeted' : isAttach ? 'Linked' : 'Unlinked'}</span>
          </div>
        );
      })}

      {/* 9. Installed Ice / Root Swaps & Relocations */}
      {measuredMoves.map(({ move, w, h, fx, fy, mx, my, tx, ty }) => {
        const isIce = move.location === 'ice';
        const def = move.cardCode ? getCardDefinition(move.cardCode) : null;
        return (
          <div
            key={`move-${move.id}`}
            data-testid="card-move-fx"
            data-move-location={move.location}
            aria-hidden="true"
            style={{
              width: `${w}px`,
              height: `${h}px`,
              ['--fx' as string]: `${fx}px`,
              ['--fy' as string]: `${fy}px`,
              ['--mx' as string]: `${mx}px`,
              ['--my' as string]: `${my}px`,
              ['--tx' as string]: `${tx}px`,
              ['--ty' as string]: `${ty}px`,
            }}
            className="fx-card-move pointer-events-none absolute top-0 left-0 overflow-hidden rounded-[3px] border-2 border-cyan-400/90 bg-slate-950 shadow-[0_0_20px_rgba(0,232,255,0.4)]"
          >
            {isIce ? (
              <div
                className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rotate-90 overflow-hidden"
                style={{ width: `${h}px`, height: `${w}px` }}
              >
                {def && move.cardCode ? (
                  <CardArtImage
                    src={getCardImageUrl(move.cardCode)}
                    alt={def.title}
                    def={def}
                    compact
                    loading="eager"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <img src={getCardBackUrl('corp')} alt="" className="w-full h-full object-cover" />
                )}
              </div>
            ) : def && move.cardCode ? (
              <CardArtImage
                src={getCardImageUrl(move.cardCode)}
                alt={def.title}
                def={def}
                compact
                loading="eager"
                className="w-full h-full object-cover"
              />
            ) : (
              <img src={getCardBackUrl('corp')} alt="" className="w-full h-full object-cover" />
            )}
          </div>
        );
      })}

      {/* 10. In-Place & Search Card Reveals */}
      {measuredReveals.map(({ reveal, x, y, cardW, cardH }) => {
        const isCorp = reveal.side === 'corp';
        return (
          <div
            key={`reveal-${reveal.id}`}
            data-testid="card-reveal-fx"
            data-reveal-side={reveal.side}
            style={{ left: `${x}px`, top: `${y}px` }}
            className="fx-card-reveal pointer-events-none absolute z-30 flex items-center gap-2"
          >
            {reveal.cards.map((c, idx) => {
              const def = getCardDefinition(c.code);
              return (
                <button
                  key={`${reveal.id}-${c.code}-${idx}`}
                  type="button"
                  onClick={() => inspectByCode(`reveal-${reveal.id}-${idx}`, c.code)}
                  title={`Inspect ${def.title}`}
                  style={{ width: `${cardW}px`, height: `${cardH}px` }}
                  className={`pointer-events-auto cursor-pointer relative overflow-hidden border-2 shadow-2xl text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${
                    isCorp
                      ? 'rounded-[7px] border-cyan-400/95 bg-[#09131c] shadow-[0_12px_32px_rgba(0,0,0,0.8),0_0_18px_rgba(0,232,255,0.4)]'
                      : 'rounded-[4px] border-pink-400/95 bg-[#180812] shadow-[0_12px_32px_rgba(0,0,0,0.8),0_0_18px_rgba(255,61,104,0.4)]'
                  }`}
                >
                  <CardArtImage
                    src={getCardImageUrl(c.code)}
                    alt={def.title}
                    def={def}
                    loading="eager"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-0 top-1 flex justify-center">
                    <span
                      className={`px-1.5 py-px rounded-[2px] border text-[9px] font-mono font-bold uppercase tracking-wider shadow ${
                        isCorp
                          ? 'bg-cyan-950/95 border-cyan-400 text-cyan-200'
                          : 'bg-pink-950/95 border-pink-400 text-pink-200'
                      }`}
                    >
                      Revealed
                    </span>
                  </div>
                  <div
                    className={`absolute inset-x-0 bottom-0 px-1.5 py-0.5 bg-black/85 border-t ${
                      isCorp ? 'border-cyan-400/40' : 'border-pink-400/40'
                    }`}
                  >
                    <span className="block text-[10px] font-bold text-slate-100 truncate">{def.title}</span>
                  </div>
                </button>
              );
            })}
          </div>
        );
      })}

      {/* 11. Double-Faced Identity Flip: in-place double expanding halo + mid-flip glint + floating subtitle tag */}
      {measuredFlips.map(({ flip, rect, boxW }) => {
        const ringTone = flip.flipped
          ? 'fx-id-flip-tone-violet'
          : flip.side === 'corp'
            ? 'fx-id-flip-tone-corp'
            : 'fx-id-flip-tone-runner';
        const tagTone = flip.flipped
          ? 'bg-[#120b24]/95 border-violet-400/90 text-violet-200 shadow-[0_0_16px_rgba(192,132,252,0.45)]'
          : flip.side === 'corp'
            ? 'bg-[#071620]/95 border-cyan-400/90 text-cyan-200 shadow-[0_0_16px_rgba(34,211,238,0.45)]'
            : 'bg-[#1c0813]/95 border-pink-400/90 text-pink-200 shadow-[0_0_16px_rgba(244,114,182,0.45)]';
        const showBelow = rect.top < 32;
        const tagTop = showBelow ? rect.top + rect.height + 6 : rect.top - 26;
        const tagLeft = Math.max(6, Math.min(rect.left, boxW - 210));
        return (
          <React.Fragment key={`id-flip-${flip.side}-${flip.id}`}>
            <div
              data-testid={`identity-flip-halo-${flip.side}`}
              aria-hidden="true"
              style={{ left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` }}
              className="pointer-events-none absolute z-30"
            >
              <span className={`pointer-events-none absolute inset-0 rounded-[4px] bg-white/75 fx-id-flip-flash`} />
              <span className={`pointer-events-none absolute inset-0 rounded-[4px] fx-id-flip-ring-1 ${ringTone}`} />
              <span className={`pointer-events-none absolute inset-0 rounded-[4px] fx-id-flip-ring-2 ${ringTone}`} />
            </div>
            <div
              data-testid={`identity-flip-tag-${flip.side}`}
              aria-hidden="true"
              style={{ left: `${tagLeft}px`, top: `${tagTop}px` }}
              className={`fx-id-flip-tag pointer-events-none absolute z-40 whitespace-nowrap px-2 py-0.5 rounded-[2px] border font-mono text-[11px] font-bold tracking-wide ${tagTone}`}
            >
              ⇄ {flip.subtitle}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
};
