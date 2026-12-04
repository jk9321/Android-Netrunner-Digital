/**
 * Learned round 1, part 3a: the end-of-5b check and the keep test's read (spec 5b check, D5).
 *
 * Both compare a new table (arm+) with the block's start table (arm-) on fresh paired deals; d = win(new) - win(start)
 * for the tuned side, read in points.
 * - Check: stop and report when the new table is below `stopBelow` (-2 points) at `seMult` (2) SE, read as
 *   mean + 2 SE < -2 (the whole 2-SE interval below -2 points; hand-off deviation 3 says why this reading).
 * - Keep test: three reads, against the opponent's published table, against the opponent family (draws), and the
 *   held-out decks alone (either opponent). Keep if the combined read (every pair) has mean - 2 SE > 0 and every one of
 *   the three has mean - 2 SE >= -1 point. An empty read fails the verdict (it cannot show it is not worse).
 * The pin gate (no passing pin flips) is a local test run, not part of this read.
 */
import { meanSe, POINTS } from './stats';

export interface PairedRead {
  n: number;
  /** Points. */
  mean: number;
  se: number;
  /** mean - 2 SE (points). */
  low: number;
}

function read(ds: readonly number[]): PairedRead {
  if (ds.length < 2) return { n: ds.length, mean: NaN, se: NaN, low: NaN };
  const r = meanSe(ds);
  return { n: r.n, mean: r.mean * POINTS, se: r.se * POINTS, low: (r.mean - 2 * r.se) * POINTS };
}

export interface CheckRead extends PairedRead {
  stop: boolean;
}

export function checkRead(diffs: readonly number[], stopBelow = -2, seMult = 2): CheckRead {
  const r = read(diffs);
  return { ...r, stop: r.mean + seMult * r.se < stopBelow };
}

export interface KeepPair {
  /** Which opponent the pair met. */
  opponent: 'published' | 'draw';
  heldOut: boolean;
  /** win(new) - win(start) for the tuned side. */
  d: number;
}

export interface KeepRead {
  combined: PairedRead;
  published: PairedRead;
  family: PairedRead;
  heldOut: PairedRead;
  keep: boolean;
  /** Why the verdict is a fail, one line per failed condition (empty on keep). */
  reasons: string[];
}

export function keepRead(pairs: readonly KeepPair[], floor = -1): KeepRead {
  const combined = read(pairs.map(p => p.d));
  const published = read(pairs.filter(p => p.opponent === 'published').map(p => p.d));
  const family = read(pairs.filter(p => p.opponent === 'draw').map(p => p.d));
  const heldOut = read(pairs.filter(p => p.heldOut).map(p => p.d));
  const reasons: string[] = [];
  if (!(combined.low > 0)) reasons.push(`combined mean - 2 SE = ${combined.low.toFixed(2)} points, not above 0`);
  for (const [name, r] of [['published', published], ['family', family], ['held-out', heldOut]] as const)
    if (!(r.low >= floor)) reasons.push(`${name}: mean - 2 SE = ${Number.isNaN(r.low) ? 'no pairs' : r.low.toFixed(2)} below ${floor} points`);
  return { combined, published, family, heldOut, keep: reasons.length === 0, reasons };
}
