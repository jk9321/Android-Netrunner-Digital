import type { GameState } from '../core';
import type { HoldOrigin, HoldSample } from '../core/types/state';
import { holdRecordOf } from '../core/engine/holdRecord';
import { memo } from './valueModel';

/**
 * θ, this Corp's holding rate: the chance that an agenda it has drawn and not yet made public sits in HQ at a Runner
 * turn start rather than in a facedown root (R-337; spec r-d/r337/step0-draft3.md). Read from the open hold record
 * (CorpState.holdRecord, rules 10.2.2a, b) alone, so the Runner reads its own opponent, not the self-play average.
 *
 * Plain Bayes on an 11-point grid with a flat prior:
 * - E1, HQ samples (sampled, not chosen: 7.3.4a). One breach's random HQ accesses the Runner had not seen before are one
 *   draw without replacement from HQ's cards, holding h(θ, x) = min(|HQ|, θ_eff (x - public)) agendas, averaged over the
 *   drawn agendas x ~ HG(N, A, K) given x >= the agendas public then (what was known before the access). θ_eff is θ when
 *   a facedown remote root could hold one, else 1. Never 0 at θ = 1 while an agenda can still be unseen.
 * - E2, root origins (the Corp chose them, so tempered by HOLD_RATE.originWeight). An agenda that reached a score area
 *   from a root it was installed in from HQ: drawn at a uniformly random draw up to its install (R&D is a shuffle), so
 *   the likelihood is the mixture over draw times Σ_j π_j θ^{n_j} (1 - θ)^{r}: n_j the Runner turn starts it sat in HQ
 *   if drawn in the j-th draw interval, r the Runner turn starts it sat installed. Not θ^{mean n}: E[θ^n] is not θ^{E n}.
 * Named approximations: each turn start is its own hold-or-install (a Corp's choices are correlated; the temper is
 * partly for that); the draws of the install turn count as before it; HQ's size at a breach is its first pick's
 * candidates; public agendas are the scored and faceup-Archives ones; cards that reached HQ other than by a draw read
 * as drawn.
 */

/** θ's grid: 0, 0.1, ..., 1. */
export const HOLD_GRID: readonly number[] = Array.from({ length: 11 }, (_, i) => i / 10);

/**
 * The estimate's settings. originWeight (E2's temper), floorSamples and floor are anti-exploit settings: a low θ stops
 * HQ runs, and with no HQ runs there is no E1 sample to correct it, so until `floorSamples` informative HQ accesses the
 * θ the belief reads is at least `floor` (a Corp that teaches "installer" then holds still gets checked). An access is
 * informative when its breach's likelihood row moves by `informative` (max over min across the grid). Set by the
 * exploit arm (step 0 section 6), not by self-play log-loss, which would undo them (our Corp never teaches).
 */
export const HOLD_RATE = { originWeight: 0.5, floorSamples: 3, floor: 0.5, informative: 1.25, maxDrawTerms: 20 };

/** The Corp's opening hand (rules 5.1.3, 5.1.4: 5 cards; a mulligan redraws 5). */
const OPENING_HAND = 5;

const lnC = (n: number, k: number): number => {
  if (k < 0 || k > n) return -Infinity;
  let v = 0;
  for (let i = 0; i < k; i++) v += Math.log(n - i) - Math.log(i + 1);
  return v;
};

/** P(a agendas among m cards drawn without replacement from `size` cards holding h), h read between its integer neighbours. */
function hyper(a: number, m: number, size: number, h: number): number {
  const at = (k: number) => Math.exp(lnC(k, a) + lnC(size - k, m - a) - lnC(size, m));
  const lo = Math.floor(h);
  const f = h - lo;
  return f === 0 ? at(lo) : (1 - f) * at(lo) + f * at(Math.min(size, lo + 1));
}

/** E1's likelihood row for one breach's samples (all of one breach, in order); null if no access was unseen before. */
function breachRow(samples: HoldSample[], deck: { all: number; agendas: number }, drawnAt: number): number[] | null {
  const fresh = samples.filter(s => !s.wasKnown);
  if (fresh.length === 0) return null;
  const first = samples[0];
  const size = first.candidates;
  const m = Math.min(size, fresh.length);
  const a = fresh.filter(s => s.agenda).length;
  const shown = first.board.scored + first.board.archivesAgendas;
  const facedown = first.board.roots.bare + first.board.roots.iced > 0;
  const { all: n, agendas: A } = deck;
  const k = Math.max(0, Math.min(n, drawnAt));
  // x ~ HG(n, A, k) given x >= shown
  const xs: { x: number; p: number }[] = [];
  let total = 0;
  for (let x = Math.max(shown, 0, k - (n - A)); x <= Math.min(A, k); x++) {
    const p = Math.exp(lnC(A, x) + lnC(n - A, k - x) - lnC(n, k));
    xs.push({ x, p });
    total += p;
  }
  if (total <= 0) return null;
  return HOLD_GRID.map(theta => {
    const t = facedown ? theta : 1;
    return xs.reduce((sum, { x, p }) => sum + (p / total) * hyper(a, m, size, Math.min(size, t * (x - shown))), 0);
  });
}

