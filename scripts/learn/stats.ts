/**
 * Learned round 1, part 3a: the few statistics the harness reads (paired means, normal tail, Benjamini-Hochberg).
 * Results are win shares (0..1); `POINTS` turns them into percentage points for reports.
 */

export const POINTS = 100;

export function mean(xs: readonly number[]): number {
  if (xs.length === 0) return NaN;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

/** Sample variance (n - 1). NaN below two values. */
export function variance(xs: readonly number[]): number {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  let s = 0;
  for (const x of xs) s += (x - m) * (x - m);
  return s / (xs.length - 1);
}

/** Mean and its standard error. */
export function meanSe(xs: readonly number[]): { n: number; mean: number; se: number } {
  return { n: xs.length, mean: mean(xs), se: Math.sqrt(variance(xs) / xs.length) };
}

/** erf, Abramowitz-Stegun 7.1.26 (|error| < 1.5e-7): enough for p values at the 10% level. */
function erf(x: number): number {
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * a);
  const y =
    1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a);
  return s * y;
}

/** Two-sided p value of a z score under the normal. */
export function twoSidedP(z: number): number {
  if (!Number.isFinite(z)) return Number.isNaN(z) ? 1 : 0;
  return Math.min(1, 1 - erf(Math.abs(z) / Math.SQRT2));
}

/** Benjamini-Hochberg step-up at false discovery rate q: the indexes of the p values that pass, in input order. */
export function benjaminiHochberg(ps: readonly number[], q: number): number[] {
  const m = ps.length;
  const order = ps.map((p, i) => ({ p, i })).sort((x, y) => x.p - y.p || x.i - y.i);
  let k = 0;
  for (let r = 1; r <= m; r++) if (order[r - 1].p <= (q * r) / m) k = r;
  return order
    .slice(0, k)
    .map(o => o.i)
    .sort((x, y) => x - y);
}
