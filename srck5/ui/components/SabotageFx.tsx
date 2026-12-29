import type React from 'react';
import { SABOTAGE_BLAST_MS, SABOTAGE_CHARGE_STAGGER_MS, type SabotageFxEvent, sabotageCharges } from '../tableFx';

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** A sabotage measured against the tabletop: the source and the HQ / R&D zones the charges stick to. */
export interface MeasuredSabotage {
  ev: SabotageFxEvent;
  from: Rect;
  hq: Rect | null;
  rd: Rect | null;
  /** The container's height, so the callout stays on screen. */
  boxH: number;
}

const CHARGE = 14;
const CHARGES_AT_MS = 200;

const centre = (r: Rect) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });

/**
 * Sabotage as demolition (Midnight Sun's eco-saboteurs hit the Corp's sites, not its servers): one charge per trashed
 * card flies from the source and sticks to HQ or R&D, they blink together and go off, and the cards are blown out to
 * Archives (those are card flights, timed to the blast). Physical harm, so meat-damage orange.
 */
export const SabotageLayer: React.FC<{ items: MeasuredSabotage[] }> = ({ items }) => (
  <>
    {items.map(({ ev, from, hq, rd, boxH }) => {
      const shown = sabotageCharges(ev.fromHq, ev.fromRd);
      const src = centre(from);
      const charges: { x: number; y: number }[] = [];
      const place = (zone: Rect | null, n: number) => {
        for (let i = 0; i < n; i++) {
          const r = zone ?? from;
          const span = Math.max(r.width - CHARGE - 8, 0);
          const step = n > 1 ? Math.min(CHARGE + 4, span / (n - 1)) : 0;
          const row = r.left + r.width / 2 - ((n - 1) * step) / 2;
          charges.push({ x: row + i * step - CHARGE / 2, y: r.top + r.height - CHARGE - 6 });
        }
      };
      place(hq, shown.hq);
      place(rd, shown.rd);
      const zones = [shown.hq > 0 ? hq : null, shown.rd > 0 ? rd : null].filter((z): z is Rect => z !== null);
      const label = `SABOTAGE ${ev.fromHq + ev.fromRd} · HQ ${ev.fromHq} · R&D ${ev.fromRd}`;
      const anchor = rd ?? hq ?? from;
      const calloutTop = Math.min(anchor.top + anchor.height + 4, boxH - 22);
      return (
        <div key={`sab-${ev.id}`} data-testid="sabotage-fx" aria-hidden="true" className="pointer-events-none absolute inset-0">
          <span
            className="fx-sab-source absolute rounded-[3px]"
            style={{ left: from.left, top: from.top, width: from.width, height: from.height }}
          />
          {zones.map((z, i) => (
            <span
              key={`flash-${i}`}
              className="fx-sab-flash absolute rounded-[3px]"
              style={{ left: z.left, top: z.top, width: z.width, height: z.height, animationDelay: `${SABOTAGE_BLAST_MS}ms` }}
            />
          ))}
          {charges.map((c, k) => {
            const vars = {
              ['--sx' as string]: `${src.x - CHARGE / 2}px`,
              ['--sy' as string]: `${src.y - CHARGE / 2}px`,
              ['--tx' as string]: `${c.x}px`,
              ['--ty' as string]: `${c.y}px`,
            } as React.CSSProperties;
            return (
              <span key={`charge-${k}`}>
                <span
                  data-testid="sabotage-charge"
                  className="fx-sab-charge absolute left-0 top-0"
                  style={{
                    ...vars,
                    width: CHARGE,
                    height: CHARGE,
                    animationDelay: `${CHARGES_AT_MS + k * SABOTAGE_CHARGE_STAGGER_MS}ms, ${SABOTAGE_BLAST_MS - 220}ms, ${SABOTAGE_BLAST_MS}ms`,
                  }}
                />
                <span
                  className="fx-sab-blast absolute left-0 top-0 rounded-full"
                  style={{
                    ['--bx' as string]: `${c.x + CHARGE / 2 - 20}px`,
                    ['--by' as string]: `${c.y + CHARGE / 2 - 20}px`,
                    width: 40,
                    height: 40,
                    animationDelay: `${SABOTAGE_BLAST_MS}ms`,
                  }}
                />
              </span>
            );
          })}
          <span
            data-testid="sabotage-callout"
            className="fx-sab-callout absolute whitespace-nowrap font-mono text-[11px] font-extrabold text-orange-200 bg-[#1c0d02] border border-orange-700 px-1.5 py-0.5 rounded-[2px]"
            style={{ left: Math.max(anchor.left + anchor.width / 2 - 90, 4), top: calloutTop, animationDelay: `${SABOTAGE_BLAST_MS}ms` }}
          >
            {label}
          </span>
        </div>
      );
    })}
  </>
);
