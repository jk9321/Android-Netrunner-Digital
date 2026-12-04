import React, { useEffect, useLayoutEffect, useState } from 'react';
import { type SideCode, getCardDefinition } from '../../core';
import { getCardBackUrl, getCardImageUrl } from '../../data/cards';
import { shouldReduceMotion } from '../animations';
import { CardArtImage } from './CardArtImage';
import { Credits, SubroutineIcon, renderSymbols } from './CreditIcon';
import {
  type CardFlightAnchor,
  type CardFlightEvent,
  type StatCalloutSlot,
  type StatCalloutTone,
  useCardFlights,
  useRunInitiated,
  useRunRedirect,
  useStatCallout,
  useSubroutineToasts,
} from '../tableFx';

const useIsoLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

const RUNNER_TONE: Record<StatCalloutTone, string> = {
  damage: 'border-l-rose-400 text-rose-200',
  core: 'border-l-violet-400 text-violet-200',
  tag: 'border-l-amber-400 text-amber-200',
  badpub: 'border-l-amber-400 text-amber-200',
  'credit-up': 'border-l-emerald-400 text-emerald-200',
  'credit-down': 'border-l-amber-300/80 text-amber-200/90',
  draw: 'border-l-cyan-400 text-cyan-200',
  score: 'border-l-amber-400 text-amber-200',
};

