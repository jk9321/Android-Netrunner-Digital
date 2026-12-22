/**
 * Learned round 1, part 3b: a block's settings file, its deals, and the chain from one step to the next.
 *
 * Settings (`scripts/learn/settings/<name>.json`, read at the run's ref): the tuned side, each side's published table
 * (overrides on round-0: the tables kept at the block's start), the deck pool, the held-out decks, the time cap, games
 * per process, and each kind's size. Steps follow spec part 5: pilot (step 0, started by hand, then a stop for the sizes
 * and Jeff's go), screen (started by hand), SPSA steps on the screened coordinates, the check, the keep test. A step's
 * file is planned (every seed and deal written) before any game; `planNext` plans the next one from a finished step.
 */
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { buildSpace, toSearch } from './entries';
import { Rng, seedOf } from './rng';
import { vectorOf } from '../../src/ai/params';
import { BASE_ROUNDS, learnEntries, otherSide, wholeTable, type BaseRound, type Side } from './registry';
import { planStep, type StepSummary } from './step';
import { gainFor, spsaSettings, spsaStart, SPSA_DEFAULTS, type SpsaState } from './spsa';
import { POINTS } from './stats';
import type { StepFile, StepKind, StepSettings } from './stepfile';

export interface LearnSettings {
  /** The round's name (the step files' folder: learn/<round>/<block>/). */
  round: string;
  side: Side;
  /**
   * Each side's base round (default round-0): round-1 starts the side from its shipped round 1 table (round-1.json over
   * round 0, the table play reads). The step file records the base and holds the whole tables, so a re-run rebuilds them.
   */
  base?: { corp?: BaseRound; runner?: BaseRound };
  /** Overrides on each side's base: each side's published table at the block's start. */
  published?: { corp?: Record<string, number>; runner?: Record<string, number> };
  /**
   * Training pool: the starter + sample pool, plus the NRDB test decks (vp-, lib-) and the two Parhelion decks when set; with
   * standard, the full-Standard pool (testDecks/standardPool.ts); extra names more decks by id (any test deck).
   */
  pool: { nrdb: boolean; parhelion: boolean; standard?: boolean; extra?: string[]; /** default true: every NSG sample deck; false: only the two System Gateway starters */ samples?: boolean };
  /** Two NRDB decks per side (ids), never in training pairs; read alone in the keep test. */
  heldOut: { corp: string[]; runner: string[] };
  /** Per-game time cap in seconds (0: none). Set from the pilot. */
  gameCapSeconds: number;
  /** Most games one process plays in a run (a run's length: ~60 s a game on CI). */
  maxGamesPerProcess: number;
  /** Training steps (pilot, screen, SPSA, check) run with every L-48 debt off (RULE-NUMBERS-SWITCHES). */
  trainingDebtsOff: boolean;
  /** then: 'screen' starts the screen on its own when the pilot passes (signal, no crash, capped games within maxCappedShare); 'stop' always stops. */
  /** Absent: the block has no pilot (it starts at the screen, dispatched by hand). */
  pilot?: { vectors: number; deals: number; swing?: number; then?: 'screen' | 'stop'; maxCappedShare?: number };
  /**
   * Ids held out of the tuned side's vector: they stay at the tuned side's published value in every arm (e.g. the Corp
   * block's copies of Runner quantities where R-D's copy wins). Each must be in the tuned side's vector.
   */
  fixed?: string[];
  screen: {
    pairs: number;
    fdr: number;
    swing?: number;
    /** dry runs only: carry the top N on to SPSA when fewer pass */
    dryTopN?: number;
    /**
     * 'spsa' (default): the chain goes on into SPSA step 1. 'stop': the screen plans the first SPSA step's file and stops,
     * so spsa.marginEps can be set from the screen's win/margin read; dispatching that step on a new SHA takes the new
     * settings' marginEps (cli plan, rebase).
     */
    then?: 'spsa' | 'stop';
    /**
     * Which read passes coordinates on to SPSA. 'win' (default): Benjamini-Hochberg on the win read. 'margin': the same test
     * on the margin read, keeping only coordinates whose win-read effect has the same sign; SPSA's a is still set from the
     * win-read effects of the passed coordinates.
     */
    passOn?: 'win' | 'margin';
  };
  /**
   * a and A: given, or null to set them from the screen (A = 10% of the steps, at least 1; a so that a coordinate with the
   * screened coordinates' median gradient moves `firstMove` in search space on the first step, Spall's calibration).
   */
  spsa: {
    pairs: number;
    steps: number;
    a: number | null;
    A: number | null;
    firstMove?: number;
    c0?: number;
    cEnd?: number;
    gamma?: number;
    cap?: number;
    /** The margin objective: each arm scores result + marginEps * margin; 0 or absent is win/loss alone. At most 0.25. */
    marginEps?: number;
  };
  check: { pairs: number; stopBelow: number; seMult: number };
  /** The keep test plays as shipped (debts on) unless debtsOff; heldOutPairs of its pairs put a held-out deck on one side. */
  keep: { pairs: number; heldOutPairs: number; floor: number; debtsOff: boolean };
  /** The chain dispatches no step after this one (a dry run, or a block stopped part way). */
  stopAfterStep?: number;
  /** A dry run (tiny sizes, to test the workflow): allows screen.dryTopN. */
  dry?: boolean;
}

