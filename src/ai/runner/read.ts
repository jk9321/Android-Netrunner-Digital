import type { CardInstance, GameState } from '../../core';
import { counters } from '../../core/engine/cardEffects';
import { runClick, type RunOptions } from '../runs';
import { type CardTake, cardTakes, runPayers, takeRate } from './cardCredits';
import { runLine } from './runLine';
import { rezzedOn } from './walkWorth';

/**
 * R-C1 W2 commit 2 (brief rc1-w2-readers-move.md, 4.3 readers 1, 4 and 5; Rev 1 S5, S6, S8, M2, M10): the Runner's run
 * decisions read the walk (runner/runLine.ts), every Runner's at every step since untangle U1c (brief
 * u1c-reply-reads-walk.md: the fenced path, the old runScore and its helpers behind the reply row, tracker R-140, was
 * deleted with the row). Each reader is one function here.
 *
 *   runWorth     a run's worth on one server, net of its click (the best line's worth; minus infinity when the walk
 *                refuses the question): the server prompts, a run event's run, Alarm Clock, the dig check
 *   bestServer   the best of some servers (the caller reads the best alone, C6)
 *   rankRuns     the ranking's run actions, each asked (S6's server-order bound is gone: bar 4(b) found its hand-built
 *                ceiling below a run's worth, and it saved about 2% of the Runner's time); rankRunRows the same with each
 *                row's click part and count, runRow and bestLine one run's and the best server's (R-C2 Part 2a's rows)
 *   shortfall    saveUpTarget's: the least pool at which the walk's best line gets in as often as it ever does, less
 *                the pool now (M2: the Runner's member values)
 *   runOutcome   the planner's playout (reader 4, S8): the run's worth with what the board carries taken off it
 */

/** Reader 1: the worth of a run on `server` for the Runner deciding now. */
export function runWorth(state: GameState, server: string, options: RunOptions = {}): number {
  const a = runLine(state, server, options, { line: false });
  return a.refused ? -Infinity : a.worth;
}

/** The best server of `servers` for a caller that reads the best alone (C6), and its worth; null with none. */
export function bestServer(state: GameState, servers: string[], options: (server: string) => RunOptions): { server: string | null; worth: number } {
  let best: { server: string | null; worth: number } = { server: null, worth: -Infinity };
  for (const id of servers) {
    const w = runWorth(state, id, options(id));
    if (w > best.worth) best = { server: id, worth: w };
  }
  return best;
}

/**
 * R-C2 Part 2a (brief rc2-part2a-one-scale.md rev 1, S1-S3): a run row's walk side, from ONE lined ask (the line pass's
 * value is the search's, the frame checks enforce it): `worth` is reader 1's (as runWorth), `clicks` its click part
 * (`p.clicks`, a cost already inside the worth) and `n` the line's click count (the run's own and each the line spends,
 * runOutcome's arithmetic; never clicks / runClick). A ranking's row asks plan, so the run's own click is always taken.
 * Refused: worth minus infinity. No parts (every way fails, or a flatline's end): n 0, the row is the worth alone.
 */
export interface RunRow {
  worth: number;
  clicks: number;
  n: number;
}
export function runRow(state: GameState, server: string, options: RunOptions = {}): RunRow {
  const a = runLine(state, server, options);
  if (a.refused) return { worth: -Infinity, clicks: 0, n: 0 };
  if (!a.parts || !a.end || a.startClicks === undefined) return { worth: a.worth, clicks: 0, n: 0 };
  return { worth: a.worth, clicks: a.parts.clicks, n: 1 + a.startClicks - a.end.clicks };
}

