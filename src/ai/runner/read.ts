import { type CardInstance, type GameState, cardDef } from '../../core';
import { counters } from '../../core/engine/cardEffects';
import { WINNING_SCORE } from '../../core/engine/helpers';
import { updateRdKnowledge } from '../../core/engine/rdKnowledge';
import { NOTHING, breachAccesses, runClick, stealSet, type RunOptions } from '../runs';
import { plan } from '../pricing';
import { corpDecksOut } from '../valueModel';
import { type CardTake, cardTakes, runPayers, takeRate } from './cardCredits';
import { runLine } from './runLine';
import { type EndBoard, cardGain, rezzedOn, runSpendSurcharge } from './walkWorth';
import type { WalkStopper } from '../walk/traversal';

/**
 * The Runner's run decisions read the walk (runner/runLine.ts), every Runner's at every step. Each reader is one function
 * here.
 *
 *   runWorth     a run's worth on one server, net of its click (the best line's worth; minus infinity when the walk
 *                refuses the question): the server prompts, a run event's run, Alarm Clock
 *   bestServer   the best of some servers (the caller reads the best alone)
 *   rankRunRows  the ranking's run actions, each asked, with each row's click part and count; runRow and bestLine one
 *                run's and the best server's
 *   runOutcome   the planner's playout (reader 4): the run's worth with what the board carries taken off it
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
 * A run row's walk side, from ONE lined ask (the line pass's
 * value is the search's, the frame checks enforce it): `worth` is reader 1's (as runWorth), `clicks` its click part
 * (`p.clicks`, a cost already inside the worth) and `n` the line's click count (the run's own and each the line spends,
 * runOutcome's arithmetic; never clicks / runClick). A ranking's row asks plan, so the run's own click is always taken.
 * Refused: worth minus infinity. No parts (every way fails, or a flatline's end): n 0, the row is the worth alone.
 */
export interface RunRow {
  worth: number;
  clicks: number;
  n: number;
  /**
   * R-281: the start-of-run surcharge on the line's spend (walkWorth.ts runSpendSurcharge), already taken off `worth`;
   * 0 at runSpend 1. The null-run cuts read the worth without it (rankRunRows, runnerAI.ts freeRunCut): a run that buys
   * nothing is cut at its click, whatever the weight.
   */
  surcharge?: number;
  /**
   * R-193: the line's success credits (successGain: 0 unless the card's run succeeded on its end; R-261a cardGain adds
   * the card's endCredits on every end), the card they leave (successFrom), and what W1 holds of them ((1 - win) x EndParts.payoff): the
   * ranking's row gives that back and carries the gain on its board.
   */
  gain?: number;
  from?: string;
  payoff?: number;
}
export function runRow(state: GameState, server: string, options: RunOptions = {}): RunRow {
  const a = runLine(state, server, options);
  if (a.refused) return { worth: -Infinity, clicks: 0, n: 0 };
  if (!a.parts || !a.end || a.startClicks === undefined) return { worth: a.worth, clicks: 0, n: 0 };
  const gain = cardGain(options, a.end);
  const surcharge = runSpendSurcharge(a.parts);
  const row: RunRow = { worth: a.worth - surcharge, clicks: a.parts.clicks, n: 1 + a.startClicks - a.end.clicks, ...(surcharge !== 0 ? { surcharge } : {}) };
  return gain > 0 ? { ...row, gain, ...(options.successFrom ? { from: options.successFrom } : {}), payoff: (1 - a.parts.win) * a.parts.payoff } : row;
}

/** bestServer from lined asks: the best server's RunRow; the same server and worth bestServer gives. */
export function bestLine(state: GameState, servers: string[], options: (server: string) => RunOptions): RunRow & { server: string | null } {
  let best: RunRow & { server: string | null } = { server: null, worth: -Infinity, clicks: 0, n: 0 };
  for (const id of servers) {
    const r = runRow(state, id, options(id));
    if (r.worth > best.worth) best = { ...r, server: id };
  }
  return best;
}

/** One run action of the ranking: its server and its options. */
export interface RunAsk {
  server: string;
  options: RunOptions;
}

