import type { CardInstance, GameState } from '../../core';
import type { CounterType } from '../cards';
import { counters } from '../../core/engine/cardEffects';
import { installedRunnerCards } from '../../core/engine/damage';
import { WINNING_SCORE } from '../../core/engine/helpers';
import { NOTHING, type RunOptions } from '../runs';
import { counterSteps, firstCounterPriced } from '../counterValues';
import type { BreachPurse } from '../accessPrices';
import { runClick, runFactsOf } from '../subroutineCosts';
import { type CardTake, cardTakes, runPayers, takeRate } from './cardCredits';
import { runLine } from './runLine';
import { loweringFlag } from '../iceTrash';
import { gripCard, gripLeft, handSearched, installDraws, memorySum, searchedLeft } from '../keptInstall';
import { withHostedInstalled } from '../../core/engine/actions/install';
import { type EndBoard, cardGain, endPurse, lineHarm, rezzedOn, runSpendSurcharge } from './walkWorth';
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
 *   stealEnd     whether a run can reach the server's cards able to steal, the board that line ends on, its purse and its harm (stealLine.ts)
 *   runOutcome   the planner's playout (reader 4): the run's worth with what the board carries taken off it
 */

/** Reader 1: the worth of a run on `server` for the Runner deciding now. */
export function runWorth(state: GameState, server: string, options: RunOptions = {}): number {
  const a = runLine(state, server, options, { line: false });
  return a.refused ? -Infinity : a.worth;
}

/** runWorth where the walk kept to its budget (WALK_BUDGET), else null: a board too long to think through. */
export function runWorthInBudget(state: GameState, server: string, options: RunOptions = {}): number | null {
  const a = runLine(state, server, options, { line: false });
  return a.coarse ? null : a.refused ? -Infinity : a.worth;
}

/**
 * What stealEnd's line is chosen by, in place of the owners' worth: a breach that may steal first, then the most left to
 * play on with. Not a price: it only orders the lines of one run, and nothing outside it reads the number.
 */
const stealFirst = (e: EndBoard): number => (e.kind === 'breach' && !e.noSteal ? 1000 : 0) + e.pool + e.clicks + e.grip - e.tags;

/** A run's way to a steal: whether the line reaches the server's cards, the board it ends on, and, where it reaches them, the purse it leaves for the access and what the way in cost in cards and tags (lineHarm). */
export interface StealEnd {
  reaches: boolean;
  end: EndBoard | null;
  purse(): BreachPurse;
  harm(): number;
}
/**
 * Whether a run on `server` can reach its cards able to steal, and the board that line ends on. The accessed cards are not
 * priced, which is most of a run's cost to ask, and a run with very many ways is asked at a coarser grain early (budget;
 * a lower bound, so it can miss a steal and never invents one). Null `end`: refused.
 */
export function stealEnd(state: GameState, server: string): StealEnd {
  const { reaches, end, rig, startCards } = runLine(state, server, {}, { worth: stealFirst, budget: 3000 });
  return {
    reaches,
    end,
    purse: () => endPurse(state, startCards!, end!, new Set(end!.gone.map(i => rig[i]))),
    harm: () => {
      const { damage, tags } = lineHarm(state, state.runner.tags, end!, end!.dest ?? server);
      return damage + tags;
    },
  };
}

/** The best server of `servers` for a caller that reads the best alone, and its worth; null with none. */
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
   * The start-of-run surcharge on the line's spend (walkWorth.ts runSpendSurcharge), already taken off `worth`;
   * 0 at runSpend 1. The null-run cuts read the worth without it (rankRunRows, runnerAI.ts freeRunCut): a run that buys
   * nothing is cut at its click, whatever the weight.
   */
  surcharge?: number;
  /**
   * The line's success credits (successGain: 0 unless the card's run succeeded on its end; cardGain adds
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
 * not offered: minus infinity. The other actions' scores and the run's worth are two prices of a click,
 * so such a run would outrank a credit at 0 credits. (rankRuns, the worths alone, is tests/helpers/pricing.ts runRank's.)
 */
export function rankRunRows(state: GameState, asks: RunAsk[]): RunRow[] {
  const click = runClick(state);
  return asks.map(a => {
    const r = runRow(state, a.server, a.options);
    // The cut reads the walk's worth before the run's surcharge (RunRow.surcharge)
    return !Number.isFinite(r.worth) || r.worth + (r.surcharge ?? 0) + click <= NOTHING ? { worth: -Infinity, clicks: 0, n: 0 } : r;
  });
}

