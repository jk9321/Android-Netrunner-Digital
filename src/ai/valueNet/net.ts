/**
 * Level-up step 2 feasibility, stage B (plan https://claude.ai/artifact/Rm5wLVUzXc32VE3PCS46M8 rev 2.1, "Stage B"): the
 * frozen stage A net (N-plus: a correction to M-eval's logit) in play, as the Corp's chance to win from a board. On the
 * never-merging branch ai-value-net-feas only, behind plan.valueNetJudge / plan.valueNetScreen (both off by default).
 *
 * netCorpWin reads a board inside the caller's frame, which must be the Corp planner's leaf frame on that board
 * (turnPlanner.ts lineLeaf: the decision's frame, frozen, the line's known hand), exactly as stage A0 read it
 * (scripts/value-net-feas/collect.ts, encode.ts Encoder.read): evaluate as the leaf reads it, its parts in the leaves frame,
 * and the Corp-view card inputs (encode.ts). `kind`: 1 at a Corp line end (A0's C1), 0 at a reply-sample end (C2).
 * A board with a winner is 1 or 0; the Corp decking on the board (evaluate's deck-out branch) enters as M-eval's flag.
 */
import type { GameState, SideCode } from '../../core';
import * as core from '../../core';
import * as helpers from '../../core/engine/helpers';
import { evaluate, evaluateParts } from '../evaluate';
import * as hidden from '../hiddenPool';
import * as hv from '../handValues';
import { plan, pricing, withPricing } from '../pricing';
import * as runs from '../runs';
import * as syn from '../synergyTags';
import { sideCards } from '../valueModel';
import { Encoder, type Loaded } from './encode';
import WEIGHTS from './weights.json';

export type Weights = {
  side: string;
  names: string[];
  T: number;
  meval: { mean: number[]; sd: number[]; coef: number[] };
  nplus: { mean: number[]; sd: number[]; W1: number[][]; b1: number[]; W2: number[]; b2: number };
};
const W = WEIGHTS as unknown as Weights;
const T: Loaded = { ai: null, po: null, core, decks: null, hv, evaluate: null, hidden, reply: null, planner: null, pricing: null, runs, syn, helpers, clear: () => undefined };

/** The encoder of a game (its decklists read once, from every card each side owns: the decklists both sides know). */
const encoders = new Map<string, Encoder>();
function encoderOf(state: GameState): Encoder {
  let e = encoders.get(state.id);
  if (!e) {
    const codes = (side: SideCode) => sideCards(state, side).map(c => c.cardCode);
    e = new Encoder(T, codes('corp'), codes('runner'));
    if (encoders.size > 64) encoders.clear();
    encoders.set(state.id, e);
  }
  return e;
}
const profiles = new WeakMap<Encoder, number[]>();

/** train.py Std: standardized inputs clipped to +-8. */
const clipZ = (z: number) => Math.max(-8, Math.min(8, z));
const sig = (z: number) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));

/** Net-timing tally (ms and reads), for the fire count and keeps. */
export const netClock = { ms: 0, reads: 0 };

/** The Corp's chance to win from `s` as the frozen net judges it (see the file comment). */
export function netCorpWin(s: GameState, kind: 0 | 1, leafTotal?: number): number {
  if (s.winner) return s.winner === 'corp' ? 1 : 0;
  const t0 = performance.now();
  try {
    const ev = leafTotal ?? withPricing({ leaves: [...pricing().leaves, { side: 'corp', plan: plan() }] }, () => evaluate(s, 'corp'));
    const parts = withPricing({ leaves: [...pricing().leaves, { side: 'corp', plan: plan() }] }, () => [...evaluateParts(s, 'corp', 'corp'), ...evaluateParts(s, 'runner', 'corp')]);
    const enc = encoderOf(s);
    let prof = profiles.get(enc);
    if (!prof) {
      const p = enc.profiles();
      prof = [...p.corp, ...p.runner];
      profiles.set(enc, prof);
    }
    const vals = enc.encode(s, 'corp', undefined).vals;
    const end = Math.abs(ev) >= 999;
    const evc = end ? 0 : Math.max(-300, Math.min(300, ev));
    const turn = s.turnNumber;
    const evx = [evc / 100, Math.tanh(evc / 30), Math.tanh(evc / 100), end ? Math.sign(ev) : 0, turn / 10, ((turn / 10) * evc) / 100];
    // M-eval: [ev_x, profiles, kind]; N-plus: [enc, profiles, kind, ev_x, parts / 10] (train.py X['M-eval'], X['N-plus'])
    return netForward([...evx, ...prof, kind], [...vals, ...prof, kind, ...evx, ...parts.map(p => (end ? 0 : Math.round(p * 100) / 100 / 10))]);
  } finally {
    netClock.ms += performance.now() - t0;
    netClock.reads++;
  }
}

/** The frozen fit on its two input rows: M-eval's linear logit plus N-plus's correction, temperature-scaled. `w`: other weights (a check). */
export function netForward(xm: number[], xn: number[], w: Weights = W): number {
  let zm = w.meval.coef[0];
  for (let i = 0; i < xm.length; i++) zm += w.meval.coef[i + 1] * clipZ((xm[i] - w.meval.mean[i]) / w.meval.sd[i]);
  const N = w.nplus;
  const z = xn.map((x, i) => clipZ((x - N.mean[i]) / N.sd[i]));
  let corr = N.b2;
  for (let j = 0; j < N.b1.length; j++) {
    let h = N.b1[j];
    for (let i = 0; i < z.length; i++) h += z[i] * N.W1[i][j];
    if (h > 0) corr += h * N.W2[j];
  }
  return sig((zm + corr) / w.T);
}

/** The inputs' length the weights were trained on (a check at load: the encoder must give the same names). */
export const NET_INPUTS = W.names.length;
