/**
 * Learned round 1, part 3a: the screen (spec 5a) and the pilot read (spec part 4; red team S6).
 *
 * Fixed-centre random-sign design. Pair p of a step gets a Rademacher sign vector s_p (seeded by block, step and
 * pair); arm+ is the centre with every coordinate moved by +s_p * swing, arm- by -s_p * swing (swing = ln 1.5, clipped
 * to the bounds). Each pair gives d_p = win+ - win- for the tuned side. The effect of coordinate j is
 * beta_j = mean_p(d_p * s_pj): about the tuned side's win-rate change from the coordinate's -50% to its +50% (both
 * swings together), the least-squares fit when the sign vectors are near orthogonal. Its SE comes from the residual
 * spread after all the effects are taken out; z = beta / SE; Benjamini-Hochberg at 10% (two-sided) gives the pass list.
 */
import { seedOf, signVector } from './rng';
import { benjaminiHochberg, POINTS, twoSidedP, mean, variance } from './stats';

export const SWING = Math.log(1.5);

/** One played pair: the tuned side's result in each arm (1 win, 0 loss); a dropped pair is left out by the caller. */
export interface SignedPair {
  signs: readonly number[];
  plus: 0 | 1;
  minus: 0 | 1;
}

export interface Effect {
  coord: number;
  name: string;
  /** Points: win-rate change from -swing to +swing. */
  beta: number;
  se: number;
  z: number;
  p: number;
  pass: boolean;
}

export interface ScreenRead {
  pairs: number;
  /** Mean of d over all pairs (points); about 0 at a fixed centre. */
  meanDiff: number;
  /** Residual SD of d per pair, after the effects. */
  residualSd: number;
  effects: Effect[];
  /** Names of the coordinates that pass, by |z| descending. */
  passed: string[];
  fdr: number;
}

/** A pair's sign-vector seed (stored in the step file). */
export function signSeed(block: string, step: number, pair: number): number {
  return seedOf(block, step, pair, 'sign');
}

/** Both arms of a screen pair in search space (clipped by the caller's `toValues`). */
export function screenArms(centre: readonly number[], signs: readonly number[], swing = SWING): { plus: number[]; minus: number[] } {
  if (signs.length !== centre.length) throw new Error(`screenArms: ${signs.length} signs for ${centre.length} coordinates`);
  return {
    plus: centre.map((c, j) => c + signs[j] * swing),
    minus: centre.map((c, j) => c - signs[j] * swing),
  };
}

/** The screen's regression read and Benjamini-Hochberg pass list. */
export function screenRead(pairs: readonly SignedPair[], names: readonly string[], fdr = 0.1): ScreenRead {
  const m = names.length;
  const n = pairs.length;
  if (n <= m + 1) throw new Error(`screenRead: ${n} pairs cannot read ${m} coordinates`);
  const beta = new Array<number>(m).fill(0);
  const d = pairs.map(p => {
    if (p.signs.length !== m) throw new Error(`screenRead: a pair has ${p.signs.length} signs for ${m} coordinates`);
    return p.plus - p.minus;
  });
  for (let i = 0; i < n; i++) {
    const s = pairs[i].signs;
    for (let j = 0; j < m; j++) beta[j] += d[i] * s[j];
  }
  for (let j = 0; j < m; j++) beta[j] /= n;
  const dBar = mean(d);
  let rss = 0;
  for (let i = 0; i < n; i++) {
    const s = pairs[i].signs;
    let fit = dBar;
    for (let j = 0; j < m; j++) fit += beta[j] * s[j];
    rss += (d[i] - fit) ** 2;
  }
  const residualSd = Math.sqrt(rss / (n - m - 1));
  const se = residualSd / Math.sqrt(n);
  const effects: Effect[] = beta.map((b, j) => {
    const z = b / se;
    return { coord: j, name: names[j], beta: b * POINTS, se: se * POINTS, z, p: twoSidedP(z), pass: false };
  });
  for (const j of benjaminiHochberg(effects.map(e => e.p), fdr)) effects[j].pass = true;
  const passed = effects
    .filter(e => e.pass)
    .sort((a, b) => Math.abs(b.z) - Math.abs(a.z))
    .map(e => e.name);
  return { pairs: n, meanDiff: dBar * POINTS, residualSd, effects, passed, fdr };
}

/** Pilot: per sign vector k, the paired diffs d of its deals. */
export interface PilotRead {
  vectors: number;
  /** Per vector: deals, mean d (points). */
  perVector: { n: number; mean: number }[];
  /** Variance of the per-vector means (points^2). */
  between: number;
  /** Expected from pair noise alone: mean over vectors of var(d) / n (points^2). */
  noise: number;
  /** between - noise: the variance the sign vectors themselves cause (points^2); the signal the screen reads. */
  excess: number;
  /**
   * SE of excess: sqrt(2 / (K - 1)) * max(between, noise), the spread of a sample variance of K normals (the floor at
   * noise keeps a low draw of `between` under no signal from shrinking its own SE).
   */
  excessSe: number;
  /** Per-pair SD of d (pooled within vectors). */
  pairSd: number;
  /** Implied SD of the per-vector true effect, sqrt(max(0, excess)) (points). */
  signalSd: number;
}

/**
 * The pilot read (spec part 4): K fixed sign vectors each played on n deals. Under no signal the per-vector means
 * vary only by pair noise; the excess variance over that, with its SE, says whether +/-50% moves anything.
 * `diffs[k]` holds d = win+ - win- (each -1, 0 or 1) for vector k's deals.
 */
export function pilotRead(diffs: readonly (readonly number[])[]): PilotRead {
  const K = diffs.length;
  if (K < 2) throw new Error('pilotRead: needs at least two sign vectors');
  const perVector = diffs.map(ds => {
    if (ds.length < 2) throw new Error('pilotRead: every vector needs at least two deals');
    return { n: ds.length, mean: mean(ds) };
  });
  const between = variance(perVector.map(v => v.mean));
  const noise = mean(diffs.map(ds => variance(ds) / ds.length));
  const pooled = mean(diffs.map(ds => variance(ds)));
  const excess = between - noise;
  const P2 = POINTS * POINTS;
  return {
    vectors: K,
    perVector: perVector.map(v => ({ n: v.n, mean: v.mean * POINTS })),
    between: between * P2,
    noise: noise * P2,
    excess: excess * P2,
    excessSe: Math.sqrt(2 / (K - 1)) * Math.max(between, noise) * P2,
    pairSd: Math.sqrt(pooled),
    signalSd: Math.sqrt(Math.max(0, excess)) * POINTS,
  };
}

/** The pilot's K fixed sign vectors (seeded by block and vector index, not by pair). */
export function pilotSigns(block: string, vectors: number, coords: number): number[][] {
  return Array.from({ length: vectors }, (_, k) => signVector(seedOf(block, 'pilot', k, 'sign'), coords));
}
