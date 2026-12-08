/**
 * Learned round 1, part 3a: planning a step (its pairs and seeds, before any game) and summarising it (after).
 *
 * `planStep` writes every seed into the pairs, so the games (3b's workflow) only read the file: arm tables come from
 * `rebuildPair`. `summariseStep` reads the results back through `pairOutcome` (time cap rule) and computes the step:
 * pilot read, screen read, the next SPSA state, the check, or the keep test. Capped games are counted by arm.
 */
import { buildSpace, toValues } from './entries';
import { keepRead, checkRead, type CheckRead, type KeepRead } from './keep';
import { opponentFor } from './opponent';
import { seedOf, signVector } from './rng';
import { pilotRead, screenRead, SWING, signSeed, symmetricSwings, type PilotRead, type ScreenRead } from './screen';
import { deltaSeed, spsaPerturb, spsaStep, type SpsaState } from './spsa';
import { armMargin, correlation, pairScores } from './margin';
import { pairOutcome, STEP_FILE_VERSION, type PairRecord, type Perturb, type StepFile, type StepKind, type StepSettings } from './stepfile';

export interface PlanInput {
  block: string;
  step: number;
  kind: StepKind;
  sha: string;
  side: string;
  tuned: StepFile['tuned'];
  opponent: StepFile['opponent'];
  /** Search-space point (centre for pilot/screen, the SPSA state's theta, the new table for check/keep). */
  theta: number[];
  start?: number[];
  settings: StepSettings;
  /** One deal per pair, in pair order. */
  deals: { corp: string; runner: string; seed: number; heldOut?: boolean }[];
  /** pilot: the number of fixed sign vectors (pair i plays vector i mod K). */
  vectors?: number;
}

const empty = () => ({ result: null, seconds: 0, capped: false }) as const;

export function planStep(input: PlanInput): StepFile {
  const { block, step, kind } = input;
  const space = buildSpace(input.tuned.entries);
  if (input.theta.length !== space.coords.length) throw new Error('planStep: theta length');
  if (kind === 'spsa' && !input.settings.spsa) throw new Error('planStep: spsa needs settings.spsa');
  if (kind === 'pilot' && !(input.vectors && input.vectors >= 2)) throw new Error('planStep: pilot needs vectors >= 2');
  const perturb = (i: number): Perturb => {
    if (kind === 'pilot') return { kind: 'sign', seed: seedOf(block, 'pilot', i % input.vectors!, 'sign') };
    if (kind === 'screen') return { kind: 'sign', seed: signSeed(block, step, i) };
    if (kind === 'spsa') return { kind: 'delta', seed: deltaSeed(block, step, i) };
    return { kind: 'none' };
  };
  const pairs: PairRecord[] = input.deals.map((d, i) => ({
    index: i,
    deal: { corp: d.corp, runner: d.runner, seed: d.seed },
    ...(d.heldOut ? { heldOut: true } : {}),
    perturb: perturb(i),
    opponent: opponentFor(block, step, i),
    dither: seedOf(block, step, i, 'dither'),
    plus: empty(),
    minus: empty(),
  }));
  const settings: StepSettings = { ...input.settings };
  if ((kind === 'pilot' || kind === 'screen') && settings.swing === undefined) settings.swing = SWING;
  if (kind === 'pilot' || kind === 'screen') settings.swings = symmetricSwings(space, input.theta, settings.swing);
  if (kind === 'check' || kind === 'keep') settings.publishArms = true;
  if (kind === 'spsa') {
    const p = spsaPerturb({ ...input.settings.spsa!, theta: input.theta }, space);
    settings.spsaMid = p.mids;
    settings.spsaCk = p.cks;
  }
  if (kind === 'pilot') settings.vectors = input.vectors;
  return {
    version: STEP_FILE_VERSION,
    block,
    step,
    kind,
    sha: input.sha,
    side: input.side,
    tuned: input.tuned,
    opponent: input.opponent,
    theta: { search: [...input.theta], values: toValues(space, input.theta, undefined, input.tuned.published) },
    ...(input.start ? { start: { search: [...input.start], values: toValues(space, input.start, undefined, input.tuned.published) } } : {}),
    settings,
    pairs,
  };
}

export interface StepSummary {
  kind: StepKind;
  pairs: number;
  /** Pairs the method read (not dropped). */
  read: number;
  dropped: number;
  /** Capped games by arm, and pairs where both capped (dropped). */
  capped: { plus: number; minus: number; both: number };
  meanSeconds: number;
  pilot?: PilotRead;
  screen?: ScreenRead;
  /**
   * screen: the margin read over its pairs with both arms' end states: the correlation of the pairs' win difference and
   * margin difference, and each coordinate's effect read on margin alone (in margin points: 100 = a full margin unit).
   */
  screenMargin?: {
    pairs: number;
    correlation: number;
    effects: ScreenRead['effects'];
    /** Coordinates passing Benjamini-Hochberg at the screen's fdr on the margin read (over every coordinate) whose win-read effect has the same sign. */
    passed: string[];
  };
  spsa?: { next: SpsaState; gradient: number[]; ak: number; ck: number; held: string[]; marginEps?: number; scored?: number };
  check?: CheckRead;
  keep?: KeepRead;
}