const PARHELION_DECKS = ['nrdb-hb-sg-ph', 'nrdb-initialize-deck'];
/** The System Gateway starters, the only sample decks a pool with samples false keeps. */
const STARTER_DECKS = ['syndicate-starter', 'catalyst-starter'];

export function parseSettings(json: unknown): LearnSettings {
  const s = json as LearnSettings;
  const need = (ok: boolean, what: string) => {
    if (!ok) throw new Error(`learn settings: ${what}`);
  };
  need(!!s && typeof s.round === 'string' && !!s.round, 'round');
  need(s.side === 'corp' || s.side === 'runner', 'side must be corp or runner');
  need(!!s.pool && typeof s.pool.nrdb === 'boolean' && typeof s.pool.parhelion === 'boolean', 'pool.nrdb and pool.parhelion');
  need(s.pool.standard === undefined || typeof s.pool.standard === 'boolean', 'pool.standard must be a boolean');
  need(s.pool.samples === undefined || typeof s.pool.samples === 'boolean', 'pool.samples must be a boolean');
  for (const id of s.pool.extra ?? []) need(ALL_TEST_DECKS.some(d => d.id === id), `pool.extra deck ${id} is not a deck`);
  need(Array.isArray(s.heldOut?.corp) && Array.isArray(s.heldOut?.runner), 'heldOut.corp and heldOut.runner');
  need(s.gameCapSeconds >= 0 && s.maxGamesPerProcess >= 1, 'gameCapSeconds and maxGamesPerProcess');
  need(typeof s.trainingDebtsOff === 'boolean', 'trainingDebtsOff');
  need(s.pilot === undefined || (s.pilot.vectors >= 2 && s.pilot.deals >= 2), 'pilot.vectors and pilot.deals (or no pilot)');
  need(s.fixed === undefined || (Array.isArray(s.fixed) && s.fixed.every(id => typeof id === 'string')), 'fixed must be a list of ids');
  const vector = new Set<string>(vectorOf(s.side));
  for (const id of s.fixed ?? []) need(vector.has(id), `fixed id ${id} is not in the ${s.side} vector`);
  need(s.screen?.pairs >= 1 && s.screen?.fdr > 0, 'screen.pairs and screen.fdr');
  need(s.spsa?.pairs >= 1 && s.spsa?.steps >= 1, 'spsa.pairs and spsa.steps');
  need(s.spsa.marginEps === undefined || (s.spsa.marginEps >= 0 && s.spsa.marginEps <= 0.25), 'spsa.marginEps must be in [0, 0.25]');
  need(s.screen.passOn === undefined || s.screen.passOn === 'win' || s.screen.passOn === 'margin', 'screen.passOn must be win or margin');
  need(s.screen.then === undefined || s.screen.then === 'spsa' || s.screen.then === 'stop', 'screen.then must be spsa or stop');
  need(s.check?.pairs >= 2, 'check.pairs');
  need(s.keep?.pairs >= 2 && s.keep.heldOutPairs >= 0 && s.keep.heldOutPairs <= s.keep.pairs, 'keep.pairs and keep.heldOutPairs');
  need(s.screen.dryTopN === undefined || s.dry === true, 'screen.dryTopN is for dry runs only');
  for (const side of ['corp', 'runner'] as const) {
    need(s.base?.[side] === undefined || BASE_ROUNDS.includes(s.base[side]!), `base.${side} must be one of ${BASE_ROUNDS.join(', ')}`);
    wholeTable(s.published?.[side] ?? {}, side, s.base?.[side]);
    for (const id of s.heldOut[side]) need(decksOf(side).some(d => d.id === id), `held-out deck ${id} is not a ${side} deck`);
  }
  return s;
}

