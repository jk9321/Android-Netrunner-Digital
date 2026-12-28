import { useEffect, useRef, useState } from 'react';
import { BadPublicityIcon, Credits } from './CreditIcon';
import { StatTumbler } from './StatTumbler';
import { shouldReduceMotion } from '../animations';

/** Gap between one run credit source landing in the SPENDABLE badge and the next. */
export const SPENDABLE_CHIP_STAGGER_MS = 280;

export interface SpendableSource {
  label: string;
  amount: number;
}

// Sources already counted in for a run, so a remounted run panel does not replay the count-up.
let counted: { runKey: string; labels: Set<string> } = { runKey: '', labels: new Set() };

/**
 * The run panel's SPENDABLE total, counted up from the credit pool: each run credit source (bad publicity,
 * the run event, hosted credits) drops in as a chip, one by one, and the total ticks up as it lands.
 */
export function SpendableTally({
  runKey,
  total,
  pool,
  poolLocked,
  sources,
}: {
  runKey: string;
  total: number;
  pool: number;
  poolLocked: boolean;
  sources: SpendableSource[];
}) {
  if (counted.runKey !== runKey) counted = { runKey, labels: new Set() };
  const reduced = shouldReduceMotion();
  const [shown, setShown] = useState<ReadonlySet<string>>(() =>
    reduced ? new Set(sources.map(s => s.label)) : new Set(counted.labels),
  );
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const labelsKey = sources.map(s => s.label).join('\u0000');
  useEffect(() => {
    const pending = sources.filter(s => !shown.has(s.label) && !timers.current.has(s.label));
    if (reduced) {
      if (pending.length > 0) {
        for (const s of pending) counted.labels.add(s.label);
        setShown(new Set(sources.map(s => s.label)));
      }
      return;
    }
    pending.forEach((s, i) => {
      const t = setTimeout(() => {
        timers.current.delete(s.label);
        counted.labels.add(s.label);
        setShown(prev => new Set(prev).add(s.label));
      }, (i + 1) * SPENDABLE_CHIP_STAGGER_MS);
      timers.current.set(s.label, t);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [labelsKey, reduced]);

  useEffect(() => {
    const live = timers.current;
    return () => {
      for (const t of live.values()) clearTimeout(t);
      live.clear();
    };
  }, []);

  const unshown = sources.reduce((n, s) => n + (shown.has(s.label) ? 0 : s.amount), 0);
  const visible = sources.filter(s => shown.has(s.label));
  const tone = poolLocked ? 'text-amber-300/90' : 'text-emerald-300/90';

  return (
    <>
      <span className="shrink-0">
        SPENDABLE: <Credits amount={<StatTumbler value={total - unshown} />} />
      </span>
      <span className={`min-w-0 font-normal ${tone}`}>
        (
        <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-0.5">
        {!poolLocked && <span>{pool} pool</span>}
        {visible.map((s, i) => (
          <span
            key={s.label}
            data-testid="spendable-chip"
            className={`inline-flex items-center gap-1 ${reduced ? '' : 'fx-spend-chip'}`}
          >
            {(!poolLocked || i > 0) && <span>+</span>}
            {s.label === 'bad publicity' && <BadPublicityIcon className="w-3 h-3 text-amber-400 shrink-0" />}
            <StatTumbler value={s.amount} />
            <span>{s.label}</span>
          </span>
        ))}
        {poolLocked && visible.length === 0 && <span>0</span>}
        {poolLocked && <span>· {pool} pool locked</span>}
        </span>
        )
      </span>
    </>
  );
}
