import type { CardInstance, GameState } from '../../core';
import { counters } from '../../core/engine/cardEffects';
import { runCreditKind } from '../walk/runCredits';
import { runClick, runCreditSpend, runScore, runShortfall, spendCost, type RunOptions } from '../runs';
import { walkReads } from './callers';
import { runLine } from './runLine';
import { rezzedOn } from './walkWorth';

/**
 * R-C1 W2 commit 2 (brief rc1-w2-readers-move.md, 4.3 readers 1, 4 and 5; Rev 1 S5, S6, S8, M2, M10): the Runner's run
 * decisions read the walk (runner/runLine.ts) for the caller kinds whose table row reads it (runner/callers.ts
 * walkReads); the rest take the fenced path, today's runScore and its helpers (tracker R-140: the reply's later run
 * decisions, Jeff's B, closed at the Corp untangle). Each reader is one function here, so the fence is one place a
 * code-health test reads (tests/codeHealth.test.ts).
 *
 *   runWorth     a run's worth on one server, in runScore's units (the best line's worth; minus infinity when the walk
 *                refuses the question): the server prompts, a run event's run, Alarm Clock, the dig check
 *   bestServer   the best of some servers (the caller reads the best alone, C6)
 *   rankRuns     the ranking's run actions, each asked (S6's server-order bound is gone: bar 4(b) found its hand-built
 *                ceiling below a run's worth, and it saved about 2% of the Runner's time)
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

/** The best server of `servers` for a caller that reads the best alone (C6), and its worth; null with none. */
export function bestServer(state: GameState, servers: string[], options: (server: string) => RunOptions): { server: string | null; worth: number } {
  const worth = walkReads('ranking') ? runWorth : runScore; // R-140: runScore on the fenced path
  let best: { server: string | null; worth: number } = { server: null, worth: -Infinity };
  for (const id of servers) {
    const w = worth(state, id, options(id));
    if (w > best.worth) best = { server: id, worth: w };
  }
  return best;
}

/** One run action of the ranking: its server, its options, and what the ranking adds to its worth (the nudge). */
export interface RunAsk {
  server: string;
  options: RunOptions;
  extra: number;
}

/**
 * The ranking's run actions (C6): each its worth plus `extra` (minus infinity where the walk refuses the question). W2
 * bar 9 (the Runner rework ruling 00:14Z): a run worth no more than its click buys nothing (its best line jacks out at
 * once, or walks into a server with nothing to gain) and is not offered: minus infinity. The other actions' scores and
 * the run's worth are two prices of a click (tracker R-147, CP2), so such a run outranked a credit at 0 credits.
 */
export function rankRuns(state: GameState, asks: RunAsk[]): number[] {
  const click = runClick(state);
  return asks.map(a => {
    const w = runWorth(state, a.server, a.options);
    return !Number.isFinite(w) || w + click <= NOTHING ? -Infinity : w + a.extra;
  });
}
/** A run's worth at most this over the click's price is no gain (rounding in the walk's sums). */
const NOTHING = 1e-9;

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
 * CP1 fix round F3 (audit AI-W2-OUTCOME-HOSTED-FREE; ruling 2026-11-30 10:22Z): the credits the line spent from cards come
 * off the cards that held them, as the walk's first state counts them (walk/runCredits.ts runCreditKind, the gathering's
 * own filter): `stealth` from stealth cards, `hosted` from the other cards whose hosted credits pay during runs, each in
 * rig order (programs,
 * hardware, resources; which card of a kind pays first is the engine's split, not the walk's, so the order is a choice
 * that keeps the sum). Unlike a run event's fund (it does not outlive the run, 10.6.3b), they stay on the board, so the
 * board carries them and the playout's leaf prices them. Returns the rig and what could not be taken off (a card the walk
 * counted that `onto` does not hold).
 */
function spendFromCards(rig: CardInstance[][], hosted: number, stealth: number): { rig: CardInstance[][]; left: number } {
  let h = Math.max(0, hosted);
  let st = Math.max(0, stealth);
  const out = rig.map(list =>
    list.map(c => {
      const have = counters(c, 'credit');
      if (have <= 0 || (h <= 0 && st <= 0)) return c;
      const kind = runCreditKind(c);
      let n = 0;
      if (kind === 'stealth') {
        n = Math.min(have, st);
        st -= n;
      } else if (kind === 'hosted') {
        n = Math.min(have, h);
        h -= n;
      }
      return n > 0 ? { ...c, tokens: { ...c.tokens, credit: have - n } } : c;
    }),
  );
  return { rig: out, left: h + st };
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
  // The money part is the pool's, the cards' and the unknown ice's credits in one spendCost (walkWorth.ts endParts); the
  // board carries the pool's and the cards' (F3), so the worth gives it back, less what the cards could not carry
  const fromCards = a.startCards ? { hosted: a.startCards.hosted - a.end.hosted, stealth: a.startCards.stealth - a.end.stealth } : { hosted: 0, stealth: 0 };
  const r0 = onto.runner;
  const cards = spendFromCards([r0.rig.programs, r0.rig.hardware, r0.rig.resources], fromCards.hosted, fromCards.stealth);
  const total = fromCards.hosted + fromCards.stealth + state.runner.credits - a.end.pool;
  const unwritten = cards.left > 0 && total > 0 ? spendCost(state, total) - spendCost(state, Math.max(0, total - cards.left)) : 0;
  // V8 (rev 1, red team S3): the Corp's credits are on the board too (below), priced by the leaf's sideCreditValue
  const worth = a.worth + p.money - unwritten + p.damage + p.tags + p.counters + p.lostCards + p.corpMoney;
  const [programs, hardware, resources] = cards.rig;
  const r = { ...r0, rig: { ...r0.rig, programs, hardware, resources } };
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
    // V8 (rev 1, red team S2): the ice the Corp rezzed on the line stays rezzed for the rest of the turn (its cost is in the
    // Corp's credits): a second run meets it rezzed
    corp: { ...onto.corp, credits: onto.corp.credits + (e.corp - state.corp.credits), ...(e.up.length ? { servers: rezzedOn(onto, e.up) } : {}) },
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