const ALL_TEST_DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const decksOf = (side: Side) => ALL_TEST_DECKS.filter(d => d.side === side);

/** A side's training decks (ids): pool minus every held-out deck. */
export function trainingPool(settings: LearnSettings, side: Side): string[] {
  const held = new Set([...settings.heldOut.corp, ...settings.heldOut.runner]);
  const ids = [
    ...SHIPPED_DECKS.filter(d => d.side === side && (settings.pool.samples !== false || STARTER_DECKS.includes(d.id))).map(d => d.id),
    ...(settings.pool.nrdb ? NRDB_TEST_DECKS.filter(d => d.side === side).map(d => d.id) : []),
    ...(settings.pool.parhelion ? IDENTITY_TEST_DECKS.filter(d => d.side === side && PARHELION_DECKS.includes(d.id)).map(d => d.id) : []),
    ...(settings.pool.standard ? STANDARD_POOL_DECKS.filter(d => d.side === side).map(d => d.id) : []),
    ...decksOf(side).filter(d => settings.pool.extra?.includes(d.id)).map(d => d.id),
  ];
  return [...new Set(ids)].filter(id => !held.has(id));
}

export interface Deal {
  corp: string;
  runner: string;
  seed: number;
  heldOut?: boolean;
}

/** A seeded shuffle of the training pairings, walked in order, each deal with its own seed (fresh per block and step). */
export function trainingDeals(settings: LearnSettings, block: string, step: number, n: number): Deal[] {
  const corp = trainingPool(settings, 'corp');
  const runner = trainingPool(settings, 'runner');
  const pairings = corp.flatMap(c => runner.map(r => [c, r] as const));
  const rng = new Rng(seedOf(settings.round, block, step, 'pairings'));
  for (let i = pairings.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [pairings[i], pairings[j]] = [pairings[j], pairings[i]];
  }
  return Array.from({ length: n }, (_, i) => {
    const [c, r] = pairings[i % pairings.length];
    return { corp: c, runner: r, seed: dealSeed(settings, block, step, i) };
  });
}

const dealSeed = (settings: LearnSettings, block: string, step: number, i: number) => (seedOf(settings.round, block, step, i, 'deal') & 0x7fffffff) || 1;

/**
 * The keep test's deals: first `heldOutPairs` with a held-out deck on one side (alternating: the tuned side's held-out
 * deck against the opponent's training pool, then the opponent's held-out deck against the tuned side's pool), then
 * training-pool deals; all on fresh seeds.
 */
export function keepDeals(settings: LearnSettings, block: string, step: number): Deal[] {
  const side = settings.side;
  const opp = otherSide(side);
  const pool = { [side]: trainingPool(settings, side), [opp]: trainingPool(settings, opp) } as Record<Side, string[]>;
  const rng = new Rng(seedOf(settings.round, block, step, 'held-out'));
  const pick = (ids: string[]) => ids[Math.floor(rng.next() * ids.length)];
  const held: Deal[] = Array.from({ length: settings.keep.heldOutPairs }, (_, i) => {
    const heldSide: Side = Math.floor(i / 2) % 2 === 0 ? side : opp;
    const deck = { [heldSide]: pick(settings.heldOut[heldSide]), [otherSide(heldSide)]: pick(pool[otherSide(heldSide)]) } as Record<Side, string>;
    return { corp: deck.corp, runner: deck.runner, seed: dealSeed(settings, block, step, i), heldOut: true };
  });
  const rest = trainingDeals(settings, block, step, settings.keep.pairs - held.length).map((d, i) => ({ ...d, seed: dealSeed(settings, block, step, held.length + i) }));
  return [...held, ...rest];
}

