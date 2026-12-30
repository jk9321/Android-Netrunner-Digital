import React, { useEffect, useRef, useState } from 'react';
import { GameState, getCardDefinition } from '../../core';
import { shouldReduceMotion } from '../animations';
import { CardSplitRimTrace } from '../components/SectorRimTrace';
import {
  type CardFlightAnchor,
  type CardFlightEvent,
  useCardCharged,
  useCardFlights,
  useCardTriggered,
  useCounterDeltas,
  useDamageHits,
} from '../tableFx';

interface Point {
  x: number;
  y: number;
}

interface MeasuredMobileFlight {
  flight: CardFlightEvent;
  w: number;
  h: number;
  fx: number;
  fy: number;
  mx: number;
  my: number;
  tx: number;
  ty: number;
  fromPt: Point;
  toPt: Point;
  staged: boolean;
  faceDown: boolean;
  label: string;
  badge: string;
  tone: 'runner' | 'corp' | 'trash' | 'bounce' | 'score';
}

function escapeAttr(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function centerOf(el: HTMLElement, box: DOMRect): Point | null {
  const r = el.getBoundingClientRect();
  if (r.width <= 0 && r.height <= 0) return null;
  return {
    x: r.left - box.left + r.width / 2,
    y: r.top - box.top + r.height / 2,
  };
}

function resolveMobileAnchor(
  container: HTMLElement,
  box: DOMRect,
  anchor: CardFlightAnchor,
  cachedCards: Map<string, Point>,
  cachedServers: Map<string, Point>,
): Point | null {
  if (anchor === 'centerline') {
    return { x: box.width * 0.5, y: box.height * 0.44 };
  }
  if (anchor === 'score-corp') {
    const el = container.querySelector<HTMLElement>('[data-testid="header-corp-score"]');
    return el ? centerOf(el, box) : null;
  }
  if (anchor === 'score-runner') {
    const el = container.querySelector<HTMLElement>('[data-testid="header-runner-score"]');
    return el ? centerOf(el, box) : null;
  }
  if (anchor === 'pile-rd') {
    const el =
      container.querySelector<HTMLElement>('[data-testid="mobile-server-rd"]') ??
      container.querySelector<HTMLElement>('[data-testid="pile-rd"]') ??
      container.querySelector<HTMLElement>('[data-server-id="rd"]');
    return el ? centerOf(el, box) : (cachedServers.get('rd') ?? null);
  }
  if (anchor.startsWith('hand-card:')) {
    const id = anchor.slice('hand-card:'.length);
    const el = container.querySelector<HTMLElement>(`[data-hand-card-id="${escapeAttr(id)}"]`);
    if (el) {
      const pt = centerOf(el, box);
      if (pt) return pt;
    }
    return cachedCards.get(`hand:${id}`) ?? null;
  }
  if (anchor.startsWith('card:')) {
    const id = anchor.slice('card:'.length);
    const el = container.querySelector<HTMLElement>(`[data-card-id="${escapeAttr(id)}"]`);
    if (el) {
      const pt = centerOf(el, box);
      if (pt) return pt;
    }
    return cachedCards.get(id) ?? null;
  }
  if (anchor.startsWith('server:')) {
    const id = anchor.slice('server:'.length);
    const el = container.querySelector<HTMLElement>(`[data-server-id="${escapeAttr(id)}"]`);
    if (el) {
      const pt = centerOf(el, box);
      if (pt) return pt;
    }
    return cachedServers.get(id) ?? null;
  }
  if (anchor.startsWith('rig-')) {
    const bucket = anchor.slice('rig-'.length);
    const el =
      container.querySelector<HTMLElement>(`[data-rig-bucket="${escapeAttr(bucket)}"]`) ??
      container.querySelector<HTMLElement>('[data-testid="mobile-runner-board"]');
    return el ? centerOf(el, box) : null;
  }
  if (anchor === 'hand-corp' || anchor === 'hand-runner') {
    // Prefer the visible dock or status pill with a non-zero box
    const els = Array.from(container.querySelectorAll<HTMLElement>(`[data-testid="${anchor}"]`));
    for (const el of els) {
      const pt = centerOf(el, box);
      if (pt) return pt;
    }
    return null;
  }
  const el = container.querySelector<HTMLElement>(`[data-testid="${escapeAttr(anchor)}"]`);
  return el ? centerOf(el, box) : null;
}

const GLIDER_TONES: Record<
  MeasuredMobileFlight['tone'],
  { chip: string; streak: string }
> = {
  runner: {
    chip: 'bg-[#1a0b16]/95 border-pink-400 text-pink-100 shadow-[0_0_12px_rgba(244,114,182,0.55)]',
    streak: 'bg-gradient-to-r from-pink-500/20 via-pink-400/75 to-pink-300/20',
  },
  corp: {
    chip: 'bg-[#091a2a]/95 border-cyan-400 text-cyan-100 shadow-[0_0_12px_rgba(34,211,238,0.5)]',
    streak: 'bg-gradient-to-r from-cyan-500/20 via-cyan-300/75 to-cyan-300/20',
  },
  trash: {
    chip: 'bg-[#250b12]/95 border-rose-400 text-rose-100 shadow-[0_0_12px_rgba(251,113,133,0.55)]',
    streak: 'bg-gradient-to-r from-rose-500/20 via-rose-400/80 to-rose-400/20',
  },
  bounce: {
    chip: 'bg-[#1c1507]/95 border-amber-400 text-amber-100 shadow-[0_0_12px_rgba(251,191,36,0.5)]',
    streak: 'bg-gradient-to-r from-amber-500/20 via-amber-300/80 to-amber-300/20',
  },
  score: {
    chip: 'bg-[#221906]/95 border-amber-300 text-amber-100 shadow-[0_0_16px_rgba(251,191,36,0.7)]',
    streak: 'bg-gradient-to-r from-amber-400/20 via-amber-300/90 to-amber-200/20',
  },
};

function describeFlight(flight: CardFlightEvent): {
  tone: MeasuredMobileFlight['tone'];
  badge: string;
  label: string;
  faceDown: boolean;
  staged: boolean;
} {
  const title = flight.title ?? (flight.cardCode ? getCardDefinition(flight.cardCode)?.title : undefined) ?? '';
  const faceDown = !flight.cardCode && !title;

  if (flight.kind === 'score') {
    const pts = flight.points ? `+${flight.points} AP` : 'AP';
    return { tone: 'score', badge: pts, label: title || 'Agenda', faceDown: false, staged: true };
  }
  if (flight.kind === 'trash') {
    return {
      tone: 'trash',
      badge: faceDown ? '' : 'TRASH',
      label: title,
      faceDown,
      staged: Boolean(flight.staged && !faceDown),
    };
  }
  if (flight.kind === 'return') {
    const dest = flight.side === 'corp' ? '↩ HQ' : '↩ GRIP';
    return {
      tone: 'bounce',
      badge: faceDown ? '' : dest,
      label: title,
      faceDown,
      staged: false,
    };
  }
  if (flight.kind === 'play') {
    return {
      tone: flight.side,
      badge: 'PLAY',
      label: title || 'Played',
      faceDown: false,
      staged: true,
    };
  }
  return {
    tone: flight.side,
    badge: '',
    label: title,
    faceDown,
    staged: false,
  };
}

/**
 * Lightweight phone-native FX stage mounted over MobileGameShell:
 * 1. Compact Chip slide flights tracing where cards come from and where they go (face-down mini card back,
 *    or slim titled chip for public moves) with a subtle directional streak.
 * 2. Screen-edge damage vignette + compact `-N NET/MEAT/CORE DMG` pill clear of the thumb cockpit.
 */
export const MobileFxLayer: React.FC<{
  containerRef: React.RefObject<HTMLDivElement | null>;
  state: GameState;
}> = ({ containerRef, state }) => {
  const flights = useCardFlights();
  const damageHits = useDamageHits();
  const cachedCardsRef = useRef<Map<string, Point>>(new Map());
  const cachedServersRef = useRef<Map<string, Point>>(new Map());
  const measuredMapRef = useRef<Map<number, MeasuredMobileFlight>>(new Map());
  const [measuredFlights, setMeasuredFlights] = useState<MeasuredMobileFlight[]>([]);

  // Keep a lightweight cache of visible board cards/servers so recently removed cards still launch from their slot
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;

    const nextCards = new Map<string, Point>();
    container.querySelectorAll<HTMLElement>('[data-card-id]').forEach(el => {
      const id = el.getAttribute('data-card-id');
      const pt = id ? centerOf(el, box) : null;
      if (id && pt) nextCards.set(id, pt);
    });
    container.querySelectorAll<HTMLElement>('[data-hand-card-id]').forEach(el => {
      const id = el.getAttribute('data-hand-card-id');
      const pt = id ? centerOf(el, box) : null;
      if (id && pt) nextCards.set(`hand:${id}`, pt);
    });
    cachedCardsRef.current = nextCards;

    const nextServers = new Map<string, Point>();
    container.querySelectorAll<HTMLElement>('[data-server-id]').forEach(el => {
      const id = el.getAttribute('data-server-id');
      const pt = id ? centerOf(el, box) : null;
      if (id && pt) nextServers.set(id, pt);
    });
    cachedServersRef.current = nextServers;
  }, [containerRef, state]);

  // Measure new flights once when they enter the active list
  useEffect(() => {
    if (shouldReduceMotion() || flights.length === 0) {
      if (measuredMapRef.current.size > 0) {
        measuredMapRef.current.clear();
        setMeasuredFlights([]);
      }
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const box = container.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;

    const activeIds = new Set(flights.map(f => f.id));
    for (const id of Array.from(measuredMapRef.current.keys())) {
      if (!activeIds.has(id)) measuredMapRef.current.delete(id);
    }

    const resolve = (primary: CardFlightAnchor, fallback?: CardFlightAnchor): Point | null =>
      resolveMobileAnchor(container, box, primary, cachedCardsRef.current, cachedServersRef.current) ??
      (fallback
        ? resolveMobileAnchor(container, box, fallback, cachedCardsRef.current, cachedServersRef.current)
        : null);

    for (const flight of flights) {
      if (measuredMapRef.current.has(flight.id)) continue;
      const fromPt = resolve(flight.from, flight.fallbackFrom);
      const toPt = resolve(flight.to, flight.fallbackTo);
      if (!fromPt || !toPt) continue;

      const meta = describeFlight(flight);
      const w = meta.faceDown ? 24 : 112;
      const h = meta.faceDown ? 34 : 22;
      const laneOffset = (flight.stageLane ?? 0) * Math.min(118, box.width * 0.3);
      const midX = Math.max(w / 2 + 8, Math.min(box.width - w / 2 - 8, box.width * 0.5 + laneOffset));
      const midY = box.height * 0.44;

      measuredMapRef.current.set(flight.id, {
        flight,
        w,
        h,
        fx: fromPt.x - w / 2,
        fy: fromPt.y - h / 2,
        mx: midX - w / 2,
        my: midY - h / 2,
        tx: toPt.x - w / 2,
        ty: toPt.y - h / 2,
        fromPt,
        toPt,
        ...meta,
      });
    }

    setMeasuredFlights(
      flights
        .map(f => measuredMapRef.current.get(f.id))
        .filter((m): m is MeasuredMobileFlight => Boolean(m)),
    );
  }, [containerRef, flights]);

  if (shouldReduceMotion()) return null;

  return (
    <div
      data-testid="mobile-fx-layer"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-[52] overflow-hidden"
    >
      {/* Tier 2: Screen-edge damage vignette + compact badge clear of thumb controls */}
      {damageHits.map(hit => {
        const isNet = hit.damageType === 'net';
        const isMeat = hit.damageType === 'meat';
        const shadow = isNet
          ? 'inset 0 0 38px 6px rgba(34, 211, 238, 0.7)'
          : isMeat
            ? 'inset 0 0 38px 6px rgba(251, 146, 60, 0.72)'
            : 'inset 0 0 46px 10px rgba(239, 68, 68, 0.85)';
        const badgeCls = isNet
          ? 'bg-cyan-950/95 border-cyan-400 text-cyan-200'
          : isMeat
            ? 'bg-orange-950/95 border-orange-400 text-orange-200'
            : 'bg-red-950/95 border-red-400 text-red-100';
        const label = `-${hit.amount} ${hit.damageType.toUpperCase()} DMG`;
        return (
          <React.Fragment key={`dmg-${hit.id}`}>
            <div
              data-testid="mobile-damage-vignette"
              className="absolute inset-0 fx-mobile-dmg-vignette"
              style={{ boxShadow: shadow }}
            />
            <div
              data-testid="mobile-damage-badge"
              className={`absolute left-1/2 bottom-[112px] px-2.5 py-1 rounded-[2px] border text-[11px] font-mono font-bold tracking-wider shadow-2xl whitespace-nowrap fx-mobile-dmg-badge ${badgeCls}`}
            >
              {label}
            </div>
          </React.Fragment>
        );
      })}

      {/* Style A Compact Chip slide flights ("where it came from and where it went") */}
      {measuredFlights.map(m => {
        const pal = GLIDER_TONES[m.tone];
        const dx = m.toPt.x - m.fromPt.x;
        const dy = m.toPt.y - m.fromPt.y;
        const dist = Math.hypot(dx, dy);
        const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
        const delayStyle = m.flight.delayMs ? `${m.flight.delayMs}ms` : undefined;
        const glideVars = {
          width: `${m.w}px`,
          height: `${m.h}px`,
          '--fx': `${m.fx}px`,
          '--fy': `${m.fy}px`,
          '--mx': `${m.mx}px`,
          '--my': `${m.my}px`,
          '--tx': `${m.tx}px`,
          '--ty': `${m.ty}px`,
          animationDelay: delayStyle,
        } as React.CSSProperties;

        return (
          <React.Fragment key={`mflight-${m.flight.id}`}>
            {!m.staged && dist > 18 && (
              <div
                style={{
                  position: 'absolute',
                  left: `${m.fromPt.x}px`,
                  top: `${m.fromPt.y}px`,
                  width: `${dist}px`,
                  height: '2px',
                  transformOrigin: '0 50%',
                  transform: `rotate(${angle}deg)`,
                }}
              >
                <div
                  style={{ animationDelay: delayStyle }}
                  className={`w-full h-full rounded-full ${pal.streak} fx-mobile-streak`}
                />
              </div>
            )}
            <div
              data-testid="mobile-flight-chip"
              data-flight-kind={m.flight.kind}
              style={glideVars}
              className={`absolute left-0 top-0 border font-mono flex items-center justify-center ${
                m.faceDown
                  ? 'rounded-[3px]'
                  : 'rounded-[2px] px-1.5 gap-1 text-[9.5px] font-bold whitespace-nowrap'
              } ${pal.chip} ${m.staged ? 'fx-mobile-glide-staged' : 'fx-mobile-glide'}`}
            >
              {m.faceDown ? (
                <span className="w-2.5 h-2.5 border border-current opacity-70 rotate-45" />
              ) : (
                <>
                  {m.badge && <span className="opacity-80 text-[8.5px] shrink-0">{m.badge}</span>}
                  <span className="truncate">{m.label}</span>
                </>
              )}
            </div>
          </React.Fragment>
        );
      })}
    </div>
  );
};

