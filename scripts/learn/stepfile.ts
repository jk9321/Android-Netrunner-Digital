/**
 * Learned round 1, part 3a: the step file `learn/round-1/<block>/step-<k>.json` (spec part 3; brief 3a `stepfile.ts`).
 *
 * One file per run (pilot, screen batch, SPSA step, check, keep test). It holds everything needed to rebuild both
 * arms' tables and the opponent's table of any pair without the code's defaults or the workflow's inputs: the tuned
 * side's entries and published table, the opponent's entries and published table, theta, the method's settings, and
 * per pair its deal, its perturbation seed (sign vector or Delta), its opponent pick (published or a draw seed), its
 * dither seed and each arm's result. `rebuildPair(file, i)` does that rebuild; `summarise.ts` computes the step.
 *
 * Arms: pilot and screen, centre +/- swing * signs; spsa, theta +/- c_k Delta (over the active coordinates); check and
 * keep, `plus` = the new table (theta) and `minus` = the block's start (`start`), no perturbation.
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildSpace, parseEntries, toValues, type Entry, type Values } from './entries';
import { opponentTable, type OpponentPick } from './opponent';
import { signVector } from './rng';
import { screenArms } from './screen';
import { spsaArms, spsaPerturb, type SpsaState } from './spsa';

export const STEP_FILE_VERSION = 1;

export type StepKind = 'pilot' | 'screen' | 'spsa' | 'check' | 'keep';
const KINDS: readonly StepKind[] = ['pilot', 'screen', 'spsa', 'check', 'keep'];

export interface ArmResult {
  /** The tuned side's result: 1 win, 0 loss, null when the game gave none (crash, missing shard). */
  result: 0 | 1 | null;
  seconds: number;
  /** The game hit the per-game time cap (a loss for the arm that capped). */
  capped: boolean;
  /** The crash's first line, when the game crashed (result null). */
  crashed?: string;
  /**
   * The game's end state: agenda points each side, the end reason (lossLog reasonOf: 'corp points',
   * 'runner points', 'flatline', 'corp decked', 'conceded', 'unfinished'; 'cap' for an in-process time cap, from the last
   * state an agent saw) and turns. Absent in files from before it, and for a game the supervisor killed or a crash.
   */
  end?: { corp: number; runner: number; reason: string; turns: number };
  /**
   * The misplay scanner's read of the game (scripts/scan/scan.mjs): its alarms (scripts/alarms.ts) as [kind, turn, side,
   * detail]. Optional: absent in files from before it and for a game with no alarm; nothing in the harness reads it.
   */
  scan?: { alarms: ScanAlarm[] };
}

export type ScanAlarm = [kind: string, turn: number, side: string, detail: string | null];

export type Perturb = { kind: 'sign'; seed: number } | { kind: 'delta'; seed: number } | { kind: 'none' };

export interface PairRecord {
  index: number;
  deal: { corp: string; runner: string; seed: number };
  /** True for the held-out decks (keep test only). */
  heldOut?: boolean;
  perturb: Perturb;
  opponent: OpponentPick;
  /** Seed of the integer dither, the same in both arms. */
  dither: number;
  plus: ArmResult;
  minus: ArmResult;
}