/** E2's likelihood row for one root origin, tempered; null when the record can't place its draw. */
function originRow(o: HoldOrigin, turns: { turn: number; rdSize: number }[], deckSize: number): number[] | null {
  if (o.place !== 'root' || o.from !== 'hq' || o.installTurn === undefined) return null;
  const install = o.installTurn;
  // Draws by each Runner turn start up to the install turn's (its own draws count as before the install)
  const byTurn = new Map(turns.map(t => [t.turn, deckSize - t.rdSize]));
  // The opening hand sat in HQ at every Runner turn start before the install turn's; a draw in Corp turn j from turn j's on
  const drawn: { k: number; n: number }[] = [{ k: OPENING_HAND, n: Math.max(0, install - 1) }];
  let prev = OPENING_HAND;
  for (let j = 1; j <= install; j++) {
    const k = byTurn.get(j);
    if (k === undefined) return null;
    if (k > prev) drawn.push({ k: k - prev, n: install - j });
    prev = Math.max(prev, k);
  }
  if (prev <= 0) return null;
  // The oldest draw intervals merge into one term at their summed weight and the smallest n among them (reads lower)
  while (drawn.length > HOLD_RATE.maxDrawTerms) {
    const [a, b] = drawn.splice(0, 2);
    drawn.unshift({ k: a.k + b.k, n: Math.min(a.n, b.n) });
  }
  // Runner turn starts it sat installed: from its install turn's to the one before it was scored (Corp turn), or to
  // the one it was stolen in (Runner turn)
  const r = turns.filter(t => t.turn >= install && (o.how === 'stolen' ? t.turn <= o.turn : t.turn < o.turn)).length;
  return HOLD_GRID.map(theta => Math.pow(drawn.reduce((s, d) => s + (d.k / prev) * Math.pow(theta, d.n), 0) * Math.pow(1 - theta, r), HOLD_RATE.originWeight));
}

export interface HoldEstimate {
  /** The posterior over HOLD_GRID. */
  posterior: number[];
  /** HQ accesses whose breach moved the estimate (HOLD_RATE.informative). */
  informative: number;
  /** The grid's θ as the belief reads them: floored at HOLD_RATE.floor until enough informative accesses. */
  read: number[];
}

/**
 * The holding estimate for this board's Corp. `deck`: the Corp's decklist size and agendas (both lists are known,
 * RULE-HIDDEN-INFO). `eOnly`: 'e1' or 'e2' for the controls step 0 reports beside every number.
 */
export function holdEstimate(state: GameState, deck: { all: number; agendas: number }, only?: 'e1' | 'e2'): HoldEstimate {
  return memo(state, `holdEstimate:${only ?? ''}`, () => {
    const rec = holdRecordOf(state);
    const drawnAt = new Map(rec.turns.map(t => [t.turn, deck.all - t.rdSize]));
    const log = HOLD_GRID.map(() => 0);
    let informative = 0;
    const add = (row: number[]) => row.forEach((v, i) => (log[i] += Math.log(Math.max(v, 1e-300))));
    if (only !== 'e2') {
      let at = 0;
      while (at < rec.samples.length) {
        let end = at + 1;
        while (end < rec.samples.length && rec.samples[end].breach === rec.samples[at].breach) end++;
        const breach = rec.samples.slice(at, end);
        const k = drawnAt.get(breach[0].turn);
        const row = k === undefined ? null : breachRow(breach, deck, k);
        if (row) {
          add(row);
          if (Math.max(...row) >= HOLD_RATE.informative * Math.min(...row)) informative += breach.filter(s => !s.wasKnown).length;
        }
        at = end;
      }
    }
    if (only !== 'e1') {
      for (const o of rec.origins) {
        const row = originRow(o, rec.turns, deck.all);
        if (row) add(row);
      }
    }
    const top = Math.max(...log);
    const w = log.map(v => Math.exp(v - top));
    const sum = w.reduce((s, v) => s + v, 0);
    const posterior = w.map(v => v / sum);
    const floor = informative < HOLD_RATE.floorSamples ? HOLD_RATE.floor : 0;
    return { posterior, informative, read: HOLD_GRID.map(t => Math.max(t, floor)) };
  });
}

/** The posterior mean θ (for reports and pins; the belief mixes over the grid). */
export const holdMean = (e: HoldEstimate): number => e.posterior.reduce((s, p, i) => s + p * HOLD_GRID[i], 0);
