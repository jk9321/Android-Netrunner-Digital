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

interface CardSplitRimTraceProps {
  side: SideCode;
  cardId: string;
}

/**
 * Split Rim Trace for passive/triggered board cards: two mirrored white-core neon arcs launch out of the
 * Top Rail center, race down the left and right edges, and converge in a crisp base spark (matching SectorRimTrace).
 * Mount with `key={seq}` so each trigger replays cleanly from frame 0.
 */
export const CardSplitRimTrace: React.FC<CardSplitRimTraceProps> = React.memo(({ side, cardId }) => {
  const svgRef = useRef<SVGSVGElement>(null);
  const rightRef = useRef<SVGPathElement>(null);
  const leftRef = useRef<SVGPathElement>(null);

  useEffect(() => {
    if (shouldReduceMotion()) return;
    const svg = svgRef.current;
    const rightPath = rightRef.current;
    const leftPath = leftRef.current;
    if (!svg || !rightPath || !leftPath) return;

    const parent = svg.parentElement;
    const w = Math.max(24, (parent?.offsetWidth ?? 96) + 2);
    const h = Math.max(24, (parent?.offsetHeight ?? 134) + 2);
    const r = Math.min(side === 'corp' ? 6 : 3, Math.floor(Math.min(w, h) / 4));
    const cx = w / 2;

    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const dRight = [
      `M ${cx},1`,
      `L ${w - r},1`,
      `A ${r - 1},${r - 1} 0 0 1 ${w - 1},${r}`,
      `L ${w - 1},${h - r}`,
      `A ${r - 1},${r - 1} 0 0 1 ${w - r},${h - 1}`,
      `L ${cx},${h - 1}`,
    ].join(' ');
    const dLeft = [
      `M ${cx},1`,
      `L ${r},1`,
      `A ${r - 1},${r - 1} 0 0 0 1,${r}`,
      `L 1,${h - r}`,
      `A ${r - 1},${r - 1} 0 0 0 ${r},${h - 1}`,
      `L ${cx},${h - 1}`,
    ].join(' ');

    rightPath.setAttribute('d', dRight);
    leftPath.setAttribute('d', dLeft);

    const dur = side === 'corp' ? 540 : 500;
    const paths = [rightPath, leftPath];
    for (const path of paths) {
      const totalLen = typeof path.getTotalLength === 'function' ? path.getTotalLength() : w + h;
      const pulseLen = Math.max(16, Math.round(totalLen * 0.44));
      path.style.opacity = '1';
      path.style.strokeDasharray = `${pulseLen} ${totalLen * 2}`;
      path.style.strokeDashoffset = `${pulseLen}`;
      path.style.transition = 'none';
      void path.getBoundingClientRect();
      path.style.transition = `stroke-dashoffset ${dur}ms cubic-bezier(0.18, 1, 0.34, 1), opacity ${Math.round(dur * 0.36)}ms linear ${Math.round(dur * 0.64)}ms`;
      path.style.strokeDashoffset = `${-totalLen}`;
      path.style.opacity = '0';
    }
  }, [side]);

  const glow = side === 'corp' ? '#38bdf8' : '#ff0055';

  return (
    <div
      data-testid={`card-trigger-fx-${cardId}`}
      data-trigger-side={side}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 rounded-[inherit] z-30 overflow-visible"
    >
      <div
        className={`pointer-events-none absolute inset-0 rounded-[inherit] ${
          side === 'corp' ? 'fx-trigger-wash-corp' : 'fx-trigger-wash-runner'
        }`}
      />
      <svg
        ref={svgRef}
        className="pointer-events-none absolute -inset-[1px] w-[calc(100%+2px)] h-[calc(100%+2px)] overflow-visible"
      >
        <path
          ref={rightRef}
          fill="none"
          stroke="#ffffff"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{
            opacity: 0,
            filter: `drop-shadow(0 0 5px ${glow}) drop-shadow(0 0 11px ${glow})`,
          }}
          vectorEffect="non-scaling-stroke"
        />
        <path
          ref={leftRef}
          fill="none"
          stroke="#ffffff"
          strokeWidth="2.3"
          strokeLinecap="round"
          strokeLinejoin="round"
          style={{
            opacity: 0,
            filter: `drop-shadow(0 0 5px ${glow}) drop-shadow(0 0 11px ${glow})`,
          }}
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div
        className={`pointer-events-none absolute -bottom-[3px] left-1/2 w-3 h-[5px] rounded-full ${
          side === 'corp' ? 'fx-trigger-spark-corp' : 'fx-trigger-spark-runner'
        }`}
      />
    </div>
  );
});

