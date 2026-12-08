/**
 * A game's margin from the tuned side's view, and a pair's scores under the margin
 * objective. margin = (own agenda points - the opponent's) / 7, clamped to [-1, 1]; a win or loss by flatline or deck-out
 * is +1 or -1. Each arm scores result + eps * margin (eps at most 0.25, so a pair's win difference always outranks its
 * margin difference). eps 0 is today's objective exactly: the pair's outcome alone (pairOutcome), no end state needed.
 * Under eps > 0 a pair with either arm lacking an end state (a crash, or a game the supervisor killed) drops out, as a null does.
 */
import { pairOutcome, type ArmResult, type PairRecord } from './stepfile';

export const MAX_MARGIN_EPS = 0.25;

/** The tuned side's margin in an arm, or null when the arm has no end state. */
export function armMargin(arm: ArmResult, side: string): number | null {
  const e = arm.end;
  if (!e) return null;
  const own = side === 'corp' ? e.corp : e.runner;
  const opp = side === 'corp' ? e.runner : e.corp;
  if (e.reason === 'flatline' || e.reason === 'corp decked') {
    // a kill (flatline: the Corp wins) or a deck-out (the Runner wins) is a full win or loss, never a narrow one
    const winner = e.reason === 'flatline' ? 'corp' : 'runner';
    return winner === side ? 1 : -1;
  }
  return Math.max(-1, Math.min(1, (own - opp) / 7));
}

/** A pair's two arm scores under the objective (eps 0: pairOutcome's 0/1 exactly), or null when the pair drops out. */
export function pairScores(pair: PairRecord, side: string, eps = 0): { plus: number; minus: number } | null {
  if (!(eps >= 0 && eps <= MAX_MARGIN_EPS)) throw new Error(`pairScores: marginEps ${eps} outside [0, ${MAX_MARGIN_EPS}]`);
  const o = pairOutcome(pair);
  if (!o) return null;
  if (eps === 0) return o;
  const mp = armMargin(pair.plus, side);
  const mm = armMargin(pair.minus, side);
  if (mp === null || mm === null) return null;
  return { plus: o.plus + eps * mp, minus: o.minus + eps * mm };
}

/** Pearson correlation (0 when either side has no spread). */
export function correlation(xs: readonly number[], ys: readonly number[]): number {
  const n = xs.length;
  if (n !== ys.length || n < 2) return 0;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) ** 2;
    syy += (ys[i] - my) ** 2;
  }
  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : 0;
}
