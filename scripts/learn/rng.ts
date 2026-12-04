/**
 * Learned round 1, part 3a: seeded randomness for the training harness (no `Math.random`, no clock).
 *
 * Every random draw in a step (a pair's sign vector, SPSA Delta, opponent draw, integer dither) comes from a seed that
 * the step file stores, so any pair's tables can be rebuilt from the file alone. `seedOf` turns named parts
 * (block, step, pair, purpose) into a 32-bit seed; `Rng` is a small splitmix32 stream over that seed.
 */

/** FNV-1a over the parts joined by '|', as an unsigned 32-bit seed. Same parts, same seed, on every machine. */
export function seedOf(...parts: (string | number)[]): number {
  const text = parts.join('|');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export class Rng {
  private s: number;
  private spare: number | null = null;

  constructor(seed: number) {
    this.s = seed >>> 0;
  }

  /** splitmix32: a uniform 32-bit integer. */
  nextU32(): number {
    this.s = (this.s + 0x9e3779b9) | 0;
    let z = this.s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b);
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35);
    return (z ^ (z >>> 16)) >>> 0;
  }

  /** Uniform in [0, 1). */
  next(): number {
    return this.nextU32() / 4294967296;
  }

  /** +1 or -1 with even odds (Rademacher). */
  sign(): 1 | -1 {
    return this.nextU32() & 1 ? 1 : -1;
  }

  /** Standard normal (Box-Muller, the second value kept for the next call). */
  normal(): number {
    if (this.spare !== null) {
      const v = this.spare;
      this.spare = null;
      return v;
    }
    const u = 1 - this.next(); // (0, 1]
    const v = this.next();
    const r = Math.sqrt(-2 * Math.log(u));
    this.spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  }

  /** True with probability p. */
  bernoulli(p: number): 0 | 1 {
    return this.next() < p ? 1 : 0;
  }
}

/** A Rademacher vector of length n from one seed. */
export function signVector(seed: number, n: number): number[] {
  const rng = new Rng(seed);
  return Array.from({ length: n }, () => rng.sign());
}
