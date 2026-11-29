import type { GameState } from '../../core';
import { breachAccesses, runCreditSpend, runScore, runShortfall, serverValue, type RunOptions } from '../runs';
import { boundK, walkReads } from './callers';
import { runLine } from './runLine';
import { gatherRun } from './walkView';

/**
 * R-C1 W2 commit 2 (brief rc1-w2-readers-move.md, 4.3 readers 1, 4 and 5; Rev 1 S5, S6, S8, M2, M10): the Runner's run
 * decisions read the walk (runner/runLine.ts) for the caller kinds whose table row reads it (runner/callers.ts
 * walkReads); the rest take the fenced path, today's runScore and its helpers (tracker R-140: the reply's later run
 * decisions, Jeff's B, closed at the Corp untangle). Each reader is one function here, so the fence is one place a
 * code-health test reads (tests/codeHealth.test.ts).
 *
 *   runWorth     a run's worth on one server, in runScore's units (the best line's worth; minus infinity when the walk
 *                refuses the question): the server prompts, a run event's run, Alarm Clock, the dig check
 *   bestServer   the best of some servers (the bound exact: the caller reads the best alone, C6)
 *   rankRuns     the ranking's run actions, the bound kept exact for the caller's first k (S6, callers.ts boundRows)
 *   shortfall    saveUpTarget's: the least pool at which the walk's best line gets in as often as it ever does, less
 *                the pool now (M2: the Runner's member values)
 *   runOutcome   the planner's playout (reader 4, S8): the run's worth with what the board carries taken off it
 */

/** Reader 1: the worth of a run on `server` for the Runner deciding now. */
export function runWorth(state: GameState, server: string, options: RunOptions = {}): number {
  if (!walkReads('ranking')) return runScore(state, server, options); // R-140: the fenced path
  const a = runLine(state, server, options, { line: false });
  return a.refused ? -Infinity : a.worth;
}

/**
 * The most a run on `server` can be worth (S6's ceiling): the breach on the largest purse any line can leave (the pool
 * with the run's possible gains, the run-only credits, the clicks after the run's own), the rig's extra accesses net of
 * their cost, the success bonus and credits, and what the line can gain on the way (Side Hustle, Knickknack). Every
 * other term of a line's worth is a cost (0 or more), so no line on the server is worth more.
 */
export function runCeiling(state: GameState, server: string, options: RunOptions = {}): number {
  const q = gatherRun(state, server, options);
  if (typeof q === 'string') return -Infinity;
  const gain = q.board.runBegins.reduce((n, b) => n + (b.credits ? b.credits.hosted + b.credits.place : 0) + (b.trashForCost && !b.trashForCost.used ? Math.max(0, ...b.trashForCost.costs) : 0), 0);
  const id = options.breachAs ?? server;
  const extra = breachAccesses(state, id);
  const purse = { pool: state.runner.credits + gain, runOnly: q.first.fund + q.first.hosted + q.first.stealth, clicks: q.clicks };
  const board: GameState = { ...state, runner: { ...state.runner, credits: purse.pool } };
  const breach = options.noBreach ? 0 : serverValue(board, id, (options.extraAccesses ?? 0) + extra.accesses, options.memory, options.wary, { purse }) - extra.cost;
  // A gain's worth is at most the gain (a credit is worth at most 1 on the slide, and the line's money term is its spend)
  return Math.max(0, breach) + (options.successBonus ?? 0) + Math.max(0, options.successCredits ?? 0) + gain;
}

/** The best server of `servers` for a caller that reads the best alone (C6: exact), and its worth; null with none. */
export function bestServer(state: GameState, servers: string[], options: (server: string) => RunOptions): { server: string | null; worth: number } {
  if (!walkReads('ranking')) {
    let best: { server: string | null; worth: number } = { server: null, worth: -Infinity };
    for (const id of servers) {
      const w = runScore(state, id, options(id));
      if (w > best.worth) best = { server: id, worth: w };
    }
    return best;
  }
  const ranked = servers.map(id => ({ id, top: runCeiling(state, id, options(id)) })).sort((a, b) => b.top - a.top);
  let best: { server: string | null; worth: number } = { server: null, worth: -Infinity };
  for (const s of ranked) {
    if (RUN_BOUND && s.top < best.worth) continue;
    const w = runWorth(state, s.id, options(s.id));
    if (w > best.worth) best = { server: s.id, worth: w };
  }
  return best;
}

