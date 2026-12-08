/**
 * Learned round 1, part 3a: SPSA fine tuning on the screened coordinates (spec 5b; Spall 1998).
 *
 * Only the `active` coordinates move; the rest stay at the centre. Gains: a_k = a / (A + k + 1)^alpha with alpha
 * 0.602, c_k = c / (k + 1)^gamma. The brief wants c_0 = ln 1.3 shrinking to about ln 1.1 at the last step; with the
 * textbook gamma 0.101 that is impossible (12 steps take ln 1.3 only to ln 1.23), so gamma is solved from the two ends
 * unless the settings give one: gamma = ln(c_0 / c_end) / ln(steps), about 0.41 for 12 steps (hand-off deviation 2).
 * Each pair p of a step has its own Rademacher Delta_p (seeded by block, step, pair); arm+ = theta + c_k Delta_p,
 * arm- = theta - c_k Delta_p. The step's gradient is g_j = mean_p((y+ - y-) / (2 c_k Delta_pj)); the tuned side's
 * wins are maximised: theta += a_k g. No coordinate moves more than `cap` (ln 1.5) from the phase's start, and theta
 * stays inside the bounds. `spsaStep(state, results) -> state` is pure, so any step re-runs from its file.
 * The perturbation is symmetric per coordinate and never clips (round coordinator, 2026-12-05): the arms are centred at
 * m_j = clip(theta_j, lo_j + c_k, hi_j - c_k) with the full c_k (a range narrower than 2 c_k: its midpoint, with
 * c_kj = (hi - lo) / 2). The gradient divides by c_kj; the step moves theta itself, then clips. A coordinate on a bound
 * still reads a gradient and can step back off. The step file records m_j and c_kj (settings.spsaMid, settings.spsaCk).
 */
import { clip, type Space } from './entries';
import { seedOf } from './rng';

export interface SpsaSettings {
  /** Gain numerator and stability constant (set from the pilot). */
  a: number;
  A: number;
  /** Planned steps in the phase (sets gamma when it is not given). */
  steps: number;
  c0: number;
  cEnd: number;
  alpha: number;
  /** When absent, solved from c0, cEnd and steps. */
  gamma?: number;
  /** Largest move of a coordinate from the phase's start (search space). */
  cap: number;
}

export const SPSA_DEFAULTS = { c0: Math.log(1.3), cEnd: Math.log(1.1), alpha: 0.602, cap: Math.log(1.5) } as const;

export interface SpsaState {
  /** Steps already taken in this phase (the next step's k). */
  k: number;
  /** Full search-space point (every coordinate of the side's space). */
  theta: number[];
  /** The phase's starting point (the cap is measured from it). */
  start: number[];
  /** Coordinate indexes SPSA moves (the screen's pass list). */
  active: number[];
  settings: SpsaSettings;
}

export interface SpsaPair {
  /** Delta over the active coordinates (each +1 or -1). */
  delta: readonly number[];
  /** The arm's score: 1 or 0, plus marginEps * margin under the margin objective. */
  plus: number;
  minus: number;
}

export function spsaSettings(s: Partial<SpsaSettings> & { a: number; A: number; steps: number }): SpsaSettings {
  const out = { ...SPSA_DEFAULTS, ...s };
  if (!(out.steps >= 2) && out.gamma === undefined) throw new Error('spsaSettings: gamma needs steps >= 2 or a given gamma');
  return out;
}

export function gammaOf(s: SpsaSettings): number {
  return s.gamma ?? Math.log(s.c0 / s.cEnd) / Math.log(s.steps);
}

/** The gains of step k. */
export function gains(s: SpsaSettings, k: number): { ak: number; ck: number } {
  return { ak: s.a / (s.A + k + 1) ** s.alpha, ck: s.c0 / (k + 1) ** gammaOf(s) };
}

/** a so that the first step moves a coordinate by `firstMove` when its gradient is `gradScale` (pilot helper). */
export function gainFor(firstMove: number, gradScale: number, A: number, alpha = SPSA_DEFAULTS.alpha): number {
  return (firstMove / gradScale) * (A + 1) ** alpha;
}

