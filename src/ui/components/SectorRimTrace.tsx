import React, { useEffect, useRef } from 'react';
import { SideCode } from '../../core/types/card';
import { shouldReduceMotion } from '../animations';

/**
 * Shared SVG geometry for the Corp Obsidian Glass unified shell (Smooth S-Curve tab merged
 * seamlessly into the 12px rounded chassis) and its matching top-rim turn-shift trace.
 */
export function buildCorpScurvePaths(w: number, h: number, tw: number, th: number): { topRim: string; fullPath: string } {
  const r = 12;
  const tr = 11;
  const rightX = Math.max(tw + r + 8, w - 0.5);
  const botY = Math.max(th + r * 2 + 4, h - 0.5);
  const topY = 0.5;
  const deckY = th + 0.5;
  const slopeW = 30;
  const startSlopeX = Math.max(tr + 4, tw - 2);
  const endSlopeX = Math.min(rightX - r - 8, startSlopeX + slopeW);
  const midX = (startSlopeX + endSlopeX) / 2;

  const topRim = [
    `M 0.5,${deckY + 12}`,
    `L 0.5,${tr}`,
    `A ${tr},${tr} 0 0 1 ${tr},${topY}`,
    `L ${startSlopeX},${topY}`,
    `C ${midX + 2},${topY} ${midX - 2},${deckY} ${endSlopeX},${deckY}`,
    `L ${rightX - r},${deckY}`,
    `A ${r},${r} 0 0 1 ${rightX},${deckY + r}`,
  ].join(' ');

  const fullPath = [
    topRim,
    `L ${rightX},${botY - r}`,
    `A ${r},${r} 0 0 1 ${rightX - r},${botY}`,
    `L ${r},${botY}`,
    `A ${r},${r} 0 0 1 0.5,${botY - r}`,
    'Z',
  ].join(' ');

  return { topRim, fullPath };
}

interface SectorRimTraceProps {
  side: SideCode;
  isActive: boolean;
  tabRef: React.RefObject<HTMLDivElement | null>;
  chassisRef: React.RefObject<HTMLElement | null>;
}

export const SectorRimTrace: React.FC<SectorRimTraceProps> = React.memo(({ side, isActive, tabRef, chassisRef }) => {
  const pathRef = useRef<SVGPathElement>(null);
  const prevActiveRef = useRef(isActive);

  useEffect(() => {
    const justActivated = isActive && !prevActiveRef.current;
    prevActiveRef.current = isActive;

    if (!justActivated) return;
    if (shouldReduceMotion()) return;

    const tab = tabRef.current;
    const chassis = chassisRef.current;
    const path = pathRef.current;
    if (!tab || !chassis || !path) return;

    const w = chassis.offsetWidth;
    const h = chassis.offsetHeight + tab.offsetHeight;
    const tw = tab.offsetWidth;
    const th = tab.offsetHeight;

    // Corp glides over the Smooth S-Curve bump; Runner snaps around the sharp 90° terminal notch
    const d =
      side === 'corp'
        ? buildCorpScurvePaths(w, h, tw, th).topRim
        : `M 0,${th} L 0,0.5 L ${tw - 0.5},0.5 L ${tw - 0.5},${th - 0.5} L ${w},${th - 0.5}`;
    path.setAttribute('d', d);

    const totalLen = path.getTotalLength();
    const pulseLen = Math.min(220, Math.floor(totalLen * 0.38));

    path.style.opacity = '1';
    path.style.strokeDasharray = `${pulseLen} ${totalLen * 2}`;
    path.style.strokeDashoffset = `${pulseLen}`;
    path.style.transition = 'none';

    // Force layout reflow
    void path.getBoundingClientRect();

    const durationMs = side === 'corp' ? 560 : 520;
    path.style.transition = `stroke-dashoffset ${durationMs}ms cubic-bezier(0.16, 1, 0.3, 1), opacity ${durationMs * 0.35}ms linear ${durationMs * 0.65}ms`;
    path.style.strokeDashoffset = `${-totalLen}`;
    path.style.opacity = '0';

    const timer = setTimeout(() => {
      path.style.transition = 'none';
      path.style.opacity = '0';
    }, durationMs + 50);

    return () => clearTimeout(timer);
  }, [isActive, side, tabRef, chassisRef]);

  const dropShadowColor = side === 'corp' ? '#38bdf8' : '#ff0055';

  return (
    <svg className="absolute inset-0 w-full h-full pointer-events-none z-30 overflow-visible" aria-hidden="true">
      <path
        ref={pathRef}
        fill="none"
        stroke="#ffffff"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{
          opacity: 0,
          filter: `drop-shadow(0 0 6px ${dropShadowColor}) drop-shadow(0 0 14px ${dropShadowColor})`,
        }}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
});
