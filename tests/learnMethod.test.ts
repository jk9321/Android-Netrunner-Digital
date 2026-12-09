/**
 * Learned round 1, part 3a: the training harness's method code (scripts/learn/). Pure functions over plain data,
 * seeded; the synthetic noisy function lives in tests/learnSynthetic.ts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSpace, clip, ditherRound, linearUnit, parseEntries, sideEntries, toSearch, toValues, type Entry } from '../scripts/learn/entries';
import { checkRead, keepRead } from '../scripts/learn/keep';
import { FAMILY_SIGMA, opponentFor, opponentTable } from '../scripts/learn/opponent';
import { Rng, seedOf, signVector } from '../scripts/learn/rng';
import { pilotRead, pilotSigns, screenArms, screenRead, signSeed, SWING, symmetricSwings } from '../scripts/learn/screen';
import { deltaSeed, gainFor, gains, spsaArms, spsaPerturb, spsaSettings, spsaStart, spsaStep } from '../scripts/learn/spsa';
import { benjaminiHochberg, twoSidedP } from '../scripts/learn/stats';
import { planStep, summariseStep } from '../scripts/learn/step';
import { pairOutcome, parseStepFile, readStepFile, rebuildPair, stepPath, writeStepFile, type StepFile } from '../scripts/learn/stepfile';
import { EFFECT, M, playPair, REAL, syntheticSpace, trueValue } from '../scripts/learn/synthetic';

const SHA = 'a'.repeat(40);

const mixed: Entry[] = [
  { id: 'click', placeholder: 2, bounds: [1, 6], scale: 'log' },
  { id: 'share', placeholder: 0.3, bounds: [0, 1], scale: 'linear' },
  { id: 'depth', placeholder: 3, bounds: [1, 9], scale: 'int' },
  { id: 'step1', placeholder: 1, bounds: [0.5, 3], scale: 'log', group: 'steps' },
  { id: 'step2', placeholder: 4, bounds: [1, 8], scale: 'log', group: 'steps' },
  { id: 'step3', placeholder: 6, bounds: [2, 18], scale: 'int', group: 'steps' },
];

describe('learn rng and stats', () => {
  it('seeds are stable and draws repeat', () => {
    expect(seedOf('runner', 3, 7, 'sign')).toBe(seedOf('runner', 3, 7, 'sign'));
    expect(seedOf('runner', 3, 7, 'sign')).not.toBe(seedOf('runner', 3, 8, 'sign'));
    expect(signVector(42, 20)).toEqual(signVector(42, 20));
    const r = new Rng(1);
    let s = 0;
    for (let i = 0; i < 20000; i++) s += r.sign();
    expect(Math.abs(s / 20000)).toBeLessThan(0.03);
  });
  it('p values and Benjamini-Hochberg', () => {
    expect(twoSidedP(1.959964)).toBeCloseTo(0.05, 4);
    expect(twoSidedP(0)).toBeCloseTo(1, 6);
    // BH: sorted 0.001, 0.008, 0.039, 0.041, 0.6 at q 0.1 with m 5: thresholds 0.02, 0.04, 0.06, 0.08, 0.1 -> first 4 pass
    expect(benjaminiHochberg([0.6, 0.041, 0.001, 0.039, 0.008], 0.1)).toEqual([1, 2, 3, 4]);
    expect(benjaminiHochberg([0.5, 0.9], 0.1)).toEqual([]);
  });
});

describe('learn entries and search space', () => {
  it('rejects bad entries', () => {
    expect(() => parseEntries([{ id: 'x', placeholder: 1, bounds: [0, 2], scale: 'log' }])).toThrow(/lo > 0/);
    expect(() => parseEntries([{ id: 'x', placeholder: 5, bounds: [1, 2], scale: 'log' }])).toThrow(/outside/);
    expect(() => parseEntries([{ id: 'x', placeholder: 1.5, bounds: [1, 2], scale: 'int' }])).toThrow(/integer/);
    expect(() => parseEntries([{ id: 'x', placeholder: 1, bounds: [1, 2], scale: 'cubic' }])).toThrow(/scale/);
    expect(() => parseEntries([mixed[0], mixed[0]])).toThrow(/duplicate/);
  });
  it('one coordinate per group or entry; the placeholders round-trip', () => {
    const space = buildSpace(mixed);
    expect(space.coords.map(c => c.name)).toEqual(['click', 'share', 'depth', 'group:steps']);
    const x = toSearch(space);
    expect(x[0]).toBeCloseTo(Math.log(2));
    expect(x[1]).toBeCloseTo(0.3 / linearUnit(mixed[1]));
    expect(x[3]).toBeCloseTo(0);
    expect(toValues(space, x, 7)).toEqual({ click: 2, share: 0.3, depth: 3, step1: 1, step2: 4, step3: 6 });
  });
  it('a group coordinate moves every member by the same factor, inside the shared bounds', () => {
    const space = buildSpace(mixed);
    const g = space.coords[3];
    // intersection: step1 [0.5, 3] -> ln(0.5)..ln(3); step2 [1/4, 2]; step3 [1/3, 3] -> ln(0.5)..ln(2)
    expect(g.lo).toBeCloseTo(Math.log(0.5));
    expect(g.hi).toBeCloseTo(Math.log(2));
    const x = toSearch(space);
    x[3] = Math.log(1.5);
    const v = toValues(space, x);
    expect(v.step1).toBeCloseTo(1.5);
    expect(v.step2).toBeCloseTo(6);
    expect(v.step3).toBe(9); // int member: 6 * 1.5 rounds to 9
    expect(toSearch(space, v)[3]).toBeCloseTo(Math.log(1.5));
  });
  it('a group with linear members moves every member by the same search step, inside the shared bounds', () => {
    const es: Entry[] = [
      { id: 'slope', placeholder: 2, bounds: [1, 6], scale: 'log', group: 'slide', sides: ['corp', 'runner'] },
      { id: 'share', placeholder: 0.3, bounds: [0, 1], scale: 'linear', group: 'slide', sides: ['corp', 'runner'] },
      { id: 'cap', placeholder: 4, bounds: [1, 12], scale: 'int', group: 'slide', sides: ['corp', 'runner'] },
      { id: 'brokeSlope', placeholder: 0.8, bounds: [0, 2], scale: 'linear', group: 'slide', sides: ['corp'] },
    ];
    const space = buildSpace(es);
    expect(space.coords.map(c => c.name)).toEqual(['group:slide']);
    const uShare = linearUnit(es[1]);
    const uBroke = linearUnit(es[3]);
    // intersection in search units: slope ln(1/2)..ln(3); share -0.3/u..0.7/u; cap ln(1/4)..ln(3); broke -0.8/u..1.2/u
    expect(space.coords[0].lo).toBeCloseTo(Math.max(Math.log(0.5), -0.3 / uShare, Math.log(0.25), -0.8 / uBroke));
    expect(space.coords[0].hi).toBeCloseTo(Math.min(Math.log(3), 0.7 / uShare, Math.log(3), 1.2 / uBroke));
    const x = [0.2];
    const v = toValues(space, x);
    expect(v.slope).toBeCloseTo(2 * Math.exp(0.2));
    expect(v.share).toBeCloseTo(0.3 + 0.2 * uShare);
    expect(v.brokeSlope).toBeCloseTo(0.8 + 0.2 * uBroke);
    expect(v.cap).toBe(Math.round(4 * Math.exp(0.2)));
    expect(toSearch(space, toValues(space, [0.15]))[0]).toBeCloseTo(0.15, 1);
    expect(toSearch(space)).toEqual([0]);
    // a side's space holds only that side's members: the Runner's coordinate leaves brokeSlope out
    const runner = buildSpace(sideEntries(es, 'runner'));
    expect(runner.coords[0].members).toEqual(['slope', 'share', 'cap']);
    expect(toValues(runner, [0.2]).brokeSlope).toBeUndefined();
    expect(buildSpace(sideEntries(es, 'corp')).coords[0].members).toContain('brokeSlope');
  });
  it('clipping holds on every scale', () => {
    const space = buildSpace(mixed);
    const far = clip(space, [10, 10, 10, 10]);
    space.coords.forEach((c, i) => expect(far[i]).toBe(c.hi));
    const v = toValues(space, [-10, -10, -10, -10], 3);
    expect(v).toEqual({ click: 1, share: 0, depth: 1, step1: 0.5, step2: 2, step3: 3 });
    const v2 = toValues(space, [10, 10, 10, 10], 3);
    expect(v2).toEqual({ click: 6, share: 1, depth: 9, step1: 2, step2: 8, step3: 12 });
  });
  it('dithered rounding is unbiased and the same in both arms of a pair', () => {
    for (const v of [2.3, 4.5, 7.9]) {
      const r = new Rng(seedOf('dither-test', v));
      let s = 0;
      const n = 40000;
      for (let i = 0; i < n; i++) s += ditherRound(v, r.next());
      expect(Math.abs(s / n - v)).toBeLessThan(0.01);
    }
    const space = buildSpace(mixed);
    const x = toSearch(space);
    x[2] = Math.log(4.4);
    const counts = new Map<number, number>();
    for (let p = 0; p < 4000; p++) {
      const seed = seedOf('b', 0, p, 'dither');
      const a = toValues(space, x, seed).depth;
      expect(toValues(space, x, seed).depth).toBe(a);
      counts.set(a, (counts.get(a) ?? 0) + 1);
    }
    const meanDepth = [...counts].reduce((s, [k, c]) => s + k * c, 0) / 4000;
    expect(Math.abs(meanDepth - 4.4)).toBeLessThan(0.03);
  });
  it('picks a side by sides', () => {
    const es: Entry[] = [
      { ...mixed[0], sides: ['runner'] },
      { ...mixed[1], sides: ['corp'] },
      mixed[2],
    ];
    expect(sideEntries(es, 'runner').map(e => e.id)).toEqual(['click', 'depth']);
  });
});

/** One synthetic screen of `pairs` pairs at the centre; returns the pass list. */
function syntheticScreen(seed: number, pairs: number) {
  const space = syntheticSpace();
  const centre = toSearch(space);
  const rng = new Rng(seedOf('screen-test', seed));
  const played = [];
  for (let p = 0; p < pairs; p++) {
    const signs = signVector(signSeed(`syn${seed}`, 0, p), M);
    const arms = screenArms(centre, signs);
    played.push({ signs, ...playPair(rng, clip(space, arms.plus), clip(space, arms.minus)) });
  }
  return screenRead(
    played,
    space.coords.map(c => c.name),
  );
}