const COUNTER_LABELS: Record<string, { short: string; tone: string; flash: string }> = {
  advancement: { short: 'ADV', tone: 'bg-sky-950 border-sky-400 text-sky-200', flash: 'bg-sky-400/35' },
  power: { short: 'PWR', tone: 'bg-purple-950 border-purple-400 text-purple-200', flash: 'bg-purple-400/35' },
  virus: { short: 'VIR', tone: 'bg-lime-950 border-lime-400 text-lime-200', flash: 'bg-lime-400/35' },
  credit: { short: '¢', tone: 'bg-amber-950 border-amber-400 text-amber-200', flash: 'bg-amber-400/35' },
  agenda: { short: 'AGD', tone: 'bg-sky-950 border-sky-400 text-sky-200', flash: 'bg-sky-400/35' },
};

/**
 * In-place micro-FX overlay for mobile ice strips, root tiles, and rig tiles:
 * renders rez flash + badge, charge flux converge ring, and floating counter delta callouts (`+1 ADV`, `+1 PWR`, etc.).
 */
export const MobileTileFx: React.FC<{
  cardId: string;
  rezFlashSeq?: number;
}> = ({ cardId, rezFlashSeq = 0 }) => {
  const chargeSeq = useCardCharged(cardId);
  const triggerFx = useCardTriggered(cardId);
  const deltas = useCounterDeltas(cardId);

  if (shouldReduceMotion()) return null;

  const latestDelta = deltas && deltas.length > 0 ? deltas[deltas.length - 1] : null;
  const meta = latestDelta
    ? COUNTER_LABELS[latestDelta.counter] ?? {
        short: latestDelta.counter.slice(0, 3).toUpperCase(),
        tone: 'bg-slate-900 border-cyan-400 text-cyan-200',
        flash: 'bg-cyan-400/30',
      }
    : null;
  const deltaText = latestDelta
    ? latestDelta.counter === 'credit'
      ? `${latestDelta.delta > 0 ? '+' : ''}${latestDelta.delta}¢`
      : `${latestDelta.delta > 0 ? '+' : ''}${latestDelta.delta} ${meta!.short}`
    : null;

  return (
    <>
      {triggerFx && (
        <CardSplitRimTrace key={`m-trig-${triggerFx.seq}`} side={triggerFx.side} cardId={cardId} />
      )}
      {rezFlashSeq > 0 && (
        <>
          <span
            key={`m-rez-flash-${rezFlashSeq}`}
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[inherit] bg-cyan-400/40 fx-mobile-flash z-20"
          />
          <span
            key={`m-rez-tag-${rezFlashSeq}`}
            data-testid={`mobile-rez-tag-${cardId}`}
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 -top-2 px-1.5 py-px rounded-[2px] text-[9.5px] font-bold font-mono border shadow-lg whitespace-nowrap bg-cyan-950 border-cyan-400 text-cyan-200 fx-mobile-counter-pop z-30"
          >
            REZZED
          </span>
        </>
      )}
      {chargeSeq > 0 && (
        <span
          key={`m-charge-flux-${chargeSeq}`}
          data-testid={`mobile-charge-flux-${cardId}`}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-[inherit] border-2 border-purple-400 shadow-[0_0_12px_rgba(192,132,252,0.8)] fx-mobile-flux z-30"
        />
      )}
      {latestDelta && meta && deltaText && (
        <>
          <span
            key={`m-delta-flash-${latestDelta.id}`}
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 rounded-[inherit] ${meta.flash} fx-mobile-flash z-20`}
          />
          <span
            key={`m-delta-tag-${latestDelta.id}`}
            data-testid={`mobile-counter-delta-${cardId}`}
            aria-hidden="true"
            className={`pointer-events-none absolute left-1/2 -top-2 px-1.5 py-px rounded-[2px] text-[9.5px] font-bold font-mono border shadow-lg whitespace-nowrap fx-mobile-counter-pop z-30 ${meta.tone}`}
          >
            {deltaText}
          </span>
        </>
      )}
    </>
  );
};