/** bestServer from lined asks (Part 2a's rows): the best server's RunRow; the same server and worth bestServer gives. */
export function bestLine(state: GameState, servers: string[], options: (server: string) => RunOptions): RunRow & { server: string | null } {
  let best: RunRow & { server: string | null } = { server: null, worth: -Infinity, clicks: 0, n: 0 };
  for (const id of servers) {
    const r = runRow(state, id, options(id));
    if (r.worth > best.worth) best = { ...r, server: id };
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
  return rankRunRows(state, asks).map(r => r.worth);
}
/** rankRuns' rows with their click part and count (Part 2a: runnerAI.ts adds the board's part; `worth` is rankRuns' number). */
export function rankRunRows(state: GameState, asks: RunAsk[]): RunRow[] {
  const click = runClick(state);
  return asks.map(a => {
    const r = runRow(state, a.server, a.options);
    return !Number.isFinite(r.worth) || r.worth + click <= NOTHING ? { worth: -Infinity, clicks: 0, n: 0 } : { ...r, worth: r.worth + a.extra };
  });
}
/** A run's worth at most this over the click's price is no gain (rounding in the walk's sums). */
const NOTHING = 1e-9;

/**
 * Reader 6 (Tāo Salonga's swap, brief 4.3 reader 6): what the Runner pays to get into `server`, read from reader 1's line:
 * its spends on the end board without the breach (the money, the clicks, the damage, the tags, the counters, the cards
 * lost, the labels and the outside price: the line's worth less its breach). A best line that does not get in (a
 * jack-out, the run ended, refused) pays `stop`: today's per-ice cap (iceValues.ts iceStop) for each ice on the server.
 */
export function entryCost(state: GameState, server: string, options: RunOptions, stop: number): number {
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
 * now gets in as often, cap + 1 when the pool now plus `cap` does not (fewer walks).
 */
export function shortfall(state: GameState, server: string, cap = MAX_POOL): number | null {
  const chance = (pool: number) => {
    const s = { ...state, runner: { ...state.runner, credits: pool } };
    const a = runLine(s, server, {}, { line: false, breachOnly: true });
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
 * off the cards that held them. R-146 (ruling 15:10Z): which cards, and in which order, is cardCredits.ts cardTakes' (the
 * engine's order, the one the walk's money part prices), so the board the leaf prices and the worth's card part agree card
 * by card. Unlike a run event's fund (it does not outlive the run, 10.6.3b), they stay on the board, so the board carries
 * them and the playout's leaf prices them. Returns the rig and the takes that could not be written (a kept card the walk
 * counted that `onto` does not hold).
 */
function spendFromCards(rig: CardInstance[][], takes: CardTake[]): { rig: CardInstance[][]; unwritten: CardTake[] } {
  const want = new Map<string, number>();
  for (const t of takes) if (t.card && t.kept) want.set(t.card.instanceId, (want.get(t.card.instanceId) ?? 0) + t.n);
  const done = new Set<string>();
  const out = rig.map(list =>
    list.map(c => {
      const n = Math.min(want.get(c.instanceId) ?? 0, counters(c, 'credit'));
      if (!want.has(c.instanceId)) return c;
      done.add(c.instanceId);
      return n > 0 ? { ...c, tokens: { ...c.tokens, credit: counters(c, 'credit') - n } } : c;
    }),
  );
  return { rig: out, unwritten: takes.filter(t => t.kept && (!t.card || !done.has(t.card.instanceId))) };
}

/**
 * Reader 4 (the planner's playout, S8): a run on `server` asked from `state` (the board before its click), its end put on
 * `onto` (`state` for a plain run; for a run event, the board after the card is played and its run begun). Each quantity
 * is priced once: the board carries what the line left (the pool, the clicks, the grip and the hand size after core
 * damage, the tags, the counters, the rig cards gone or bounced, the Corp's credits, the run's record), so the worth
 * keeps only what the board does not (the breach, the clicks, the labels, the outside price); the clicks are also taken
 * off the board (S8: the leaf gives a click left no worth, so the rest of the turn must not spend it again). Under
 * Diviner's chance the board is the run going on (the line pass's end board). Each change is the line's, from `state`,
 * applied to `onto`.
 * `clicks` (R-C2 Part 1c, rulings rev 1 S3): the worth's click part, `p.clicks` (the run's own click when planning and each
 * click the line spends), already inside the worth; no reader yet (Part 2a's rows read runRow's). The planner's type is structural.
 */
export function runOutcome(state: GameState, server: string, options: RunOptions = {}, onto: GameState = state): { worth: number; after: GameState; clicks: number } | null {
  const a = runLine(state, server, options);
  if (a.refused || !a.end || !a.parts || a.startClicks === undefined || !Number.isFinite(a.worth)) return null;
  const e = a.end;
  const p = a.parts;
  // The money part is the pool's and the unknown ice's credits (walkWorth.ts endParts), the cards' credits are priced with
  // the counters, each at its card's counterWorth (R-146); the board carries the pool's and the cards' (F3), so the worth
  // gives both back, less the cards' part the board could not carry
  const fromCards = a.startCards ? { hosted: a.startCards.hosted - a.end.hosted, stealth: a.startCards.stealth - a.end.stealth } : { hosted: 0, stealth: 0 };
  const r0 = onto.runner;
  const cards = spendFromCards([r0.rig.programs, r0.rig.hardware, r0.rig.resources], cardTakes(runPayers(state), fromCards.hosted, fromCards.stealth));
  const unwritten = cards.unwritten.reduce((n, t) => n + t.n * takeRate(state, t), 0);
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
  return { worth, after, clicks: p.clicks };
}
