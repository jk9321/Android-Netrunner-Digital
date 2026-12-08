/**
 * Learned round 1, part 3b: the games of a step part, and their results back into the step file.
 *
 * Game g of a part is pair (from + floor(g / 2)), arm plus for even g, minus for odd; process `shard` of `shards` plays
 * every g with g % shards === shard, so the two arms of a pair always play in different processes (part 1's rule) and
 * the width never changes which tables a game reads (they come from the file: `rebuildPair`). Results come back as the
 * tuned side's win (1), loss (0), or none (crash), with the game's seconds and the time cap's flag.
 */
import { rebuildPair, type ArmResult, type ScanAlarm, type StepFile } from './stepfile';
import type { Values } from './entries';
import { otherSide, type Side } from './registry';

export interface LearnJob {
  pair: number;
  arm: 'plus' | 'minus';
  seed: number;
  corp: string;
  runner: string;
  /** Whole tables by role: `active` is what each side plays, `published` what each side's model of the other reads. */
  tables: { active: Record<Side, Values>; published: Record<Side, Values> };
}

/** The games process `shard` of `shards` plays in pairs [from, to). */
export function learnJobs(file: StepFile, from: number, to: number, shard: number, shards: number): LearnJob[] {
  if (!(from >= 0 && to <= file.pairs.length && from <= to)) throw new Error(`learnJobs: pairs ${from}-${to} outside 0-${file.pairs.length}`);
  const side = file.side as Side;
  const opp = otherSide(side);
  const jobs: LearnJob[] = [];
  const built = new Map<number, ReturnType<typeof rebuildPair>>();
  for (let g = 0; g < 2 * (to - from); g++) {
    if (g % shards !== shard) continue;
    const pair = from + (g >> 1);
    const arm = g % 2 === 0 ? 'plus' : 'minus';
    if (!built.has(pair)) built.set(pair, rebuildPair(file, pair));
    const t = built.get(pair)!;
    const rec = file.pairs[pair];
    jobs.push({
      pair,
      arm,
      seed: rec.deal.seed,
      corp: rec.deal.corp,
      runner: rec.deal.runner,
      tables: {
        active: { [side]: t[arm], [opp]: t.opponent } as Record<Side, Values>,
        published: { [side]: t.published[arm], [opp]: file.opponent.published } as Record<Side, Values>,
      },
    });
  }
  return jobs;
}

/** What corp-losses.ts writes for a learn game (the fields read here; the rest of its record is ignored). */
export interface LearnRecord {
  pair: number;
  arm: 'plus' | 'minus';
  winner?: string;
  secs?: number;
  capped?: boolean;
  crashed?: string;
  /** The end state (absent in older records and for a game the supervisor killed or a crash). */
  corpScore?: number;
  runnerScore?: number;
  reason?: string;
  turns?: number;
  /** A game the supervisor killed (shard.mjs): no end state, whatever else the record holds. */
  killed?: string;
  /** The game's alarms for the misplay scanner (StepFile ArmResult.scan); absent when it had none. */
  scan?: { alarms: ScanAlarm[] };
}

/**
 * Lays a part's records into the step file (a new object). A capped game keeps result null with `capped` (pairOutcome
 * makes it a loss for that arm); a crash keeps null. Throws on a record outside the part or a game recorded twice.
 */
export function mergeRecords(file: StepFile, from: number, to: number, records: readonly LearnRecord[]): StepFile {
  const out: StepFile = { ...file, pairs: file.pairs.map(p => ({ ...p })) };
  const seen = new Set<string>();
  for (const r of records) {
    if (!(r.pair >= from && r.pair < to)) throw new Error(`mergeRecords: pair ${r.pair} outside the part ${from}-${to}`);
    if (r.arm !== 'plus' && r.arm !== 'minus') throw new Error(`mergeRecords: arm ${String(r.arm)}`);
    const key = `${r.pair}/${r.arm}`;
    if (seen.has(key)) throw new Error(`mergeRecords: game ${key} recorded twice`);
    seen.add(key);
    const arm: ArmResult = {
      result: r.crashed || r.capped ? null : r.winner === file.side ? 1 : 0,
      seconds: r.secs ?? 0,
      capped: !!r.capped,
      ...(r.crashed ? { crashed: r.crashed.slice(0, 200) } : {}),
      ...(!r.crashed && !r.killed && typeof r.corpScore === 'number' && typeof r.runnerScore === 'number' && typeof r.reason === 'string'
        ? { end: { corp: r.corpScore, runner: r.runnerScore, reason: r.reason, turns: r.turns ?? 0 } }
        : {}),
      ...(!r.killed && r.scan?.alarms?.length ? { scan: { alarms: r.scan.alarms } } : {}),
    };
    out.pairs[r.pair] = { ...out.pairs[r.pair], [r.arm]: arm };
  }
  const missing = 2 * (to - from) - seen.size;
  out.parts = [...(file.parts ?? []), { from, to, games: seen.size, missing }];
  return out;
}

/** Pairs [from, to) of the next part: the first pairs not yet in a part, at most `maxPairs`; null when every pair is played. */
export function nextPart(file: StepFile, maxPairs: number): { from: number; to: number } | null {
  const from = (file.parts ?? []).reduce((m, p) => Math.max(m, p.to), 0);
  if (from >= file.pairs.length) return null;
  return { from, to: Math.min(file.pairs.length, from + Math.max(1, maxPairs)) };
}

/**
 * The width of a part: runners (4 processes each) so no process plays more than `maxPerProcess` games and, where the
 * gate's width allows fewer, about 25 or more (a small step does not hold 36 runners for a few games each).
 */
export function partWidth(games: number, maxRunners: number, maxPerProcess: number): number {
  return Math.min(maxRunners, Math.max(1, Math.ceil(games / (4 * maxPerProcess)), Math.floor(games / 100)));
}