describe('learn screen (5a)', () => {
  it('finds the 6 real effects at 10,000 pairs with few false positives (50 seeds)', { timeout: 30_000 }, () => {
    const seeds = 50;
    let allFound = 0;
    let fpAtMost1 = 0;
    let foundSum = 0;
    let fpSum = 0;
    let both = 0;
    let sdSum = 0;
    const real = new Set(REAL.map(j => `n${j}`));
    const missed = new Map<string, number>();
    for (let s = 0; s < seeds; s++) {
      const r = syntheticScreen(s, 10000);
      const found = r.passed.filter(n => real.has(n)).length;
      const fp = r.passed.length - found;
      foundSum += found;
      fpSum += fp;
      sdSum += r.residualSd;
      if (found === 6) allFound++;
      if (fp <= 1) fpAtMost1++;
      if (found === 6 && fp <= 1) both++;
      for (const n of real) if (!r.passed.includes(n)) missed.set(n, (missed.get(n) ?? 0) + 1);
      if (s === 0) {
        // the effect reads -50% to +50%: about 2 x the per-swing effect, SE about 0.69 points
        REAL.forEach((j, i) => expect(Math.abs(r.effects[j].beta - 200 * EFFECT[i])).toBeLessThan(3.5 * r.effects[j].se));
        expect(r.effects[0].se).toBeGreaterThan(0.6);
        expect(r.effects[0].se).toBeLessThan(0.75);
      }
    }
    const report = {
      seeds,
      allSixFound: allFound / seeds,
      atMostOneFalsePositive: fpAtMost1 / seeds,
      bothTogether: both / seeds,
      meanFound: foundSum / seeds,
      meanFalsePositives: fpSum / seeds,
      meanResidualSd: sdSum / seeds,
      missedBy: Object.fromEntries(missed),
    };
    console.info('screen synthetic', JSON.stringify(report));
    expect(report.meanResidualSd).toBeGreaterThan(0.64);
    expect(report.meanResidualSd).toBeLessThan(0.74);
    // at most 1 false positive in most seeds (BH at 10% with 6 true finds expects about 0.7 false ones)
    expect(report.atMostOneFalsePositive).toBeGreaterThanOrEqual(0.75);
    expect(report.meanFalsePositives).toBeLessThan(1.2);
    // effects of 1.5-4 points per swing (z >= 4.4) are found in nearly every seed; the 1-point effect (beta 2 points,
    // z about 2.9) only in about two seeds of three: the screen's resolution at 10,000 pairs (hand-off, gaps)
    for (const j of REAL.slice(1)) expect(missed.get(`n${j}`) ?? 0).toBeLessThanOrEqual(2);
    expect(missed.get(`n${REAL[0]}`) ?? 0).toBeLessThanOrEqual(25);
  });
  it('a bound nearer than ln 1.5 gets a symmetric swing of its own, recorded, and its effect read over it', () => {
    const es: Entry[] = [
      { id: 'near', placeholder: 2, bounds: [1, 2.2], scale: 'log' }, // upper bound x1.1 away
      { id: 'atLo', placeholder: 2, bounds: [2, 6], scale: 'log' }, // sits on its lower bound
      { id: 'free', placeholder: 2, bounds: [0.5, 8], scale: 'log' },
      ...Array.from({ length: 5 }, (_, j) => ({ id: `pad${j}`, placeholder: 2, bounds: [0.5, 8] as [number, number], scale: 'log' as const })),
    ];
    const space = buildSpace(es);
    const centre = toSearch(space);
    const sw = symmetricSwings(space, centre);
    expect(sw[0]).toBeCloseTo(Math.log(1.1), 12);
    expect(sw[1]).toBe(0);
    expect(sw[2]).toBeCloseTo(Math.log(1.5), 12);
    const rng = new Rng(77);
    const pairs = Array.from({ length: 6000 }, (_, p) => {
      const signs = signVector(signSeed('bound', 0, p), es.length);
      const arms = screenArms(centre, signs, sw);
      // symmetric: neither arm leaves the bounds, so toValues clips nothing
      for (const x of [arms.plus, arms.minus]) expect(clip(space, x)).toEqual(x);
      expect(arms.plus[0] - centre[0]).toBeCloseTo(centre[0] - arms.minus[0], 12);
      // win share rises 5 points per search unit of `near` (and would on atLo, which cannot move)
      const win = (x: number[]) => 0.5 + 0.05 * ((x[0] - centre[0]) / Math.log(1.1)) + 0.05 * ((x[1] - centre[1]) / Math.log(1.1));
      return { signs, plus: rng.bernoulli(win(arms.plus)), minus: rng.bernoulli(win(arms.minus)) };
    });
    const r = screenRead(pairs, es.map(e => e.id), 0.1, sw);
    // -swing to +swing of `near` is 2 x 5 = 10 points
    expect(r.effects[0].swing).toBeCloseTo(Math.log(1.1), 12);
    expect(Math.abs(r.effects[0].beta - 10)).toBeLessThan(3 * r.effects[0].se);
    expect(r.effects[0].pass).toBe(true);
    expect(r.effects[1]).toMatchObject({ swing: 0, beta: 0, p: 1, pass: false });
    // the screen's step file records every coordinate's swing, and rebuilds the arms with them
    const f = planStep({ block: 'b', step: 1, kind: 'screen', sha: 'c'.repeat(40), side: 'runner', tuned: { entries: es, published: toValues(space, centre) }, opponent: { entries: es, published: toValues(space, centre) }, theta: centre, settings: {}, deals: [{ corp: 'x', runner: 'y', seed: 1 }] });
    expect(f.settings.swings).toEqual(sw);
    const signs = signVector(f.pairs[0].perturb.kind === 'sign' ? f.pairs[0].perturb.seed : 0, es.length);
    expect(rebuildPair(f, 0).plus).toEqual(toValues(space, screenArms(centre, signs, sw).plus, f.pairs[0].dither, f.tuned.published));
  });
  it('the pilot read sees signal at +/-50% and none when nothing matters', () => {
    const space = syntheticSpace();
    const centre = toSearch(space);
    const signs = pilotSigns('pilot-test', 16, M);
    const run = (scale: number, seed: number) => {
      const rng = new Rng(seed);
      return signs.map(s => {
        const arms = screenArms(centre, s, SWING * scale);
        return Array.from({ length: 96 }, () => {
          const r = playPair(rng, clip(space, arms.plus), clip(space, arms.minus));
          return r.plus - r.minus;
        });
      });
    };
    const signal = pilotRead(run(1, 11));
    const none = pilotRead(run(0, 12));
    console.info('pilot synthetic', JSON.stringify({ signal: { excess: signal.excess, se: signal.excessSe }, none: { excess: none.excess, se: none.excessSe } }));
    // true signal: var of 2 * sum(e_j s_j) = 4 * sum(e^2) ~ 0.0158, i.e. 158 points^2
    expect(signal.excess).toBeGreaterThan(2 * signal.excessSe);
    expect(Math.abs(none.excess)).toBeLessThan(3 * none.excessSe);
    expect(signal.pairSd).toBeGreaterThan(0.6);
  });
});