export interface StepSettings {
  /** pilot, screen: the swing in search space (ln 1.5). */
  swing?: number;
  /** pilot, screen: each coordinate's symmetric swing (min(swing, distance to the nearer bound)); the arms use these. */
  swings?: number[];
  /** screen: the Benjamini-Hochberg false discovery rate. */
  fdr?: number;
  /** spsa: the state at the step's start (its theta equals the file's theta). */
  spsa?: SpsaState;
  /**
   * The tuned side's published table follows each arm's played table (the other side models the arm's own numbers): true
   * for check and keep (R-D H3, 2026-12-05: a gain against a stale model of the tuned side would not survive the next block
   * or ship), absent or false for pilot, screen and SPSA (the block's fixed published table).
   */
  publishArms?: boolean;
  /** A step re-planned onto a new SHA before any game was played: the SHA it was first planned on. */
  rebasedFrom?: string;
  /** spsa: each active coordinate's arm centre m_j = clip(theta_j, lo + c_k, hi - c_k) and perturbation c_kj (spsa.ts). */
  spsaMid?: number[];
  spsaCk?: number[];
  /** check: stop rule. */
  stopBelow?: number;
  seMult?: number;
  /** keep: floor for each read (points). */
  floor?: number;
  /** Each side's base round: the tables in this file are that base with the settings' overrides. */
  base?: { corp: string; runner: string };
  /** spsa: the margin objective's eps(absent: win/loss alone). */
  marginEps?: number;
  /** Per-game time cap in seconds (from the pilot), and any other harness setting worth keeping. */
  gameCapSeconds?: number;
  [other: string]: unknown;
}

export interface StepFile {
  version: number;
  block: string;
  step: number;
  kind: StepKind;
  /** Full SHA the games ran on. */
  sha: string;
  /** The tuned side ('runner' or 'corp'). */
  side: string;
  tuned: { entries: Entry[]; published: Values };
  opponent: { entries: Entry[]; published: Values };
  /** Search-space point the step plays around (centre, SPSA theta, or the new table), and its values. */
  theta: { search: number[]; values: Values };
  /** check, keep: the block's start point (arm-). */
  start?: { search: number[]; values: Values };
  settings: StepSettings;
  pairs: PairRecord[];
  /** The parts played so far (one per workflow run), in order: pairs [from, to), games recorded, games missing. */
  parts?: { from: number; to: number; games: number; missing: number }[];
  /** What the step computed (summarise.ts); absent until the summary job runs. */
  summary?: unknown;
}

export function stepPath(block: string, step: number, root = 'learn/round-1'): string {
  return `${root}/${block}/step-${step}.json`;
}

export function writeStepFile(path: string, file: StepFile): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(file, null, 1) + '\n');
}

function fail(msg: string): never {
  throw new Error(`step file: ${msg}`);
}

/** Parses and checks a step file (shape, version, pair indexes, theta length). */
export function parseStepFile(json: unknown): StepFile {
  const f = json as StepFile;
  if (!f || typeof f !== 'object') fail('not an object');
  if (f.version !== STEP_FILE_VERSION) fail(`version ${String(f.version)}, expected ${STEP_FILE_VERSION}`);
  if (typeof f.block !== 'string' || !f.block) fail('block');
  if (!Number.isInteger(f.step) || f.step < 0) fail('step');
  if (!KINDS.includes(f.kind)) fail(`kind ${String(f.kind)}`);
  if (typeof f.sha !== 'string' || !/^[0-9a-f]{40}$/.test(f.sha)) fail('sha must be a full 40-character SHA');
  parseEntries(f.tuned?.entries);
  parseEntries(f.opponent?.entries);
  const coords = buildSpace(f.tuned.entries).coords.length;
  if (!Array.isArray(f.theta?.search) || f.theta.search.length !== coords) fail('theta.search length');
  if ((f.kind === 'check' || f.kind === 'keep') && f.start?.search?.length !== coords) fail(`${f.kind} needs start.search`);
  if (f.kind === 'spsa' && !f.settings?.spsa) fail('spsa needs settings.spsa');
  if (!Array.isArray(f.pairs)) fail('pairs');
  f.pairs.forEach((p, i) => {
    if (p.index !== i) fail(`pair ${i} has index ${p.index}`);
    const want = f.kind === 'pilot' || f.kind === 'screen' ? 'sign' : f.kind === 'spsa' ? 'delta' : 'none';
    if (p.perturb?.kind !== want) fail(`pair ${i}: ${f.kind} needs a ${want} perturbation`);
  });
  return f;
}