export function summariseStep(file: StepFile): StepSummary {
  const space = buildSpace(file.tuned.entries);
  const names = space.coords.map(c => c.name);
  const n = names.length;
  const read: { pair: PairRecord; plus: 0 | 1; minus: 0 | 1 }[] = [];
  const capped = { plus: 0, minus: 0, both: 0 };
  let secs = 0;
  let games = 0;
  for (const p of file.pairs) {
    if (p.plus.capped) capped.plus++;
    if (p.minus.capped) capped.minus++;
    if (p.plus.capped && p.minus.capped) capped.both++;
    for (const a of [p.plus, p.minus])
      if (a.result !== null || a.capped) {
        secs += a.seconds;
        games++;
      }
    const o = pairOutcome(p);
    if (o) read.push({ pair: p, ...o });
  }
  const out: StepSummary = {
    kind: file.kind,
    pairs: file.pairs.length,
    read: read.length,
    dropped: file.pairs.length - read.length,
    capped,
    meanSeconds: games ? secs / games : 0,
  };
  const seedOfPair = (p: PairRecord) => (p.perturb.kind === 'none' ? 0 : p.perturb.seed);
  switch (file.kind) {
    case 'pilot': {
      const byVector = new Map<number, number[]>();
      for (const r of read) {
        const k = seedOfPair(r.pair);
        if (!byVector.has(k)) byVector.set(k, []);
        byVector.get(k)!.push(r.plus - r.minus);
      }
      out.pilot = pilotRead([...byVector.values()]);
      break;
    }
    case 'screen': {
      out.screen = screenRead(
        read.map(r => ({ signs: signVector(seedOfPair(r.pair), n), plus: r.plus, minus: r.minus })),
        names,
        file.settings.fdr ?? 0.1,
        file.settings.swings,
      );
      const withEnd = read.flatMap(r => {
        const mp = armMargin(r.pair.plus, file.side);
        const mm = armMargin(r.pair.minus, file.side);
        return mp === null || mm === null ? [] : [{ r, mp, mm }];
      });
      if (withEnd.length > n + 1) {
        const margin = screenRead(withEnd.map(x => ({ signs: signVector(seedOfPair(x.r.pair), n), plus: x.mp, minus: x.mm })), names, file.settings.fdr ?? 0.1, file.settings.swings);
        const win = new Map(out.screen.effects.map(e => [e.name, e]));
        out.screenMargin = {
          pairs: withEnd.length,
          correlation: correlation(withEnd.map(x => x.r.plus - x.r.minus), withEnd.map(x => x.mp - x.mm)),
          effects: margin.effects,
          passed: margin.effects
            .filter(e => e.pass && Math.sign(e.beta) !== 0 && Math.sign(e.beta) === Math.sign(win.get(e.name)!.beta))
            .sort((a, b) => Math.abs(b.z) - Math.abs(a.z))
            .map(e => e.name),
        };
      }
      break;
    }
    case 'spsa': {
      const st: SpsaState = { ...file.settings.spsa!, theta: file.theta.search };
      // marginEps 0 or absent: each arm's 0/1 (pairOutcome) exactly; above 0: result + eps * margin, a pair with no end state dropped
      const eps = file.settings.marginEps ?? 0;
      const scored = eps === 0 ? read : file.pairs.flatMap(pair => {
        const sc = pairScores(pair, file.side, eps);
        return sc ? [{ pair, ...sc }] : [];
      });
      const step = spsaStep(
        st,
        scored.map(r => ({ delta: signVector(seedOfPair(r.pair), st.active.length), plus: r.plus, minus: r.minus })),
        space,
        file.settings.spsaCk && file.settings.spsaMid ? { mids: file.settings.spsaMid, cks: file.settings.spsaCk } : spsaPerturb(st, space),
      );
      out.spsa = { next: step.state, gradient: step.gradient, ak: step.ak, ck: step.ck, held: step.held.map(j => names[j]), ...(eps ? { marginEps: eps, scored: scored.length } : {}) };
      break;
    }
    case 'check':
      out.check = checkRead(
        read.map(r => r.plus - r.minus),
        file.settings.stopBelow,
        file.settings.seMult,
      );
      break;
    case 'keep':
      out.keep = keepRead(
        read.map(r => ({ opponent: r.pair.opponent.kind, heldOut: !!r.pair.heldOut, d: r.plus - r.minus })),
        file.settings.floor,
      );
      break;
  }
  return out;
}