/**
 * The bound's switch, for scripts only (bar 4(b)'s exactness lockstep patches this line's text; no tuning.plan switch).
 * Named for removal with the hand-built ceiling (Rev 1 M12).
 */
export const RUN_BOUND = true;

/** One run action of the ranking: its server, its options, and what the ranking adds to its worth (the nudge). */
export interface RunAsk {
  server: string;
  options: RunOptions;
  extra: number;
}

/** A run action's rating: its score, and whether the walk was asked (false: the score is its ceiling, a finite mark). */
export interface RunRating {
  score: number;
  exact: boolean;
}

/**
 * The ranking's run actions (C6, S6): each its worth plus `extra`, asked in order of its ceiling; a run whose ceiling
 * is below the k-th best score of `others` and the runs asked (k from the caller's row) is not asked and gets its
 * ceiling as a finite mark, below the k-th, so it is never among the first k and planTurn still finds it rated.
 * `others`: the scores of the ranking's other actions that every reader of the first k keeps (the caller leaves out
 * END_TURN, START_TURN and GAIN_CREDIT, which planTurn may drop: the k-th of fewer scores is no higher, so the bound
 * stays exact for every reader).
 */
export function rankRuns(state: GameState, asks: RunAsk[], others: number[]): RunRating[] {
  const k = boundK();
  const top = asks.map((a, i) => ({ i, top: runCeiling(state, a.server, a.options) + a.extra })).sort((a, b) => b.top - a.top);
  const kept = others.filter(Number.isFinite).sort((a, b) => b - a).slice(0, k);
  const out: RunRating[] = asks.map(() => ({ score: -Infinity, exact: true }));
  for (const t of top) {
    const kth = kept.length >= k ? kept[k - 1] : -Infinity;
    if (RUN_BOUND && t.top < kth) {
      out[t.i] = { score: Number.isFinite(t.top) ? t.top : -Infinity, exact: !Number.isFinite(t.top) };
      continue;
    }
    const w = runWorth(state, asks[t.i].server, asks[t.i].options);
    const score = Number.isFinite(w) ? w + asks[t.i].extra : w;
    out[t.i] = { score, exact: true };
    if (Number.isFinite(score)) {
      kept.push(score);
      kept.sort((a, b) => b - a);
      kept.length = Math.min(kept.length, k);
    }
  }
  return out;
}

/**
 * Reader 6 (Tāo Salonga's swap, brief 4.3 reader 6): what the Runner pays to get into `server`, read from reader 1's line:
 * its spends on the end board without the breach (the money, the clicks, the damage, the tags, the counters, the cards
 * lost, the labels and the outside price: the line's worth less its breach). A best line that does not get in (a
 * jack-out, the run ended, refused) pays `stop`: today's per-ice cap (iceValues.ts iceStop) for each ice on the server.
 * The fenced path: undefined (the caller keeps today's iceCost sum).
 */
export function entryCost(state: GameState, server: string, options: RunOptions, stop: number): number | undefined {
  if (!walkReads('ranking')) return undefined;
  const a = runLine(state, server, options);
  if (a.refused || !a.reaches || !a.parts) return stop * (state.corp.servers[server]?.ice.length ?? 0);
  return Math.max(0, a.parts.breach - a.worth);
}

/** The pools the shortfall's search reads (W1 rule 1's range). */
const MAX_POOL = 30;

/**
 * saveUpTarget's shortfall (4.3 reader 1, M2): the least pool at which the walk's best line breaches `server` as often as
 * at the largest pool (the breach's chance with the Runner's member values: Diviner's chance a share), less the pool now;
 * null when no pool gets in. With `cap` the answer is exact only where the caller reads it, in (0, cap]: 0 when the pool
 * now gets in as often, cap + 1 when the pool now plus `cap` does not (fewer walks). The fenced path: runShortfall.
 */