/** The sides' tables and the tuned side's search space for a block. */
export function blockFrame(settings: LearnSettings) {
  const side = settings.side;
  const opp = otherSide(side);
  const published = { [side]: wholeTable(settings.published?.[side], side, settings.base?.[side]), [opp]: wholeTable(settings.published?.[opp], opp, settings.base?.[opp]) } as Record<Side, Record<string, number>>;
  const tuned = { entries: learnEntries(side, published[side], settings.fixed), published: published[side] };
  const opponent = { entries: learnEntries(opp, published[opp]), published: published[opp] };
  const centre = toSearch(buildSpace(tuned.entries), published[side]);
  return { side, tuned, opponent, centre };
}

const common = (settings: LearnSettings, debtsOff: boolean): StepSettings => ({
  gameCapSeconds: settings.gameCapSeconds,
  maxGamesPerProcess: settings.maxGamesPerProcess,
  debtsOff,
  ...(settings.base ? { base: { corp: settings.base.corp ?? 'round-0', runner: settings.base.runner ?? 'round-0' } } : {}),
});
/** spsa.marginEps for an SPSA step's settings (absent at 0: today's objective, bit-exact). */
export const marginSettings = (settings: LearnSettings): StepSettings => (settings.spsa.marginEps ? { marginEps: settings.spsa.marginEps } : {});

/** A step started by hand: the pilot or the screen, at the block's centre. */
export function planFirst(settings: LearnSettings, block: string, step: number, kind: StepKind, sha: string): StepFile {
  const f = blockFrame(settings);
  const base = { block, step, kind, sha, side: f.side, tuned: f.tuned, opponent: f.opponent, theta: f.centre };
  if (kind === 'pilot') {
    if (!settings.pilot) throw new Error('planFirst: these settings have no pilot (start the block at the screen)');
    const n = settings.pilot.vectors * settings.pilot.deals;
    return planStep({ ...base, settings: { ...common(settings, settings.trainingDebtsOff), swing: settings.pilot.swing }, deals: trainingDeals(settings, block, step, n), vectors: settings.pilot.vectors });
  }
  if (kind === 'screen')
    return planStep({ ...base, settings: { ...common(settings, settings.trainingDebtsOff), swing: settings.screen.swing, fdr: settings.screen.fdr }, deals: trainingDeals(settings, block, step, settings.screen.pairs) });
  throw new Error(`planFirst: a ${kind} step comes from the step before it (start a block with pilot or screen)`);
}

function spsaStepFile(settings: LearnSettings, prev: StepFile, state: SpsaState): StepFile {
  const step = prev.step + 1;
  return planStep({
    block: prev.block,
    step,
    kind: 'spsa',
    sha: prev.sha,
    side: prev.side,
    tuned: prev.tuned,
    opponent: prev.opponent,
    theta: state.theta,
    settings: { ...common(settings, settings.trainingDebtsOff), ...marginSettings(settings), spsa: state },
    deals: trainingDeals(settings, prev.block, step, settings.spsa.pairs),
  });
}

/** The block's start in search space (the published table): check and keep compare against it. */
const startOf = (file: StepFile) => toSearch(buildSpace(file.tuned.entries), file.tuned.published);

/** The next step's file, or why the chain stops; `hold`: the next file is planned but the chain stops before it. */
export type Next = { plan: StepFile; hold?: string } | { stop: string };