const CORP_TONE: Record<StatCalloutTone, { frame: string; dot: string }> = {
  damage: { frame: 'border-rose-400/50 text-rose-200', dot: 'bg-rose-400 shadow-[0_0_6px_rgba(251,113,133,0.8)]' },
  core: { frame: 'border-violet-400/50 text-violet-200', dot: 'bg-violet-400 shadow-[0_0_6px_rgba(167,139,250,0.8)]' },
  tag: { frame: 'border-amber-400/50 text-amber-200', dot: 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)]' },
  badpub: { frame: 'border-amber-400/55 text-amber-200', dot: 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.8)]' },
  'credit-up': { frame: 'border-emerald-400/45 text-emerald-200', dot: 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]' },
  'credit-down': { frame: 'border-sky-300/35 text-slate-200', dot: 'bg-amber-300 shadow-[0_0_5px_rgba(252,211,77,0.7)]' },
  draw: { frame: 'border-sky-400/50 text-sky-200', dot: 'bg-sky-400 shadow-[0_0_6px_rgba(56,189,248,0.8)]' },
  score: { frame: 'border-amber-400/60 text-amber-200', dot: 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.85)]' },
};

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
  const content = isCredit ? <Credits amount={callout.label} /> : <span>{callout.label}</span>;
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
        className={`fx-hud-tag pointer-events-none select-none ${posClass} inline-flex items-center gap-1 rounded-full bg-[#0d1829]/95 border backdrop-blur-sm px-2 py-[3px] text-[10.5px] leading-none font-corp font-semibold whitespace-nowrap shadow-lg ${tone.frame} ${className}`}
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tone.dot}`} aria-hidden="true" />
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

/** Non-blocking corner stack announcing unbroken subroutines that fired during an encounter. */
export const SubroutineToastStack: React.FC = () => {
  const toasts = useSubroutineToasts();
  if (toasts.length === 0) return null;

  return (
    <div
      data-testid="subroutine-toast-stack"
      className="fixed top-[calc(env(safe-area-inset-top)+3.25rem)] right-3 z-[64] pointer-events-none flex flex-col gap-1.5 max-w-[18.5rem]"
      aria-live="polite"
    >
      {toasts.map(toast => (
        <div
          key={toast.id}
          data-testid="subroutine-toast"
          role="status"
          className="fx-sub-toast rounded-[3px] bg-[#0a0f18]/95 border border-rose-500/45 border-l-2 border-l-rose-400 px-2.5 py-1.5 shadow-xl backdrop-blur-md"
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

interface BeamGeometry {
  id: number;
  x1: number;
  y1: number;
  cx: number;
  cy: number;
  x2: number;
  y2: number;
}

/**
 * Curved SVG redirect arc rendered over CorpBoard when a run redirects from one server
 * to another (e.g., Maintenance Access Archives → HQ, Baker). Zero pointer interference.
 */
export const RedirectBeamOverlay: React.FC<{
  containerRef: React.RefObject<HTMLElement | null>;
}> = ({ containerRef }) => {
  const redirect = useRunRedirect();
  const [beam, setBeam] = useState<BeamGeometry | null>(null);

  useIsoLayoutEffect(() => {
    if (!redirect || shouldReduceMotion()) {
      setBeam(null);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const fromEl = container.querySelector<HTMLElement>(`[data-server-id="${CSS.escape ? CSS.escape(redirect.fromServer) : redirect.fromServer}"]`);
    const toEl = container.querySelector<HTMLElement>(`[data-server-id="${CSS.escape ? CSS.escape(redirect.toServer) : redirect.toServer}"]`);
    if (!fromEl || !toEl) {
      setBeam(null);
      return;
    }
    const box = container.getBoundingClientRect();
    const r1 = fromEl.getBoundingClientRect();
    const r2 = toEl.getBoundingClientRect();
    if (box.width === 0 || r1.width === 0 || r2.width === 0) {
      setBeam(null);
      return;
    }
    // Connect the left-edge trace rail of the source server to the left-edge trace rail of the destination server
    const x1 = r1.left - box.left + 4;
    const y1 = r1.top - box.top + Math.min(r1.height * 0.45, 76);
    const x2 = r2.left - box.left + 4;
    const y2 = r2.top - box.top + Math.min(r2.height * 0.45, 76);
    const dist = Math.hypot(x2 - x1, y2 - y1);
    const lift = Math.min(54, Math.max(22, dist * 0.24));
    const cx = (x1 + x2) / 2;
    const cy = Math.min(y1, y2) - lift;
    setBeam({ id: redirect.id, x1, y1, cx, cy, x2, y2 });
  }, [redirect, containerRef]);

  if (!beam) return null;
  const d = `M ${beam.x1} ${beam.y1} Q ${beam.cx} ${beam.cy} ${beam.x2} ${beam.y2}`;

  return (
    <svg
      key={beam.id}
      data-testid="redirect-beam-overlay"
      className="pointer-events-none absolute inset-0 w-full h-full z-30 overflow-visible"
      aria-hidden="true"
    >
      <path
        d={d}
        fill="none"
        stroke="rgba(236, 72, 153, 0.25)"
        strokeWidth={6}
        strokeLinecap="round"
        className="fx-redirect-beam-glow"
      />
      <path
        d={d}
        fill="none"
        stroke="#f472b6"
        strokeWidth={2.25}
        strokeLinecap="round"
        pathLength={100}
        className="fx-redirect-beam"
      />
      <circle cx={beam.x2} cy={beam.y2} r={4} fill="#f472b6" className="fx-redirect-dot" />
    </svg>
  );
};

interface ConduitGeometry {
  id: number;
  d: string;
  x2: number;
  y2: number;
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

function escapeAttr(val: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(val) : val;
}

function findAnchorEl(container: HTMLElement, anchor: CardFlightAnchor): HTMLElement | null {
  if (anchor.startsWith('server:')) {
    const id = anchor.slice('server:'.length);
    return container.querySelector<HTMLElement>(`[data-server-id="${escapeAttr(id)}"]`);
  }
  if (anchor.startsWith('rig-')) {
    const bucket = anchor.slice('rig-'.length);
    return (
      container.querySelector<HTMLElement>(`[data-rig-bucket="${escapeAttr(bucket)}"]`) ??
      container.querySelector<HTMLElement>('#runner-board')
    );
  }
  return container.querySelector<HTMLElement>(`[data-testid="${escapeAttr(anchor)}"]`);
}

interface MeasuredFlight {
  flight: CardFlightEvent;
  fx: number;
  fy: number;
  mx: number;
  my: number;
  tx: number;
  ty: number;
  rot: number;
}

/**
 * Full-tabletop FX layer spanning both Corp and Runner boards inside `<main>`:
 * 1. Circuit Conduit Run Jack-In beam (Runner Identity -> Centerline -> Target Server left rail)
 * 2. Viewer-safe Card Flights (Draw, Install, Trash/Discard, and Played Operation/Event spotlight arcs)
 */
export const TabletopFxStage: React.FC<{
  containerRef: React.RefObject<HTMLElement | null>;
}> = ({ containerRef }) => {
  const runInit = useRunInitiated();
  const flights = useCardFlights();
  const [conduit, setConduit] = useState<ConduitGeometry | null>(null);
  const [measuredFlights, setMeasuredFlights] = useState<MeasuredFlight[]>([]);

  useIsoLayoutEffect(() => {
    if (!runInit || shouldReduceMotion()) {
      setConduit(null);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const srvEl = container.querySelector<HTMLElement>(`[data-server-id="${escapeAttr(runInit.serverId)}"]`);
    const originEl =
      container.querySelector<HTMLElement>('[data-testid="runner-identity"]') ??
      container.querySelector<HTMLElement>('#runner-board');
    if (!srvEl || !originEl) {
      setConduit(null);
      return;
    }
    const box = container.getBoundingClientRect();
    const oRect = originEl.getBoundingClientRect();
    const sRect = srvEl.getBoundingClientRect();
    if (box.width === 0 || oRect.width === 0 || sRect.width === 0) {
      setConduit(null);
      return;
    }
    const centerEl = container.querySelector<HTMLElement>('[data-testid="centerline-hud"]');
    const runnerOnBottom = oRect.top > sRect.top;
    const x1 = oRect.left - box.left + oRect.width * 0.5;
    const y1 = runnerOnBottom ? oRect.top - box.top + 4 : oRect.bottom - box.top - 4;
    const x2 = sRect.left - box.left + 4;
    const y2 = runnerOnBottom ? sRect.bottom - box.top - 22 : sRect.top - box.top + 22;
    const cyMid = centerEl
      ? centerEl.getBoundingClientRect().top - box.top + centerEl.getBoundingClientRect().height * 0.5
      : (y1 + y2) * 0.5;

    setConduit({
      id: runInit.id,
      d: buildCircuitConduitPath(x1, y1, x2, y2, cyMid),
      x2,
      y2,
    });
  }, [runInit, containerRef]);

  useIsoLayoutEffect(() => {
    if (flights.length === 0 || shouldReduceMotion()) {
      setMeasuredFlights([]);
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) {
      setMeasuredFlights([]);
      return;
    }
    const centerEl = container.querySelector<HTMLElement>('[data-testid="centerline-hud"]');
    const centerY = centerEl
      ? centerEl.getBoundingClientRect().top - box.top + centerEl.getBoundingClientRect().height * 0.5
      : box.height * 0.5;

    const nextMeasured: MeasuredFlight[] = [];
    for (const flight of flights) {
      const fromEl = findAnchorEl(container, flight.from);
      const toEl = findAnchorEl(container, flight.to);
      if (!fromEl || !toEl) continue;
      const f = fromEl.getBoundingClientRect();
      const t = toEl.getBoundingClientRect();
      if (f.width === 0 || t.width === 0) continue;
      const isPlay = flight.kind === 'play';
      const w = isPlay ? 78 : 48;
      const h = isPlay ? 108 : 66;
      const fx = f.left - box.left + f.width * 0.5 - w * 0.5;
      const fy = f.top - box.top + f.height * 0.5 - h * 0.5;
      const tx = t.left - box.left + t.width * 0.5 - w * 0.5;
      const ty = t.top - box.top + t.height * 0.5 - h * 0.5;
      const mx = isPlay ? box.width * 0.5 - w * 0.5 : (fx + tx) * 0.5;
      const my = isPlay ? centerY - h * 0.5 : Math.min(fy, ty) - 14;
      nextMeasured.push({
        flight,
        fx,
        fy,
        mx,
        my,
        tx,
        ty,
        rot: tx < fx ? -10 : 10,
      });
    }
    setMeasuredFlights(nextMeasured);
  }, [flights, containerRef]);

  if (!conduit && measuredFlights.length === 0) return null;

  return (
    <div
      data-testid="tabletop-fx-stage"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-40 overflow-hidden"
    >
      {conduit && (
        <svg
          key={conduit.id}
          data-testid="run-jackin-conduit"
          className="pointer-events-none absolute inset-0 w-full h-full overflow-visible"
        >
          <path
            d={conduit.d}
            fill="none"
            stroke="rgba(236, 72, 153, 0.28)"
            strokeWidth={6}
            strokeLinecap="round"
            className="fx-conduit-glow"
          />
          <path
            d={conduit.d}
            fill="none"
            stroke="#f472b6"
            strokeWidth={2.5}
            strokeLinecap="round"
            pathLength={100}
            className="fx-conduit-beam"
          />
          <circle
            cx={conduit.x2}
            cy={conduit.y2}
            r={6}
            fill="none"
            stroke="#f472b6"
            strokeWidth={2}
            className="fx-conduit-dock"
          />
        </svg>
      )}

      {measuredFlights.map(({ flight, fx, fy, mx, my, tx, ty, rot }) => {
        const isPlay = flight.kind === 'play';
        const isTrash = flight.kind === 'trash';
        const isCorp = flight.side === 'corp';
        const animClass = isPlay ? 'fx-card-play' : isTrash ? 'fx-card-trash' : 'fx-card-fly';
        const style = {
          ['--fx' as string]: `${fx}px`,
          ['--fy' as string]: `${fy}px`,
          ['--mx' as string]: `${mx}px`,
          ['--my' as string]: `${my}px`,
          ['--tx' as string]: `${tx}px`,
          ['--ty' as string]: `${ty}px`,
          ['--rot' as string]: `${rot}deg`,
          ['--rot2' as string]: `${rot * 1.6}deg`,
          ['--glow' as string]: isCorp ? 'rgba(56, 189, 248, 0.55)' : 'rgba(244, 114, 182, 0.58)',
          animationDelay: flight.delayMs ? `${flight.delayMs}ms` : undefined,
        } as React.CSSProperties;

        if (isPlay && flight.cardCode) {
          const def = getCardDefinition(flight.cardCode);
          return (
            <div
              key={flight.id}
              data-testid="card-flight-play"
              style={style}
              className={`${animClass} absolute top-0 left-0 w-[78px] h-[108px] overflow-hidden border-2 shadow-2xl ${
                isCorp
                  ? 'rounded-[6px] border-sky-400/90 bg-[#0b1526]'
                  : 'rounded-[3px] border-pink-400/90 bg-[#180812]'
              }`}
            >
              <CardArtImage
                src={getCardImageUrl(flight.cardCode)}
                alt={def.title}
                def={def}
                compact
                loading="eager"
                className="w-full h-full object-cover"
              />
              {flight.title && (
                <div className="absolute inset-x-0 bottom-0 px-1 py-0.5 bg-black/85 text-[9px] leading-tight font-mono font-bold text-slate-100 truncate text-center">
                  {flight.title}
                </div>
              )}
            </div>
          );
        }

        return (
          <div
            key={flight.id}
            data-testid={`card-flight-${flight.kind}`}
            style={style}
            className={`${animClass} absolute top-0 left-0 w-[48px] h-[66px] overflow-hidden rounded-[3px] border shadow-xl ${
              isTrash
                ? 'border-rose-400/85 bg-rose-950/90'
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
              <img
                src={getCardBackUrl(flight.side)}
                alt=""
                className="w-full h-full object-cover"
              />
            )}
            {isTrash && flight.badge && (
              <div className="absolute inset-x-0 bottom-0 bg-rose-950/90 text-[8px] font-mono font-bold uppercase tracking-wider text-rose-200 text-center py-px">
                {flight.badge}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