/**
 * The ranking's run actions, each its row: the worth (minus infinity where the walk refuses the question), its click
 * part and count (runnerAI.ts adds the board's part). A run worth no
 * more than its click buys nothing (its best line jacks out at once, or walks into a server with nothing to gain) and is
 * not offered: minus infinity. The other actions' scores and the run's worth are two prices of a click (tracker R-147),
 * so such a run would outrank a credit at 0 credits. (rankRuns, the worths alone, is tests/helpers/pricing.ts runRank's.)
 */
export function rankRunRows(state: GameState, asks: RunAsk[]): RunRow[] {
  const click = runClick(state);
  return asks.map(a => {
    const r = runRow(state, a.server, a.options);
    // R-281: the cut reads the walk's worth before the run's surcharge (RunRow.surcharge)
    return !Number.isFinite(r.worth) || r.worth + (r.surcharge ?? 0) + click <= NOTHING ? { worth: -Infinity, clicks: 0, n: 0 } : r;
  });
}

/**
 * Audit AI-W2-OUTCOME-HOSTED-FREE: the credits the line spent from cards come
 * off the cards that held them. R-146: which cards, and in which order, is cardCredits.ts cardTakes' (the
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
 */
export function runOutcome(state: GameState, server: string, options: RunOptions = {}, onto: GameState = state): { worth: number; after: GameState } | null {
  const a = runLine(state, server, options);
  if (a.refused || !a.end || !a.parts || a.startClicks === undefined || !Number.isFinite(a.worth)) return null;
  const e = a.end;
  const p = a.parts;
  // The money part is the pool's and the unknown ice's credits (walkWorth.ts endParts), the cards' credits are priced with
  // the counters, each at its card's counterWorth (R-146); the board carries the pool's and the cards' (F3), so the worth
  // gives both back, less the cards' part the board could not carry
  const fromCards = a.startCards
    ? { hosted: a.startCards.hosted - a.end.hosted, stealth: a.startCards.stealth - a.end.stealth, programs: a.startCards.programs - a.end.programs }
    : { hosted: 0, stealth: 0, programs: 0 };
  const r0 = onto.runner;
  const cards = spendFromCards([r0.rig.programs, r0.rig.hardware, r0.rig.resources], cardTakes(runPayers(state), fromCards.hosted, fromCards.stealth, fromCards.programs));
  const unwritten = cards.unwritten.reduce((n, t) => n + t.n * takeRate(state, t), 0);
  // The Corp's credits are on the board too (below), priced by the leaf's sideCreditValue.
  // The worth weights these spends by 1 - win (endWorth); the leaf prices the board's whole spend, so the
  // raw parts are given back, which leaves the win share of the spends free, as in the worth
  // The Corp's cards a stopper cost it are on the board (stopsOn, below), so their worth is given back
  // R-193: the card's success credits are on the after board (below), so the worth gives back what
  // W1 holds of them ((1 - win) x payoff; endWorth's weight), and the leaf prices the gain once, with every term that reads the pool
  const gain = cardGain(options, e);
  // R-281: less the run's start-of-run surcharge on its spend (walkWorth.ts runSpendSurcharge; 0 at runSpend 1)
  const worth = a.worth + p.money - unwritten + p.damage + p.tags + p.counters + p.lostCards + p.corpMoney - p.corpLoss - (1 - p.win) * p.payoff - runSpendSurcharge(p);
  const [programs, hardware, resources] = cards.rig;
  const r = { ...r0, rig: { ...r0.rig, programs, hardware, resources } };
  const was = state.runner;
  const gone = new Set(e.gone.filter(i => !e.bounced.includes(i)).map(i => a.rig[i]));
  const back = new Set(e.bounced.map(i => a.rig[i]));
  const keep = <T extends { instanceId: string }>(list: T[]) => list.filter(c => !gone.has(c.instanceId) && !back.has(c.instanceId));
  const rig = [...r.rig.programs, ...r.rig.hardware, ...r.rig.resources];
  const counted = (list: typeof r.rig.programs) =>
    keep(list).map(c0 => {
      // The card the success credits leave (Red Team's take) loses them on the after board
      const c = gain > 0 && c0.instanceId === options.successFrom ? { ...c0, tokens: { ...c0.tokens, credit: Math.max(0, (c0.tokens.credit ?? 0) - gain) } } : c0;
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
  // R-211: a redirected run's record names the server it changed to (the engine's approachServer does the same).
  // A line that ran the server again after a stopper's end (`reran`) made two runs, the first ended: on the server
  // of a destination's trigger that ended it (WalkStopper.at; only a redirected first run reaches one, the rerun is
  // never redirected), else the target
  const record = { server: e.dest ?? server, successful: e.kind === 'breach' };
  const endedAt = (e.stop ?? []).map(u => a.stoppers?.[Number(u.split('.')[0])]?.at).find(x => x !== undefined);
  const records = e.reran ? [{ server: endedAt ?? server, successful: false }, record] : [record];
  const runs = onto.activeRun ? [...onto.runsThisTurn.slice(0, -1), ...records] : [...onto.runsThisTurn, ...records];
  // The clicks: the run's own (taken on `onto` if begun there) and those the line spent after it (from the run's start clicks)
  const clicks = onto.runner.clicks - (onto.activeRun ? 0 : 1) - (a.startClicks - e.clicks);
  // The Corp's credits and the ice it rezzed on the line; then the run stoppers it used (stopsOn)
  const corp0 = { ...onto.corp, credits: onto.corp.credits + (e.corp - state.corp.credits), ...(e.up.length ? { servers: rezzedOn(onto, e.up) } : {}) };
  const stopped = e.stop?.length ? stopsOn(corp0, onto.turnFlags, a.stoppers!, e.stop) : null;
  const after: GameState = {
    ...onto,
    ...(stopped ? { turnFlags: stopped.turnFlags } : {}),
    // A line whose winning steal is certain once it gets in ends the game (10.3.1c): the board
    // is terminal, so the playout's leaf reads evaluate's win and the rest of the turn is not planned on it
    ...(p.sure ? { winner: 'runner' as const, winReason: `Runner scored ${WINNING_SCORE} agenda points!` } : {}),
    activeRun: null,
    pendingPrompts: [],
    runsThisTurn: runs,
    // The ice the Corp rezzed on the line stays rezzed for the rest of the turn (its cost is in the
    // Corp's credits): a second run meets it rezzed
    corp: stopped ? stopped.corp : corp0,
    runner: {
      ...r,
      credits: Math.max(0, r.credits - (was.credits - e.pool)) + gain,
      clicks: Math.max(0, clicks),
      tags: Math.max(0, r.tags + (e.tags - was.tags)),
      handSizeLimit: r.handSizeLimit - e.core,
      grip,
      rig: { ...r.rig, programs: counted(r.rig.programs), hardware: keep(r.rig.hardware), resources: counted(r.rig.resources) },
    },
  };
  return { worth, after: plan().runnerTwoRuns ? rdBreachSeen(state, server, options, e, after) : after };
}

/**
 * plan.runnerTwoRuns: what an R&D breach leaves for the rest of the line (a later run of R&D reads it). The breach's
 * accesses (the top 1, the run's added ones and the rig's, runs.ts breachAccesses, as the walk's breach counts them) are
 * seen: the Runner's R&D marks, set by the engine's owner of the marks (rdKnowledge.ts updateRdKnowledge, rules 7.4.7a,
 * 10.2.2b), so rdWorth prices a re-run off what this one saw. The agendas the breach steals (runs.ts stealSet, its
 * additional costs on the purse, 1.16.10a-b) leave R&D unscored: the worth holds the steal. A removal that would deck the
 * Corp (valueModel.ts corpDecksOut) is not made: that card stays, unmarked. Only on a breach end (an end out or jacked
 * out saw nothing), on a new corp of `after` (the board the walk built, read by nothing yet), never on the board asked.
 */
function rdBreachSeen(state: GameState, server: string, options: RunOptions, e: EndBoard, after: GameState): GameState {
  if (e.kind !== 'breach' || (e.dest ?? options.breachAs ?? server) !== 'rd') return after;
  const accesses = 1 + (options.extraAccesses ?? 0) + (e.noSteal ? 0 : breachAccesses(state, 'rd').accesses);
  const top = after.corp.rd.slice(0, accesses);
  const agendas = top.filter(c => cardDef(c).type_code === 'agenda');
  const stolen = e.noSteal || !agendas.length ? [] : stealSet(after, 'rd', agendas, undefined, after.runner.grip.length).steps.map(x => x.card.instanceId);
  const gone = new Set<string>();
  for (const id of stolen) if (!corpDecksOut(after, after.corp.rd.length - gone.size - 1)) gone.add(id);
  // A stolen card that stays (the floor) is not seen either: it stays as the walk left it
  const seen = top.filter(c => !stolen.includes(c.instanceId) || gone.has(c.instanceId));
  const corp = after.corp;
  const next: GameState = {
    ...after,
    corp: {
      ...corp,
      rd: corp.rd.filter(c => !gone.has(c.instanceId)),
      rdKnownToRunner: corp.rdKnownToRunner && structuredClone(corp.rdKnownToRunner),
      rdKnownToCorp: corp.rdKnownToCorp && structuredClone(corp.rdKnownToCorp),
      rdNotes: { seen: seen.map(c => c.instanceId) },
    },
  };
  updateRdKnowledge(after, next);
  return next;
}

/**
 * The Corp's run stoppers the line used (the end board's `stop`,
 * into the question's `stoppers`) put on the playout's after-board, as the engine leaves it: the once-per-turn flag set
 * (LEO Construction: a second run reads it spent), a hosted counter spent (The Red Room), the card each use trashes moved
 * to Archives faceup (LEO's bioroid, Event Horizon; rules 1.13.13 hosted cards aside: none of them hosts), and the HQ cards
 * trashed (Anoetic Void: the first ones; which ones is the Corp's, hidden: as the playout's grip damage takes the first)
 * facedown. The Corp's credits (Void) and the Runner's tags (B-1001) came through the walk state already (`corp`, `tags`).
 */
function stopsOn(corp: GameState['corp'], flags: GameState['turnFlags'], stoppers: WalkStopper[], stop: string[]): { corp: GameState['corp']; turnFlags: GameState['turnFlags'] } {
  let turnFlags = flags;
  let servers = corp.servers;
  let hq = corp.hq;
  const archives = { faceUp: [...corp.archives.faceUp], faceDown: [...corp.archives.faceDown] };
  let identity = corp.identity;
  const counted = (c: CardInstance, kind: string, n: number): CardInstance => ({ ...c, tokens: { ...c.tokens, [kind]: Math.max(0, (c.tokens?.[kind] ?? 0) - n) } });
  for (const u of stop) {
    const [si, ui] = u.split('.').map(Number);
    const s = stoppers[si];
    const card = s.uses[ui].card;
    if (s.flag) turnFlags = { ...turnFlags, [s.flag]: 1 };
    if (s.counter) {
      const { kind, n } = s.counter;
      if (identity.instanceId === s.id) identity = counted(identity, kind, n);
      else servers = Object.fromEntries(Object.entries(servers).map(([id, sv]) => [id, { ...sv, root: sv.root.map(c => (c.instanceId === s.id ? counted(c, kind, n) : c)) }]));
    }
    if (card) {
      for (const [id, sv] of Object.entries(servers)) {
        const gone = [...sv.ice, ...sv.root].find(c => c.instanceId === card);
        if (!gone) continue;
        servers = { ...servers, [id]: { ...sv, ice: sv.ice.filter(c => c !== gone), root: sv.root.filter(c => c !== gone) } };
        archives.faceUp.push({ ...gone, isRezzed: false });
      }
    }
    if (s.hq > 0) {
      archives.faceDown.push(...hq.slice(0, s.hq));
      hq = hq.slice(s.hq);
    }
  }
  return { corp: { ...corp, servers, hq, archives, identity }, turnFlags };
}