export function spsaStart(theta: readonly number[], active: readonly number[], settings: SpsaSettings): SpsaState {
  for (const j of active) if (!(j >= 0 && j < theta.length && Number.isInteger(j))) throw new Error(`spsaStart: bad active index ${j}`);
  if (new Set(active).size !== active.length) throw new Error('spsaStart: duplicate active index');
  return { k: 0, theta: [...theta], start: [...theta], active: [...active], settings };
}

/** A pair's Delta seed (stored in the step file). */
export function deltaSeed(block: string, step: number, pair: number): number {
  return seedOf(block, step, pair, 'delta');
}

/** Each active coordinate's arm centre m_j and perturbation c_kj at the state's step (see the header). */
export interface SpsaPerturb {
  mids: number[];
  cks: number[];
}

export function spsaPerturb(state: SpsaState, space: Space): SpsaPerturb {
  const { ck } = gains(state.settings, state.k);
  const mids: number[] = [];
  const cks: number[] = [];
  for (const j of state.active) {
    const { lo, hi } = space.coords[j];
    if (hi - lo < 2 * ck) {
      mids.push((lo + hi) / 2);
      cks.push((hi - lo) / 2);
    } else {
      mids.push(Math.min(hi - ck, Math.max(lo + ck, state.theta[j])));
      cks.push(ck);
    }
  }
  return { mids, cks };
}

/** Both arms of a pair (full search-space points): m_j +/- c_kj Delta_j on the active coordinates, theta elsewhere. */
export function spsaArms(state: SpsaState, delta: readonly number[], perturb: SpsaPerturb): { plus: number[]; minus: number[] } {
  if (delta.length !== state.active.length) throw new Error(`spsaArms: ${delta.length} deltas for ${state.active.length} active`);
  if (perturb.cks.length !== state.active.length || perturb.mids.length !== state.active.length) throw new Error('spsaArms: perturbation length');
  const plus = [...state.theta];
  const minus = [...state.theta];
  state.active.forEach((j, i) => {
    plus[j] = perturb.mids[i] + perturb.cks[i] * delta[i];
    minus[j] = perturb.mids[i] - perturb.cks[i] * delta[i];
  });
  return { plus, minus };
}

export interface SpsaStepOut {
  state: SpsaState;
  /** The step's gradient estimate per active coordinate (win share per search unit). */
  gradient: number[];
  ak: number;
  ck: number;
  /** Active coordinates the cap or the bounds held back this step. */
  held: number[];
  /** Each active coordinate's arm centre and perturbation this step. */
  perturb: SpsaPerturb;
}

/** One SPSA step from the step's pairs (dropped pairs left out by the caller); `perturb` as recorded (default spsaPerturb). */
export function spsaStep(state: SpsaState, pairs: readonly SpsaPair[], space: Space, perturb = spsaPerturb(state, space)): SpsaStepOut {
  const cks = perturb.cks;
  if (pairs.length === 0) throw new Error('spsaStep: no pairs');
  if (space.coords.length !== state.theta.length) throw new Error('spsaStep: space and theta differ in length');
  const { ak, ck } = gains(state.settings, state.k);
  const g = new Array<number>(state.active.length).fill(0);
  for (const p of pairs) {
    if (p.delta.length !== state.active.length) throw new Error('spsaStep: a pair has the wrong Delta length');
    const y = p.plus - p.minus;
    p.delta.forEach((dj, i) => (g[i] += cks[i] > 0 ? y / (2 * cks[i] * dj) : 0));
  }
  for (let i = 0; i < g.length; i++) g[i] /= pairs.length;
  const want = [...state.theta];
  const cap = state.settings.cap;
  state.active.forEach((j, i) => {
    const s = state.start[j];
    want[j] = Math.min(s + cap, Math.max(s - cap, state.theta[j] + ak * g[i]));
  });
  const theta = clip(space, want);
  const held = state.active.filter((j, i) => Math.abs(theta[j] - (state.theta[j] + ak * g[i])) > 1e-12);
  return { state: { ...state, k: state.k + 1, theta }, gradient: g, ak, ck, held, perturb: { mids: [...perturb.mids], cks: [...perturb.cks] } };
}