/** The step after a finished one (its summary computed), or why the chain stops. */
export function planNext(settings: LearnSettings, prev: StepFile, summary: StepSummary): Next {
  const step = prev.step + 1;
  if (settings.stopAfterStep !== undefined && step > settings.stopAfterStep) return { stop: `stopAfterStep ${settings.stopAfterStep}` };
  const space = buildSpace(prev.tuned.entries);
  switch (prev.kind) {
    case 'pilot': {
      const p = summary.pilot!;
      const pilot = settings.pilot ?? { vectors: 0, deals: 0 };
      const crashed = prev.pairs.filter(x => x.plus.crashed || x.minus.crashed).length;
      const games = 2 * prev.pairs.length;
      const cappedShare = (summary.capped.plus + summary.capped.minus) / games;
      const maxCapped = pilot.maxCappedShare ?? 0.02;
      const why: string[] = [];
      if (crashed) why.push(`${crashed} pairs crashed`);
      if (cappedShare > maxCapped) why.push(`${(100 * cappedShare).toFixed(1)}% of games capped (bar ${100 * maxCapped}%)`);
      if (!(p.excess - 2 * p.excessSe > 0)) why.push(`no signal at 2 SE (excess ${p.excess.toFixed(1)} +/- ${p.excessSe.toFixed(1)} points^2)`);
      if (why.length) return { stop: `pilot fails its bar: ${why.join('; ')} (spec part 4: tell Jeff)` };
      if ((pilot.then ?? 'screen') === 'stop') return { stop: 'pilot passes; pilot.then is stop: start the screen by hand' };
      return { plan: planFirst(settings, prev.block, step, 'screen', prev.sha) };
    }
    case 'screen': {
      const s = summary.screen!;
      const onMargin = settings.screen.passOn === 'margin';
      if (onMargin && !summary.screenMargin) return { stop: 'screen.passOn is margin but the screen has no margin read (no end states)' };
      let names = onMargin ? summary.screenMargin!.passed : s.passed;
      if (settings.dry && settings.screen.dryTopN && names.length < settings.screen.dryTopN)
        names = [...s.effects].sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, settings.screen.dryTopN).map(e => e.name);
      if (names.length === 0) return { stop: `the screen passed no coordinate on the ${onMargin ? 'margin' : 'win'} read (spec part 7: method T or a smaller round; tell Jeff)` };
      const active = names.map(n => space.coords.findIndex(c => c.name === n));
      const A = settings.spsa.A ?? Math.max(1, Math.round(0.1 * settings.spsa.steps));
      // each effect spans -swing_j..+swing_j (its own swing): its gradient in win share per search unit is beta / (2 swing_j)
      const grads = active.map(j => (s.effects[j].swing > 0 ? Math.abs(s.effects[j].beta) / POINTS / (2 * s.effects[j].swing) : 0)).sort((x, y) => x - y);
      const median = grads[Math.floor((grads.length - 1) / 2)];
      const a = settings.spsa.a ?? (median > 0 ? gainFor(settings.spsa.firstMove ?? 0.1, median, A) : null);
      if (a === null) return { stop: 'spsa.a not set and the screened coordinates show no gradient to set it from' };
      const st = spsaStart(prev.theta.search, active, spsaSettings({ a, A, steps: settings.spsa.steps, c0: settings.spsa.c0 ?? SPSA_DEFAULTS.c0, cEnd: settings.spsa.cEnd ?? SPSA_DEFAULTS.cEnd, cap: settings.spsa.cap ?? SPSA_DEFAULTS.cap, ...(settings.spsa.gamma !== undefined ? { gamma: settings.spsa.gamma } : {}) }));
      const plan = spsaStepFile(settings, prev, st);
      if (settings.screen.then === 'stop') return { plan, hold: `screen.then is stop: step ${plan.step} (spsa) is planned; set spsa.marginEps from the screen's margin read, then dispatch step ${plan.step} (on a new SHA to take new settings)` };
      return { plan };
    }
    case 'spsa': {
      const nextState = summary.spsa!.next;
      if (nextState.k < settings.spsa.steps) return { plan: spsaStepFile(settings, prev, nextState) };
      return {
        plan: planStep({
          block: prev.block, step, kind: 'check', sha: prev.sha, side: prev.side, tuned: prev.tuned, opponent: prev.opponent,
          theta: nextState.theta, start: startOf(prev),
          settings: { ...common(settings, settings.trainingDebtsOff), stopBelow: settings.check.stopBelow, seMult: settings.check.seMult },
          deals: trainingDeals(settings, prev.block, step, settings.check.pairs),
        }),
      };
    }
    case 'check':
      if (summary.check!.stop) return { stop: `check: new table ${summary.check!.mean.toFixed(1)} +/- ${summary.check!.se.toFixed(1)} points against the start, below ${settings.check.stopBelow}: stop and report` };
      return {
        plan: planStep({
          block: prev.block, step, kind: 'keep', sha: prev.sha, side: prev.side, tuned: prev.tuned, opponent: prev.opponent,
          theta: prev.theta.search, start: prev.start!.search,
          settings: { ...common(settings, settings.keep.debtsOff), floor: settings.keep.floor },
          deals: keepDeals(settings, prev.block, step),
        }),
      };
    case 'keep':
      return { stop: `keep test: ${summary.keep!.keep ? 'KEEP' : 'FAIL (old numbers stay)'}; the pin gate is a local test` };
  }
}