describe('learn SPSA (5b)', () => {
  it('c runs from ln 1.3 to about ln 1.1 over the planned steps', () => {
    const s = spsaSettings({ a: 1, A: 1, steps: 12 });
    expect(gains(s, 0).ck).toBeCloseTo(Math.log(1.3), 10);
    expect(gains(s, 11).ck).toBeCloseTo(Math.log(1.1), 10);
    expect(gains(s, 0).ak).toBeCloseTo(1 / 2 ** 0.602, 10);
    expect(gainFor(0.1, 0.05, 1)).toBeCloseTo(2 * 2 ** 0.602, 10);
  });
  it('moves toward the optimum over 12 steps of 1,800 pairs', () => {
    const space = syntheticSpace();
    const centre = toSearch(space);
    const optimum = [...centre];
    REAL.forEach((j, i) => (optimum[j] += 0.5 * SWING * Math.sign(EFFECT[i])));
    const best = trueValue(optimum) - trueValue(centre);
    const seeds = 12;
    const gainsGot: number[] = [];
    let closer = 0;
    for (let s = 0; s < seeds; s++) {
      const settings = spsaSettings({ a: gainFor(0.1, 0.05, 1), A: 1, steps: 12 });
      let st = spsaStart(centre, REAL, settings);
      const rng = new Rng(seedOf('spsa-test', s));
      for (let k = 0; k < 12; k++) {
        const pairs = Array.from({ length: 1800 }, (_, p) => {
          const delta = signVector(deltaSeed(`syn${s}`, k, p), REAL.length);
          const arms = spsaArms(st, delta, spsaPerturb(st, space));
          return { delta, ...playPair(rng, clip(space, arms.plus), clip(space, arms.minus)) };
        });
        const out = spsaStep(st, pairs, space);
        // untouched coordinates stay at the centre; the cap holds
        out.state.theta.forEach((v, j) => {
          if (!REAL.includes(j)) expect(v).toBe(centre[j]);
          expect(Math.abs(v - centre[j])).toBeLessThanOrEqual(Math.log(1.5) + 1e-12);
        });
        st = out.state;
      }
      gainsGot.push(trueValue(st.theta) - trueValue(centre));
      const dist = (x: number[]) => Math.hypot(...REAL.map(j => x[j] - optimum[j]));
      if (dist(st.theta) < dist(centre)) closer++;
    }
    const meanGain = gainsGot.reduce((a, b) => a + b, 0) / seeds;
    console.info(
      'spsa synthetic',
      JSON.stringify({ seeds, bestGainPoints: best * 100, meanGainPoints: meanGain * 100, minGainPoints: Math.min(...gainsGot) * 100, closer: closer / seeds }),
    );
    expect(closer / seeds).toBeGreaterThanOrEqual(0.9);
    expect(meanGain).toBeGreaterThan(0.6 * best);
  });
  it('SPSA arms centre at clip(theta, lo + c, hi - c) with the full c_k; a coordinate on its bound reads a gradient and steps back in', () => {
    const es: Entry[] = [
      { id: 'near', placeholder: 2, bounds: [1, 2.2], scale: 'log' }, // x1.1 from its upper bound, c_0 is ln 1.3
      { id: 'atHi', placeholder: 6, bounds: [2, 6], scale: 'log' }, // on its upper bound
      { id: 'free', placeholder: 2, bounds: [0.5, 8], scale: 'log' },
      { id: 'tight', placeholder: 2, bounds: [1.8, 2.3], scale: 'log' }, // narrower than 2 c_0
    ];
    const space = buildSpace(es);
    const centre = toSearch(space);
    const c0 = Math.log(1.3);
    const st = spsaStart(centre, [0, 1, 2, 3], spsaSettings({ a: 0.4, A: 1, steps: 12 }));
    const p = spsaPerturb(st, space);
    expect(p.cks.slice(0, 3)).toEqual([c0, c0, c0]);
    expect(p.mids[0]).toBeCloseTo(Math.log(2.2) - c0, 12);
    expect(p.mids[1]).toBeCloseTo(Math.log(6) - c0, 12);
    expect(p.mids[2]).toBe(centre[2]);
    expect(p.mids[3]).toBeCloseTo((Math.log(1.8) + Math.log(2.3)) / 2, 12);
    expect(p.cks[3]).toBeCloseTo((Math.log(2.3) - Math.log(1.8)) / 2, 12);
    for (const d of [[1, 1, -1, 1], [-1, -1, 1, -1]]) {
      const arms = spsaArms(st, d, p);
      for (const x of [arms.plus, arms.minus]) expect(clip(space, x)).toEqual(x);
    }
    // atHi sits on its upper bound with its optimum inside (wins fall with x): it reads a gradient and moves inward
    const rng = new Rng(9);
    let state = st;
    for (let k = 0; k < 4; k++) {
      const pk = spsaPerturb(state, space);
      const pairs = Array.from({ length: 2000 }, (_, i) => {
        const delta = signVector(deltaSeed('atHi', k, i), 4);
        const arms = spsaArms(state, delta, pk);
        const win = (x: number[]) => 0.5 - 0.3 * (x[1] - Math.log(4));
        return { delta, plus: rng.bernoulli(win(arms.plus)), minus: rng.bernoulli(win(arms.minus)) };
      });
      const out = spsaStep(state, pairs, space, pk);
      if (k === 0) expect(out.gradient[1]).toBeLessThan(0);
      expect(out.perturb).toEqual(pk);
      state = out.state;
    }
    expect(state.theta[1]).toBeLessThan(centre[1] - 0.05);
    // the step file records m_j and c_kj and rebuilds the arms with them
    const pub = toValues(space, centre);
    const f = planStep({ block: 'b', step: 2, kind: 'spsa', sha: 'd'.repeat(40), side: 'runner', tuned: { entries: es, published: pub }, opponent: { entries: es, published: pub }, theta: centre, settings: { spsa: st }, deals: [{ corp: 'x', runner: 'y', seed: 1 }] });
    expect(f.settings.spsaMid).toEqual(p.mids);
    expect(f.settings.spsaCk).toEqual(p.cks);
    const d = signVector(deltaSeed('b', 2, 0), 4);
    expect(rebuildPair(f, 0).plus).toEqual(toValues(space, spsaArms(st, d, p).plus, f.pairs[0].dither, pub));
  });
  it('the cap and the bounds hold back a big gradient', () => {
    const space = syntheticSpace();
    const centre = toSearch(space);
    const st = spsaStart(centre, [0, 1], spsaSettings({ a: 100, A: 0, steps: 12 }));
    const out = spsaStep(st, [{ delta: [1, -1], plus: 1, minus: 0 }], space);
    expect(out.state.theta[0]).toBeCloseTo(centre[0] + Math.log(1.5));
    expect(out.state.theta[1]).toBeCloseTo(centre[1] - Math.log(1.5));
    expect(out.held).toEqual([0, 1]);
    expect(out.state.k).toBe(1);
    expect(st.k).toBe(0); // pure: the input state is unchanged
  });
});

