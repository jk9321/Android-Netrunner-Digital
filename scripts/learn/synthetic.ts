/**
 * Learned round 1, part 3a: a synthetic noisy "game" for the learned round 1 method tests (part 3 brief 3a): 40 coordinates, 6 with real effects
 * of 1-4 points per +/-50% swing (from the centre), a concave optimum half a swing out, results drawn as Bernoulli
 * pairs with a shared deal effect so the per-pair SD of d is about 0.69 (spec section 2).
 */
import { buildSpace, type Entry, type Space } from './entries';
import { Rng } from './rng';
import { SWING } from './screen';

export const M = 40;
export const REAL = [3, 9, 15, 22, 30, 37];
/** Effect per swing (win share), signed: the optimum is on this side of the centre. */
export const EFFECT = [0.01, -0.015, 0.02, -0.025, 0.03, -0.04];
const DEAL_SD = 0.1;

export function syntheticSpace(): Space {
  const entries: Entry[] = Array.from({ length: M }, (_, j) => ({ id: `n${j}`, placeholder: 2, bounds: [2 / 3, 6], scale: 'log' }));
  return buildSpace(entries);
}

/** Win probability of a search point (centre = ln 2 everywhere) on a deal with effect `deal`. */
export function winProb(x: readonly number[], deal: number): number {
  let p = 0.5 + deal;
  REAL.forEach((j, i) => {
    const u = (x[j] - Math.log(2)) / SWING;
    const e = EFFECT[i];
    // e*u - |e|*u^2: slope e at the centre, optimum at u = 0.5*sign(e), gain |e|/4 there
    p += e * u - Math.abs(e) * u * u;
  });
  return Math.min(0.98, Math.max(0.02, p));
}

/** The noiseless value of a point (deal effect 0). */
export const trueValue = (x: readonly number[]) => winProb(x, 0);

/** Plays a pair: one deal, both arms. */
export function playPair(rng: Rng, plus: readonly number[], minus: readonly number[]): { plus: 0 | 1; minus: 0 | 1 } {
  const deal = DEAL_SD * rng.normal();
  return { plus: rng.bernoulli(winProb(plus, deal)), minus: rng.bernoulli(winProb(minus, deal)) };
}