export function readStepFile(path: string): StepFile {
  return parseStepFile(JSON.parse(readFileSync(path, 'utf8')));
}

/** The search-space points of a pair's two arms. */
export function pairPoints(file: StepFile, pair: PairRecord): { plus: number[]; minus: number[] } {
  const n = file.theta.search.length;
  switch (file.kind) {
    case 'pilot':
    case 'screen': {
      if (pair.perturb.kind !== 'sign') throw new Error('pairPoints: expected a sign seed');
      return screenArms(file.theta.search, signVector(pair.perturb.seed, n), file.settings.swings ?? file.settings.swing ?? Math.log(1.5));
    }
    case 'spsa': {
      if (pair.perturb.kind !== 'delta') throw new Error('pairPoints: expected a Delta seed');
      const st = file.settings.spsa!;
      const state = { ...st, theta: file.theta.search };
      const perturb = file.settings.spsaCk && file.settings.spsaMid ? { mids: file.settings.spsaMid, cks: file.settings.spsaCk } : spsaPerturb(state, buildSpace(file.tuned.entries));
      return spsaArms(state, signVector(pair.perturb.seed, st.active.length), perturb);
    }
    case 'check':
    case 'keep':
      return { plus: [...file.theta.search], minus: [...file.start!.search] };
  }
}

/** Whether a step's arms publish their own tuned table (settings.publishArms; check and keep files planned before it existed: yes). */
export const publishesArms = (file: StepFile): boolean => file.settings.publishArms ?? (file.kind === 'check' || file.kind === 'keep');

/**
 * Pair `i`'s tables from the file alone: both arms' tuned tables, the opponent's played table, and the tuned side's
 * published table in each arm (the block's published table, or with publishArms the arm's own played table).
 */
export function rebuildPair(file: StepFile, i: number): { plus: Values; minus: Values; opponent: Values; published: { plus: Values; minus: Values } } {
  const pair = file.pairs[i];
  if (!pair) throw new Error(`rebuildPair: no pair ${i}`);
  const space = buildSpace(file.tuned.entries);
  const pts = pairPoints(file, pair);
  const plus = toValues(space, pts.plus, pair.dither, file.tuned.published);
  const minus = toValues(space, pts.minus, pair.dither, file.tuned.published);
  const own = publishesArms(file);
  return {
    plus,
    minus,
    opponent: opponentTable(buildSpace(file.opponent.entries), file.opponent.published, pair.opponent),
    published: { plus: own ? plus : file.tuned.published, minus: own ? minus : file.tuned.published },
  };
}

/**
 * A planned step moved onto a new SHA (the same block, step and kind) while none of its games has been played: the code
 * changed under a waiting step (e.g. a fix the step must play with). A step with a played part throws: its pairs would mix
 * two versions of the code. Check and keep take publishArms as today's code plans them.
 */
export function rebaseStep(file: StepFile, sha: string): StepFile {
  if ((file.parts ?? []).length) throw new Error(`step ${file.step} already has played parts at ${file.sha}: it cannot move to ${sha}`);
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('rebaseStep: a full SHA');
  const settings = file.kind === 'check' || file.kind === 'keep' ? { ...file.settings, publishArms: true } : file.settings;
  return { ...file, sha, settings: { ...settings, rebasedFrom: file.settings.rebasedFrom ?? file.sha } };
}

/**
 * A pair's outcome for the method (spec part 3, per-game time cap): a capped game is a loss for the arm that capped;
 * both capped, the pair is dropped; an arm with no result (and no cap) drops the pair.
 */
export function pairOutcome(pair: PairRecord): { plus: 0 | 1; minus: 0 | 1 } | null {
  const { plus, minus } = pair;
  if (plus.capped && minus.capped) return null;
  const p = plus.capped ? 0 : plus.result;
  const m = minus.capped ? 0 : minus.result;
  if (p === null || m === null) return null;
  return { plus: p, minus: m };
}