/**
 * Audit AI-W2-OUTCOME-HOSTED-FREE: the credits the line spent from cards come
 * off the cards that held them. Which cards, and in which order, is cardCredits.ts cardTakes' (the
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
 * Reader 4 (the planner's playout): a run on `server` asked from `state` (the board before its click), its end put on
 * `onto` (`state` for a plain run; for a run event, the board after the card is played and its run begun). Each quantity
 * is priced once: the board carries what the line left (the pool, the clicks, the grip and the hand size after core
 * damage, the tags, the counters, the rig cards gone or bounced, the Corp's credits, the run's record), so the worth
 * keeps only what the board does not (the breach, the clicks, the labels, the outside price); the clicks are also taken
 * off the board (the leaf gives a click left no worth, so the rest of the turn must not spend it again). Under
 * Diviner's chance the board is the run going on (the line pass's end board). Each change is the line's, from `state`,
 * applied to `onto`.
 */
export function runOutcome(state: GameState, server: string, options: RunOptions = {}, onto: GameState = state): { worth: number; after: GameState } | null {
  const a = runLine(state, server, options);
  if (a.refused || !a.end || !a.parts || a.startClicks === undefined || !Number.isFinite(a.worth)) return null;
  const e = a.end;
  const p = a.parts;
  // The money part is the pool's and the unknown ice's credits (walkWorth.ts endParts), the cards' credits are priced with
  // the counters, each at its card's counterWorth; the board carries the pool's and the cards' (F3), so the worth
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
  // The Corp's cards a stopper or an encounter choice cost it are off the after board (stopsOn, trashedOn, below), so
  // their worth is given back
  // The card's success credits are on the after board (below), so the worth gives back what
  // W1 holds of them ((1 - win) x payoff; endWorth's weight), and the leaf prices the gain once, with every term that reads the pool
  const gain = cardGain(options, e);
  // Less the run's start-of-run surcharge on its spend (walkWorth.ts runSpendSurcharge; 0 at runSpend 1)
  // The counters the breach's sure trashes place on a card whose first counter has its own price are on the board (below), so
  // the next run of the turn has them and a second refill is not paid as a first; the breach's price of them is given back
  const earned = new Map<string, CounterType>();
  let earnedWorth = 0;
  if (p.trashes > 0) {
    for (const card of [...state.runner.rig.programs, ...state.runner.rig.hardware, ...state.runner.rig.resources]) {
      const reward = firstCounterPriced(card.cardCode) ? runFactsOf(card.cardCode)?.trashReward : undefined;
      const i = a.rig.indexOf(card.instanceId);
      if (i < 0 || e.gone.includes(i) || reward?.on !== 'access' || !(reward.counter === 'virus' || reward.counter === 'power') || !firstCounterPriced(card.cardCode, reward.counter)) continue;
      earned.set(card.instanceId, reward.counter);
      earnedWorth += counterSteps(state, card, reward.counter, e[reward.counter][i], p.trashes);
    }
  }
  const offClock = p.offClock ?? [];
  const worth = a.worth - offClock.reduce((n, c) => n + c.worth, 0) - earnedWorth + p.money - unwritten + p.damage + p.tags + p.counters + p.lostCards + (e.gripAt === undefined ? 0 : installDraws(state)) - (p.ifIn ?? 0) + p.corpMoney - p.corpLoss - (1 - p.win) * p.payoff - runSpendSurcharge(p);
  const [programs, hardware, resources] = cards.rig;
  const r = { ...r0, rig: { ...r0.rig, programs, hardware, resources } };
  const was = state.runner;
  // The program of the grip the line installed is on the board as the run leaves it (its card drawn is not: the worth keeps that)
  const placed = a.line.find(x => x.kind === 'fetch' && x.card === null);
  const program = placed?.kind === 'fetch' ? gripCard(onto, placed.program) : undefined;
  const searched = placed?.kind === 'fetch' && !program ? handSearched(onto, placed.program) : undefined;
  // The program trashed to make room for it, with what it hosted, is in the heap and its memory free
  const roomId = placed?.kind === 'fetch' && placed.trash !== undefined ? a.rig[placed.trash] : undefined;
  const room = roomId === undefined ? [] : withHostedInstalled(onto, r.rig.programs.filter(c => c.instanceId === roomId));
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
      const placed = earned.get(c.instanceId);
      if (placed) tokens[placed] = (tokens[placed] ?? 0) + p.trashes;
      return { ...c, tokens };
    });
  // The grip: damage takes cards (which ones is chance; the playout keeps the first ones), a bounce adds the card back
  const hand = r.grip.filter(c => c !== program && c !== searched?.by);
  const grip = [...hand.slice(0, Math.max(0, hand.length - e.damage - e.discard)), ...rig.filter(c => back.has(c.instanceId))];
  // The run's record: a run begun on `onto` has its entry (the engine's, at initiation); a plain run's is added
  // A redirected run's record names the server it changed to (the engine's approachServer does the same).
  // A line that ran the server again after a stopper's end (`reran`) made that many runs more, all but the last ended: the first on the server
  // of a destination's trigger that ended it (WalkStopper.at; only a redirected first run reaches one, the rerun is
  // never redirected), else the target, as the others
  const record = { server: e.dest ?? server, successful: e.kind === 'breach' };
  const endedAt = (e.stop ?? []).map(u => a.stoppers?.[Number(u.split('.')[0])]?.at).find(x => x !== undefined);
  const records = [...Array.from({ length: e.reran ?? 0 }, (_, i) => ({ server: (i === 0 ? endedAt : undefined) ?? server, successful: false })), record];
  const runs = onto.activeRun ? [...onto.runsThisTurn.slice(0, -1), ...records] : [...onto.runsThisTurn, ...records];
  // The clicks: the run's own (taken on `onto` if begun there) and those the line spent after it (from the run's start clicks)
  const clicks = onto.runner.clicks - (onto.activeRun ? 0 : 1) - (a.startClicks - e.clicks);
  // The Corp's credits and the ice it rezzed on the line, less its encounter choices' cards; then the run stoppers it
  // used (stopsOn)
  const corp0 = trashedOn({ ...onto.corp, credits: onto.corp.credits + (e.corp - state.corp.credits), ...(e.up.length ? { servers: rezzedOn(onto, e.up) } : {}) }, [...(a.lostCards ?? []), ...offClock.map(c => c.id)]);
  const stopped = e.stop?.length ? stopsOn(corp0, onto.turnFlags, a.stoppers!, e.stop) : null;
  // The once-a-turn lowerings the line's ice trashes used, spent for a later run this turn
  const lowered = a.line.flatMap(x => (x.kind === 'trashIce' ? x.lowers : [])).map(i => loweringFlag(installedRunnerCards(onto).find(c => c.instanceId === a.rig[i])!));
  const flags = stopped ? stopped.turnFlags : onto.turnFlags;
  const after: GameState = {
    ...onto,
    turnFlags: lowered.length ? { ...flags, ...Object.fromEntries(lowered.map(k => [k, 1])) } : flags,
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
      heap: room.length ? [...r.heap, ...room] : r.heap,
      memoryUnitsUsed: r.memoryUnitsUsed - memorySum(room),
      credits: Math.max(0, r.credits - (was.credits - e.pool)) + gain,
      clicks: Math.max(0, clicks),
      tags: Math.max(0, r.tags + (e.tags - was.tags)),
      // Core damage is the board's fact (rule 5.5.3b; the engine's maxHandSize reads it) and the hand size follows from it
      coreDamage: r.coreDamage + e.core,
      handSizeLimit: r.handSizeLimit - e.core,
      grip,
      rig: { ...r.rig, programs: counted(r.rig.programs), hardware: keep(r.rig.hardware), resources: counted(r.rig.resources) },
    },
  };
  return { worth, after: program && e.gripAt !== undefined ? gripLeft(after, e.gripAt, program) : searched && e.gripAt !== undefined ? searchedLeft(after, e.gripAt, searched.by, searched.found) : after };
}