describe('learn opponent family (D4)', () => {
  const space = buildSpace(mixed);
  const published = toValues(space, toSearch(space));
  it('alternates published and drawn pairs; a draw depends only on its seed', () => {
    expect(opponentFor('r', 2, 0).kind).toBe('published');
    expect(opponentFor('r', 2, 1).kind).toBe('draw');
    expect(opponentTable(space, published, { kind: 'published' })).toEqual(published);
    const pick = opponentFor('r', 2, 5);
    expect(opponentTable(space, published, pick)).toEqual(opponentTable(space, published, pick));
    expect(opponentTable(space, published, pick)).not.toEqual(opponentTable(space, published, opponentFor('r', 2, 7)));
    // the draw is a new played table; the published table it is drawn around is left as it was
    const before = { ...published };
    opponentTable(space, published, pick);
    expect(published).toEqual(before);
  });
  it('about 95% of draws fall within +/-25% (log)', () => {
    let inside = 0;
    let all = 0;
    for (let p = 1; p < 4000; p += 2) {
      const t = opponentTable(space, published, opponentFor('fam', 0, p));
      const f = t.click / published.click;
      all++;
      if (f <= 1.25 && f >= 1 / 1.25) inside++;
    }
    expect(FAMILY_SIGMA).toBeCloseTo(Math.log(1.25) / 1.96, 12);
    expect(Math.abs(inside / all - 0.95)).toBeLessThan(0.02);
  });
});