/** A short text summary of a finished step (the .txt beside its file). */
export function summaryText(file: StepFile, s: StepSummary, next: Next): string {
  const head = [
    `Learn ${file.block} step ${file.step} (${file.kind}) at ${file.sha}, side ${file.side}`,
    `pairs ${s.pairs}, read ${s.read}, dropped ${s.dropped}; capped games plus ${s.capped.plus}, minus ${s.capped.minus}, both ${s.capped.both}; mean game ${s.meanSeconds.toFixed(1)} s`,
  ];
  const body: string[] = [];
  if (s.pilot) body.push(`pilot: ${s.pilot.vectors} vectors; excess variance ${s.pilot.excess.toFixed(1)} +/- ${s.pilot.excessSe.toFixed(1)} points^2 (between ${s.pilot.between.toFixed(1)}, noise ${s.pilot.noise.toFixed(1)}); signal SD ${s.pilot.signalSd.toFixed(1)} points; pair SD ${s.pilot.pairSd.toFixed(3)}`);
  if (s.screen) {
    body.push(`screen: residual SD ${s.screen.residualSd.toFixed(3)}, mean diff ${s.screen.meanDiff.toFixed(2)} points, BH ${s.screen.fdr}: ${s.screen.passed.length} pass`);
    for (const e of [...s.screen.effects].sort((a, b) => Math.abs(b.z) - Math.abs(a.z))) body.push(`  ${e.pass ? '*' : ' '} ${e.name.padEnd(28)} ${e.beta.toFixed(2).padStart(7)} +/- ${e.se.toFixed(2)}  swing ${e.swing < Math.log(1.5) - 1e-9 ? `x${Math.exp(e.swing).toFixed(3)} (bound)` : 'x1.5'}  z ${e.z.toFixed(2)}  p ${e.p.toFixed(4)}`);
  }
  if (s.screenMargin) {
    const m = s.screenMargin;
    body.push(`screen margin read (${m.pairs} pairs with end states): correlation of win and margin differences ${m.correlation.toFixed(3)}`);
    body.push(`margin read, BH ${s.screen?.fdr} with the win read's sign: ${m.passed.length} pass${m.passed.length ? ': ' + m.passed.join(' ') : ''}`);
    const passed = new Set([...(s.screen?.passed ?? []), ...m.passed]);
    for (const e of [...m.effects].sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).filter(e => passed.has(e.name) || Math.abs(e.z) >= 2))
      body.push(`  ${m.passed.includes(e.name) ? '*' : ' '} ${e.name.padEnd(28)} margin ${e.beta.toFixed(2).padStart(7)} +/- ${e.se.toFixed(2)}  z ${e.z.toFixed(2)}  p ${e.p.toFixed(4)}`);
  }
  if (s.spsa?.marginEps) body.push(`spsa objective: result + ${s.spsa.marginEps} * margin, ${s.spsa.scored} pairs scored`);
  if (s.spsa) body.push(`spsa: a_k ${s.spsa.ak.toFixed(4)}, c_k ${s.spsa.ck.toFixed(4)}, held ${s.spsa.held.join(' ') || 'none'}; gradient ${s.spsa.gradient.map(g => g.toFixed(3)).join(' ')}`);
  if (s.check) body.push(`check: ${s.check.mean.toFixed(2)} +/- ${s.check.se.toFixed(2)} points (n ${s.check.n}), stop ${s.check.stop}`);
  if (s.keep)
    for (const [name, r] of Object.entries({ combined: s.keep.combined, published: s.keep.published, family: s.keep.family, heldOut: s.keep.heldOut }))
      body.push(`keep ${name}: ${r.mean.toFixed(2)} +/- ${r.se.toFixed(2)} points (n ${r.n}), mean - 2 SE ${r.low.toFixed(2)}`);
  if (s.keep) body.push(`keep verdict: ${s.keep.keep ? 'KEEP' : 'FAIL'} ${s.keep.reasons.join('; ')}`);
  const tail = 'plan' in next ? (next.hold ? `chain stops (next file planned): ${next.hold}` : `next: step ${next.plan.step} (${next.plan.kind})`) : `chain stops: ${next.stop}`;
  return [...head, ...body, tail, ''].join('\n');
}
