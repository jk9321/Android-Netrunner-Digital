import React, { useEffect, useLayoutEffect, useState } from 'react';
import type { SideCode } from '../../core';
import { shouldReduceMotion } from '../animations';
import { Credits, SubroutineIcon, renderSymbols } from './CreditIcon';
import {
  type StatCalloutSlot,
  type StatCalloutTone,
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