describe('learn keep test and check (D5)', () => {
  it('pairOutcome: a capped arm loses, both capped drops, no result drops', () => {
    const arm = (result: 0 | 1 | null, capped = false) => ({ result, seconds: 60, capped });
    const pair = (plus: ReturnType<typeof arm>, minus: ReturnType<typeof arm>) =>
      ({ index: 0, deal: { corp: 'c', runner: 'r', seed: 1 }, perturb: { kind: 'none' }, opponent: { kind: 'published' }, dither: 0, plus, minus }) as const;
    expect(pairOutcome(pair(arm(1), arm(0)))).toEqual({ plus: 1, minus: 0 });
    expect(pairOutcome(pair(arm(1, true), arm(0)))).toEqual({ plus: 0, minus: 0 });
    expect(pairOutcome(pair(arm(null, true), arm(1)))).toEqual({ plus: 0, minus: 1 });
    expect(pairOutcome(pair(arm(1, true), arm(1, true)))).toBeNull();
    expect(pairOutcome(pair(arm(null), arm(1)))).toBeNull();
  });
  it('keeps a clear gain and refuses a gain that one read contradicts', () => {
    const rng = new Rng(5);
    const make = (n: number, pWin: number, opponent: 'published' | 'draw', heldOut: boolean) =>
      Array.from({ length: n }, () => ({ opponent, heldOut, d: rng.bernoulli(pWin) - rng.bernoulli(0.5) }));
    // a 6-point gain on 3,000 pairs per read (the held-out read alone needs about this many: at 1,000 pairs its SE is
    // about 2.2 points and a real +3 gain fails its -1 floor about half the time)
    const good = [...make(3000, 0.56, 'published', false), ...make(3000, 0.56, 'draw', false), ...make(3000, 0.56, 'draw', true)];
    const k = keepRead(good);
    expect(k.keep).toBe(true);
    expect(k.combined.mean).toBeGreaterThan(3);
    const bad = [...make(3000, 0.58, 'published', false), ...make(3000, 0.58, 'draw', false), ...make(1000, 0.4, 'draw', true)];
    const k2 = keepRead(bad);
    expect(k2.keep).toBe(false);
    expect(k2.reasons.join(' ')).toMatch(/held-out/);
    expect(keepRead(make(500, 0.7, 'published', false)).reasons.join(' ')).toMatch(/family: .*no pairs/);
  });
  it('the check stops only when the whole 2-SE interval is below -2 points', () => {
    const ds = (wins: number, losses: number, n: number) => [...Array(wins).fill(1), ...Array(losses).fill(-1), ...Array(n - wins - losses).fill(0)];
    expect(checkRead(ds(300, 450, 1500)).stop).toBe(true); // -10 points, SE ~1.8
    expect(checkRead(ds(400, 430, 1500)).stop).toBe(false); // -2 points
  });
});