/** The Corp's installed cards `ids` off its board and into Archives, faceup if the Runner could see them (rules 4.4.6b) or `rezzed` first (a stopper's use). */
function trashedOn(corp: GameState['corp'], ids: string[], rezzed = false): GameState['corp'] {
  let { servers, archives } = corp;
  for (const id of ids) {
    for (const [at, sv] of Object.entries(servers)) {
      const card = [...sv.ice, ...sv.root].find(c => c.instanceId === id);
      if (!card) continue;
      servers = { ...servers, [at]: { ...sv, ice: sv.ice.filter(c => c !== card), root: sv.root.filter(c => c !== card) } };
      const pile = rezzed || card.isRezzed || card.faceUp ? 'faceUp' : 'faceDown';
      archives = { ...archives, [pile]: [...archives[pile], { ...card, isRezzed: false }] };
    }
  }
  return ids.length ? { ...corp, servers, archives } : corp;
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
  let archives = corp.archives;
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
    if (card) ({ servers, archives } = trashedOn({ ...corp, servers, archives }, [card], true));
    if (s.hq > 0) {
      archives = { ...archives, faceDown: [...archives.faceDown, ...hq.slice(0, s.hq)] };
      hq = hq.slice(s.hq);
    }
  }
  return { corp: { ...corp, servers, hq, archives, identity }, turnFlags };
}
