import React from 'react';
import { getCardDefinition } from '../../core';
import { getCardBackUrl, getCardImageUrl } from '../../data/cards';
import { CardArtImage } from './CardArtImage';
import { useAnimationsEnabled } from '../animations';
import { DAMAGE_BREAK_STAGGER_MS, type DamageHitEvent, useCoreHit } from '../tableFx';

/** A box in the FX stage's own coordinates. */
export interface StageRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MeasuredLostCard {
  /** Where the card is held and breaks (for a mini back: the enlarged pop-out box). */
  rect: StageRect;
  /** Mini backs start as the tiny card in the GRIP counter: the offset and scale back to it. */
  from: { dx: number; dy: number; scale: number } | null;
  cardCode: string | null;
}

export interface MeasuredDamageHit {
  hit: DamageHitEvent;
  source: StageRect | null;
  heap: StageRect | null;
  cards: MeasuredLostCard[];
}

const HIT_COLOUR: Record<DamageHitEvent['damageType'], string> = { meat: '#ff7a1a', net: '#ff003c', core: '#a78bfa' };
// Jagged tear down the middle of the card (static clip paths; only transform and opacity animate)
const TEAR_LEFT = 'polygon(0 0,58% 0,46% 22%,60% 41%,44% 63%,57% 82%,48% 100%,0 100%)';
const TEAR_RIGHT = 'polygon(58% 0,100% 0,100% 100%,48% 100%,57% 82%,44% 63%,60% 41%,46% 22%)';
const STRIPS = 4;
const ASH = 9;
// Fixed scatter for the ash flecks (x across the card 0..1, drift px, rise px), so a replay looks the same
const ASH_SCATTER = [
  [0.12, -14, -46], [0.3, 10, -62], [0.48, -6, -38], [0.66, 16, -54], [0.84, -10, -66],
  [0.22, 6, -30], [0.58, -16, -50], [0.76, 4, -36], [0.4, 12, -70],
];
const MAX_THRUST_PX = 110;

/** Lost-card boxes for a hit: snapped in-place boxes, else spread across the hand's own box. */
export function measureLostCards(
  hit: DamageHitEvent,
  stageBox: DOMRect,
  hand: StageRect | null,
): MeasuredLostCard[] {
  const n = Math.max(1, Math.min(5, hit.lost.length || hit.amount));
  const out: MeasuredLostCard[] = [];
  for (let i = 0; i < n; i++) {
    const snap = hit.snaps?.[i] ?? null;
    const code = hit.lost[i]?.cardCode ?? null;
    let small: StageRect | null = snap
      ? { left: snap.left - stageBox.left, top: snap.top - stageBox.top, width: snap.width, height: snap.height }
      : null;
    if (!small && hand) {
      const mini = hand.height < 48;
      const w = mini ? 11 : 52;
      const h = mini ? 16 : 72;
      const cx = hand.left + hand.width * (n === 1 ? 0.5 : 0.3 + (0.4 * i) / (n - 1));
      small = { left: cx - w / 2, top: hand.top + hand.height / 2 - h / 2, width: w, height: h };
    }
    if (!small) continue;
    const mini = snap ? snap.mini : small.width < 30;
    if (!mini) {
      out.push({ rect: small, from: null, cardCode: code });
      continue;
    }
    // Pop a mini back out of the counter, below it, at a readable size
    const w = 60;
    const h = 84;
    const rect = { left: small.left + small.width / 2 - w / 2 + (i - (n - 1) / 2) * 30, top: small.top + small.height + 18, width: w, height: h };
    out.push({
      rect,
      from: {
        dx: small.left + small.width / 2 - (rect.left + w / 2),
        dy: small.top + small.height / 2 - (rect.top + h / 2),
        scale: small.width / w,
      },
      cardCode: code,
    });
  }
  return out;
}

function CardFace({ code }: { code: string | null }) {
  if (!code) return <img src={getCardBackUrl('runner')} alt="" className="w-full h-full object-cover" />;
  const def = getCardDefinition(code);
  return <CardArtImage src={getCardImageUrl(code)} alt="" def={def} loading="eager" className="w-full h-full object-cover" />;
}