describe('learn step files', () => {
  const tuned = { entries: mixed, published: toValues(buildSpace(mixed), toSearch(buildSpace(mixed))) };
  const oppEntries: Entry[] = [
    { id: 'o1', placeholder: 3, bounds: [1, 9], scale: 'log' },
    { id: 'o2', placeholder: 2, bounds: [1, 5], scale: 'int' },
  ];
  const opponent = { entries: oppEntries, published: { o1: 3, o2: 2 } };
  const deals = Array.from({ length: 8 }, (_, i) => ({ corp: 'HB SG', runner: 'Zahya', seed: 1000 + i, heldOut: i >= 6 }));
  const centre = toSearch(buildSpace(mixed));
  const fill = (f: StepFile, seed: number) => {
    const r = new Rng(seed);
    f.pairs.forEach(p => {
      p.plus = { result: r.bernoulli(0.5), seconds: 55, capped: false };
      p.minus = { result: r.bernoulli(0.5), seconds: 57, capped: false };
    });
    f.pairs[1].plus.capped = true;
    return f;
  };

  it('round-trips through disk and rebuilds both arms of any pair from the file alone', () => {
    const settings = spsaSettings({ a: 2, A: 1, steps: 12 });
    const st = spsaStart(centre, [0, 2, 3], settings);
    const file = fill(planStep({ block: 'runner', step: 4, kind: 'spsa', sha: SHA, side: 'runner', tuned, opponent, theta: centre, settings: { spsa: st }, deals }), 3);
    const dir = mkdtempSync(join(tmpdir(), 'learn-'));
    try {
      const path = join(dir, stepPath('runner', 4));
      writeStepFile(path, file);
      const back = readStepFile(path);
      expect(back).toEqual(file);
      for (let i = 0; i < back.pairs.length; i++) {
        const r = rebuildPair(back, i);
        expect(r).toEqual(rebuildPair(file, i));
        // by hand: theta +/- c_0 Delta on the active coordinates, the pair's dither in both arms
        const delta = signVector(deltaSeed('runner', 4, i), 3);
        const arms = spsaArms(st, delta, spsaPerturb(st, buildSpace(mixed)));
        const space = buildSpace(mixed);
        expect(r.plus).toEqual(toValues(space, arms.plus, back.pairs[i].dither, tuned.published));
        expect(r.minus).toEqual(toValues(space, arms.minus, back.pairs[i].dither, tuned.published));
        expect(r.plus.share).toBe(tuned.published.share); // an inactive coordinate stays at the centre
        expect(r.opponent).toEqual(opponentTable(buildSpace(oppEntries), opponent.published, back.pairs[i].opponent));
        if (i % 2 === 0) expect(r.opponent).toEqual(opponent.published);
      }
      const sum = summariseStep(back);
      expect(sum.capped).toEqual({ plus: 1, minus: 0, both: 0 });
      expect(sum.spsa!.next.k).toBe(1);
      expect(sum.read).toBe(8);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('screen and pilot pairs rebuild to centre +/- swing * signs', () => {
    const f = planStep({ block: 'runner', step: 1, kind: 'screen', sha: SHA, side: 'runner', tuned, opponent, theta: centre, settings: {}, deals });
    const signs = signVector(signSeed('runner', 1, 3), 4);
    const space = buildSpace(mixed);
    expect(rebuildPair(f, 3).plus).toEqual(toValues(space, screenArms(centre, signs).plus, f.pairs[3].dither, tuned.published));
    const pilot = planStep({ block: 'runner', step: 0, kind: 'pilot', sha: SHA, side: 'runner', tuned, opponent, theta: centre, settings: {}, deals, vectors: 2 });
    expect(pilot.pairs[0].perturb).toEqual(pilot.pairs[2].perturb);
    expect(pilot.pairs[0].perturb).not.toEqual(pilot.pairs[1].perturb);
    expect(summariseStep(fill(pilot, 9)).pilot!.vectors).toBe(2);
  });
  it('check and keep files play the new table against the start', () => {
    const newer = [...centre];
    newer[0] += 0.2;
    const f = fill(planStep({ block: 'runner', step: 14, kind: 'keep', sha: SHA, side: 'runner', tuned, opponent, theta: newer, start: centre, settings: {}, deals }), 4);
    const space = buildSpace(mixed);
    expect(rebuildPair(f, 0).plus.click).toBeCloseTo(2 * Math.exp(0.2));
    expect(rebuildPair(f, 0).minus).toEqual(toValues(space, centre, f.pairs[0].dither, tuned.published));
    const k = summariseStep(f).keep!;
    expect(k.heldOut.n).toBe(2);
    expect(k.combined.n).toBe(8);
  });
  it('rejects a short SHA, a wrong version and a mismatched perturbation', () => {
    const f = planStep({ block: 'runner', step: 1, kind: 'screen', sha: SHA, side: 'runner', tuned, opponent, theta: centre, settings: {}, deals });
    expect(() => parseStepFile({ ...f, sha: 'abc123' })).toThrow(/SHA/);
    expect(() => parseStepFile({ ...f, version: 2 })).toThrow(/version/);
    expect(() => parseStepFile({ ...f, kind: 'spsa' })).toThrow(/spsa/);
    expect(() => parseStepFile({ ...f, kind: 'keep' })).toThrow(/start/);
    expect(parseStepFile(JSON.parse(JSON.stringify(f)))).toEqual(f);
  });
});