export function shortfall(state: GameState, server: string, cap = MAX_POOL): number | null {
  if (!walkReads('ranking')) return runShortfall(state, server);
  const chance = (pool: number) => {
    const s = { ...state, runner: { ...state.runner, credits: pool } };
    const a = runLine(s, server, {}, { line: false, worth: e => (e.kind === 'breach' ? 1 : 0) });
    return a.refused ? 0 : Math.max(0, a.worth);
  };
  const now = state.runner.credits;
  const top = Math.max(MAX_POOL, now);
  const most = chance(top);
  if (most <= 0) return null;
  const enough = (pool: number) => pool >= top || chance(pool) >= most - 1e-9;
  if (enough(now)) return 0;
  if (!enough(now + cap)) return cap + 1;
  // The chance only rises with the pool: the least pool in (now, now + cap] that reaches `most`
  let lo = now + 1;
  let hi = now + cap;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (enough(mid)) hi = mid;
    else lo = mid + 1;
  }
  return lo - now;
}

/**
 * Reader 4 (the planner's playout, S8): a run on `server` asked from `state` (the board before its click), its end put on
 * `onto` (`state` for a plain run; for a run event, the board after the card is played and its run begun). Each quantity
 * is priced once: the board carries what the line left (the pool, the clicks, the grip and the hand size after core
 * damage, the tags, the counters, the rig cards gone or bounced, the Corp's credits, the run's record), so the worth
 * keeps only what the board does not (the breach, the clicks, the labels, the outside price); the clicks are also taken
 * off the board (S8: the leaf gives a click left no worth, so the rest of the turn must not spend it again). Under
 * Diviner's chance the board is the run going on (the line pass's end board). Each change is the line's, from `state`,
 * applied to `onto`. The fenced path: undefined (the caller keeps runScore and runCreditSpend, today's).
 */
export function runOutcome(state: GameState, server: string, options: RunOptions = {}, onto: GameState = state): { worth: number; after: GameState } | null | undefined {
  if (!walkReads('ranking')) return undefined;
  const a = runLine(state, server, options);
  if (a.refused || !a.end || !a.parts || a.startClicks === undefined || !Number.isFinite(a.worth)) return null;
  const e = a.end;
  const p = a.parts;
  const worth = a.worth + p.money + p.damage + p.tags + p.counters + p.lostCards;
  const r = onto.runner;
  const was = state.runner;
  const gone = new Set(e.gone.filter(i => !e.bounced.includes(i)).map(i => a.rig[i]));
  const back = new Set(e.bounced.map(i => a.rig[i]));
  const keep = <T extends { instanceId: string }>(list: T[]) => list.filter(c => !gone.has(c.instanceId) && !back.has(c.instanceId));
  const rig = [...r.rig.programs, ...r.rig.hardware, ...r.rig.resources];
  const counted = (list: typeof r.rig.programs) =>
    keep(list).map(c => {
      const i = a.rig.indexOf(c.instanceId);
      if (i < 0) return c;
      const tokens = { ...c.tokens };
      if (tokens.virus !== undefined || e.virus[i]) tokens.virus = e.virus[i];
      if (tokens.power !== undefined || e.power[i]) tokens.power = e.power[i];
      return { ...c, tokens };
    });
  // The grip: damage takes cards (which ones is chance; the playout keeps the first ones), a bounce adds the card back
  const grip = [...r.grip.slice(0, Math.max(0, r.grip.length - e.damage - e.discard)), ...rig.filter(c => back.has(c.instanceId))];
  // The run's record: a run begun on `onto` has its entry (the engine's, at initiation); a plain run's is added
  const record = { server, successful: e.kind === 'breach' };
  const runs = onto.activeRun ? [...onto.runsThisTurn.slice(0, -1), record] : [...onto.runsThisTurn, record];
  // The clicks: the run's own (taken on `onto` if begun there) and those the line spent after it (from the run's start clicks)
  const clicks = onto.runner.clicks - (onto.activeRun ? 0 : 1) - (a.startClicks - e.clicks);
  const after: GameState = {
    ...onto,
    activeRun: null,
    pendingPrompts: [],
    runsThisTurn: runs,
    corp: { ...onto.corp, credits: onto.corp.credits + (e.corp - state.corp.credits) },
    runner: {
      ...r,
      credits: Math.max(0, r.credits - (was.credits - e.pool)),
      clicks: Math.max(0, clicks),
      tags: Math.max(0, r.tags + (e.tags - was.tags)),
      handSizeLimit: r.handSizeLimit - e.core,
      grip,
      rig: { ...r.rig, programs: counted(r.rig.programs), hardware: keep(r.rig.hardware), resources: counted(r.rig.resources) },
    },
  };
  return { worth, after };
}

/** Today's playout credits (runCreditSpend), for the fenced path's caller. */
export const fencedRunCredits = runCreditSpend;