const px = (n: number) => `${Math.round(n)}px`;
const ms = (n: number) => `${Math.round(n)}ms`;
const centre = (r: StageRect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/**
 * Damage hits: the source strikes the grip (meat: the card thrusts at it; net and core: see-through copies fly into
 * each hit card; self-damage: no strike), then each lost card breaks where it sat (meat: torn in half and dropped;
 * net: shredded into strips that slide off; core: white-hot, then crumbles to ash). Opacity and transform only.
 */
export function DamageHitLayer({ hits }: { hits: readonly MeasuredDamageHit[] }) {
  return (
    <>
      {hits.map(({ hit, source, heap, cards }) => {
        const colour = HIT_COLOUR[hit.damageType];
        const start = hit.startMs ?? 0;
        const impact = hit.impactMs ?? start;
        const strike = hit.from !== null && source !== null;
        const breakAt = (i: number) => impact + i * DAMAGE_BREAK_STAGGER_MS;
        return (
          <React.Fragment key={`hit-${hit.id}`}>
            {strike && hit.damageType === 'meat' && source && cards.length > 0 && <Thrust hit={hit} source={source} target={cards} colour={colour} start={start} />}
            {strike && hit.damageType !== 'meat' && source &&
              cards.map((c, i) => {
                const s = centre(source);
                const t = centre(c.rect);
                const sc = Math.max(0.15, Math.min(1, c.rect.width / Math.max(1, source.width)));
                return (
                  <div
                    key={`ghost-${i}`}
                    data-testid={`damage-ghost-${hit.damageType}`}
                    aria-hidden="true"
                    className="fx-hit-ghost absolute pointer-events-none"
                    style={{
                      left: px(source.left),
                      top: px(source.top),
                      width: px(source.width),
                      height: px(source.height),
                      borderColor: colour,
                      ['--gc' as string]: colour,
                      ['--gx' as string]: px(t.x - s.x),
                      ['--gy' as string]: px(t.y - s.y),
                      ['--gs' as string]: sc.toFixed(3),
                      animationDelay: ms(start + i * DAMAGE_BREAK_STAGGER_MS),
                    }}
                  />
                );
              })}
            {cards.map((c, i) => (
              <LostCard key={`lost-${i}`} hit={hit} card={c} heap={heap} colour={colour} at={breakAt(i)} />
            ))}
          </React.Fragment>
        );
      })}
    </>
  );
}

function Thrust({ hit, source, target, colour, start }: { hit: DamageHitEvent; source: StageRect; target: MeasuredLostCard[]; colour: string; start: number }) {
  const s = centre(source);
  const t = target.reduce((acc, c) => ({ x: acc.x + centre(c.rect).x / target.length, y: acc.y + centre(c.rect).y / target.length }), { x: 0, y: 0 });
  const d = Math.hypot(t.x - s.x, t.y - s.y) || 1;
  const reach = Math.min(d * 0.45, MAX_THRUST_PX);
  const vx = ((t.x - s.x) / d) * reach;
  const vy = ((t.y - s.y) / d) * reach;
  return (
    <div
      data-testid="damage-thrust"
      aria-hidden="true"
      className="fx-hit-thrust absolute pointer-events-none overflow-hidden rounded-[4px] border-2"
      style={{
        left: px(source.left),
        top: px(source.top),
        width: px(source.width),
        height: px(source.height),
        borderColor: colour,
        ['--vx' as string]: px(vx),
        ['--vy' as string]: px(vy),
        ['--r' as string]: `${Math.max(-14, Math.min(14, vx / 8)).toFixed(1)}deg`,
        animationDelay: ms(start),
      }}
    >
      {hit.sourceCode ? <CardFace code={hit.sourceCode} /> : <div className="w-full h-full bg-black/40" />}
      <span className="fx-hit-glow" style={{ ['--gc' as string]: colour, animationDelay: ms(start + 260) }} />
    </div>
  );
}

function LostCard({ hit, card, heap, colour, at }: { hit: DamageHitEvent; card: MeasuredLostCard; heap: StageRect | null; colour: string; at: number }) {
  const { rect } = card;
  const lift = card.from ? 'none' : 'translateY(-24px) scale(1.06)';
  const rest = card.from ? `translate(${px(card.from.dx)},${px(card.from.dy)}) scale(${card.from.scale.toFixed(3)})` : 'none';
  const face = <CardFace code={card.cardCode} />;
  const heapDx = heap ? centre(heap).x - centre(rect).x : 0;
  return (
    <div
      data-testid={`damage-break-${hit.damageType}`}
      aria-hidden="true"
      className="absolute pointer-events-none"
      style={{ left: px(rect.left), top: px(rect.top), width: px(rect.width), height: px(rect.height) }}
    >
      <div className="fx-hit-pop absolute inset-0" style={{ ['--p0' as string]: rest, ['--p1' as string]: lift, animationDelay: ms(at) }}>
        {hit.damageType === 'meat' &&
          ([TEAR_LEFT, TEAR_RIGHT] as const).map((clip, k) => {
            const dir = k === 0 ? -1 : 1;
            return (
              <div
                key={k}
                className="fx-hit-tear absolute inset-0 overflow-hidden rounded-[3px]"
                style={{
                  clipPath: clip,
                  ['--d' as string]: dir,
                  ['--hx' as string]: px(heapDx * 0.6 + dir * 16),
                  ['--hy' as string]: px(60),
                  animationDelay: ms(at + 180),
                }}
              >
                {face}
              </div>
            );
          })}
        {hit.damageType === 'net' &&
          Array.from({ length: STRIPS }, (_, j) => {
            const dir = j % 2 ? 1 : -1;
            return (
              <div
                key={j}
                className="fx-hit-strip absolute inset-0 overflow-hidden rounded-[3px]"
                style={{
                  clipPath: `inset(${j * 25}% 0 ${100 - (j + 1) * 25}% 0)`,
                  ['--d' as string]: dir,
                  ['--sx' as string]: px(dir * (rect.width * 1.6 + j * 14)),
                  animationDelay: ms(at + 200 + j * 45),
                }}
              >
                {face}
              </div>
            );
          })}
        {hit.damageType === 'core' && (
          <>
            <div className="fx-hit-burn absolute inset-0 overflow-hidden rounded-[3px]" style={{ animationDelay: ms(at + 420) }}>
              {face}
              <span className="fx-hit-hot absolute inset-0 bg-white" style={{ animationDelay: ms(at + 140) }} />
              <span className="fx-hit-char absolute inset-0" style={{ background: colour, animationDelay: ms(at + 300) }} />
            </div>
            {ASH_SCATTER.slice(0, ASH).map(([fx, dx, dy], j) => (
              <span
                key={j}
                className="fx-hit-ash absolute w-1 h-1"
                style={{
                  left: px(rect.width * fx),
                  top: px(rect.height * (0.25 + (j % 3) * 0.25)),
                  background: j % 3 ? colour : '#e2e8f0',
                  ['--ax' as string]: px(dx),
                  ['--ay' as string]: px(dy),
                  animationDelay: ms(at + 440 + j * 25),
                }}
              />
            ))}
          </>
        )}
        <span className="fx-hit-glow" style={{ ['--gc' as string]: colour, animationDelay: ms(at) }} />
      </div>
    </div>
  );
}

/**
 * The Runner's maximum hand size as shown beside a hand count. On a core hit a violet shutter slams across it
 * (core damage lowers the maximum by one per point), just after the core counter stamps in.
 */
export function HandLimit({ value, runner }: { value: number; runner: boolean }) {
  const coreHit = useCoreHit();
  const animationsOn = useAnimationsEnabled();
  return (
    <span className="relative inline-block">
      {value}
      {runner && animationsOn && coreHit > 0 && (
        <span key={`limit-${coreHit}`} aria-hidden="true" className="fx-limit-shutter pointer-events-none absolute -inset-x-[3px] -inset-y-[2px] bg-violet-400" />
      )}
    </span>
  );
}
