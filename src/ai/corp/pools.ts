import { CardInstance, GameState, cardDef } from '../../core';
import { pointGain, stealWinWorth, stealWins, progress } from '../valueModel';
import { corpRd } from '../hiddenPool';
import { breachPool, fixedAgendas } from '../accessRisk';
import { evaluate } from '../evaluate';
import { breachAccessesTaken, breachedServer, canPaySteal, stealSet } from '../accessPrices';
import { CARDS, stolenPointsOf } from '../cards';
import { installedRunnerCards } from '../../core/engine/damage';
import { cardBreachAccesses } from '../../core/engine/actions/run';

/**
 * Owner: the Corp's view of the agenda pools, and what one access to a server stakes (registry row
 * "agenda odds", the Corp pool). The Runner's view of the Corp's cards
 * (effectValues agendaOdds and the others the registry lists) is the Runner audit's, not this file's.
 *
 * Viewpoint: the Corp knows its own HQ exactly; R&D is its deck list less every card it knows is elsewhere (HQ,
 * installed, either score area, Archives). Never R&D's order and never the Runner's grip (rule 10.2.2a).
 *
 * Three stake computations live here (runLoss, reachablePoints and the R&D pool, centralStake), with `corpPools` and
 * `stake` as the one reader of them. Where the three disagree (HQ: a share of the hand against the best agendas; Archives
 * agrees, both piles) `stake` returns each in its own field; the disagreement log is
 * scripts/stage-a/pools.ts.
 *
 * The game-ending steal (rules 1.7.2a, 10.3.1c): where some stolen set on an access reaches 7 (stealWins, valueModel.ts), the access is priced
 * by its sets (setLoss: each set of cards the accesses can take, priced once through stealPrice, the game where it wins);
 * elsewhere the per-access code below. The run under way (runLoss) reads a CERTAIN win (certainWin: every
 * access set wins and is stealable) as the lost game itself, on evaluate's sentinel scale; stake and centralStake (a
 * turn-ahead share) stay on the clock.
 */

const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const pts = (c: CardInstance) => cardDef(c).agenda_points ?? 0;

export interface CorpPools {
  /** Agendas in HQ, and their points (the Corp's own hand). */
  hq: number;
  hqPoints: number;
  /** The chance a card of R&D is an agenda by the Corp's list, and those agendas' mean points (rdAgendaOdds). */
  rdOdds: number;
  rdPoints: number;
  /** Agendas the list still has in R&D (agendasUnseen). */
  unseen: number;
}

/** The Corp's agenda pools (see the file comment). */
export function corpPools(state: GameState): CorpPools {
  const hand = state.corp.hq.filter(isAgenda);
  const rd = rdAgendaOdds(state);
  return { hq: hand.length, hqPoints: hand.reduce((n, c) => n + pts(c), 0), rdOdds: rd.odds, rdPoints: rd.points, unseen: agendasUnseen(state) };
}

export interface StakeOptions {
  /** Accesses the run gives (default the run under way's 1 + extraAccesses, else 1). */
  accesses?: number;
  /** A card leaving HQ before the access (centralStake's `leaving`: the ice being installed from HQ). */
  leaving?: string;
}

export interface Stake {
  /** The most agenda points one successful run can take (reachablePoints' count). */
  points: number;
  /** What it costs the Corp on the points clock (runLoss's count: pointGain, by the odds on HQ and R&D). */
  loss: number;
}

/**
 * The server the run under way stakes: the one its breach takes cards from. The Runner's
 * in-run owner `breachedServer` (accessPrices.ts: Eru's and Beatriz's breachInstead, else runDestination, Maintenance Access's HQ
 * once the attacked server changes, 6.9.4d-g); null for a run that breaches nothing (breachInstead 'none': Burner,
 * Privileged Access), which stakes nothing. Every Corp read of what a run takes reads it; the ice being approached is
 * still `run.server`'s.
 */
export const stakeServer = (run: NonNullable<GameState['activeRun']>): string | null => (run.breachInstead === 'none' ? null : breachedServer(run));

/** A run the Runner can make on `attacks` that breaches `breaches` instead, with `extraAccesses` there. */
export interface BreachRoute {
  attacks: string;
  breaches: string;
  extraAccesses: number;
}

/**
 * The breach redirects open to the Runner (rules 6.7.4b, 6.9.2-6.9.4): each installed Runner card whose entry names
 * the server its run ability attacks (runFacts.attacks) and whose `run` entry breaches another server instead
 * (`breachAs`, with its `extraAccesses`): Eru's Archives to R&D, Beatriz's HQ to R&D. The Runner's installed cards are
 * public (nothing hidden is read). Usable means installed: the click, tag and once-per-turn costs are the Runner's next
 * turn's, and every lost-abilities case ends before it (Klevetnik through the Corp's turn; the rest during a run only).
 */
export function breachRoutes(state: GameState): BreachRoute[] {
  const out: BreachRoute[] = [];
  for (const c of installedRunnerCards(state)) {
    const e = CARDS[c.cardCode];
    const attacks = e?.runFacts?.attacks;
    if (!attacks || !e.run) continue;
    const o = e.run(state, attacks);
    // The route's own extra accesses: its run's, and the cards' that a run on `attacks` gets and a run on the breached server does not (Eru's at threat 3)
    const route = o.breachAs && o.breachAs !== attacks ? cardBreachAccesses(state, o.breachAs, attacks).forced - cardBreachAccesses(state, o.breachAs, o.breachAs).forced : 0;
    if (o.breachAs && o.breachAs !== attacks) out.push({ attacks, breaches: o.breachAs, extraAccesses: (o.extraAccesses ?? 0) + route });
  }
  return out;
}

/**
 * The accesses a breach of `server` makes by the Corp's knowledge: 1, the run's own (the run under way's, or a breach
 * route's `own`), and the Runner's cards' (breachAccessesTaken, offers taken: the Corp fears the access the Runner may
 * take; Eru's on the server the run attacks). A run it expects on its own turn reads the Runner's next turn (Docklands
 * Pass back). A breach under way reads the run's own only: the engine has counted the cards into it.
 */
function breachCount(state: GameState, server: string, own: number, runServer = server): number {
  const run = state.activeRun;
  if (run?.breached) return 1 + own;
  const frame = run ? { runServer, before: own } : { runServer, before: own, nextTurn: state.activePlayer === 'corp' };
  return 1 + own + breachAccessesTaken(state, server, frame);
}

/**
 * What one successful run on `server` stakes, by the Corp's own knowledge (see the file comment). Off a run, with no
 * access count given, a server some breach route attacks (breachRoutes) stakes the larger of its own breach and
 * the route's (the route's server at 1 + its extraAccesses), by loss then points, both fields from the same choice: the
 * Runner picks the run. During a run the run's own breach server reads it (stakeServer).
 */
export function stake(state: GameState, server: string, opts: StakeOptions = {}): Stake {
  const run = state.activeRun;
  const accesses = opts.accesses ?? (run && stakeServer(run) === server ? breachCount(state, server, run.extraAccesses, run.server) : breachCount(state, server, 0));
  const view = opts.leaving ? { ...state, corp: { ...state.corp, hq: state.corp.hq.filter(c => c.instanceId !== opts.leaving) } } : state;
  let best: Stake = { points: points(view, server, accesses), loss: loss(view, server, accesses) };
  if (run || opts.accesses !== undefined) return best;
  for (const r of breachRoutes(state)) {
    if (r.attacks !== server) continue;
    // The route's extraAccesses hold what its run on `attacks` adds over a direct breach (breachRoutes); the cards' direct count adds the rest
    const n = breachCount(state, r.breaches, r.extraAccesses);
    const via: Stake = { points: points(view, r.breaches, n), loss: loss(view, r.breaches, n) };
    if (via.loss > best.loss || (via.loss === best.loss && via.points > best.points)) best = via;
  }
  return best;
}

/**
 * The most agenda points the Runner can take on this run by what the Corp knows: the root's agendas; on HQ the best
 * agendas in it, one an access; on R&D the best agendas its deck list still has there (agendasUnseen's pool, never the
 * order: 10.2.2a), one an access; on Archives every agenda in it (every card there is a candidate, facedown ones turned faceup: 7.3.2, 7.3.3).
 */
export function reachablePoints(state: GameState): number {
  const run = state.activeRun;
  const at = run && stakeServer(run);
  if (!run || !at || !state.corp.servers[at]) return 0;
  return points(state, at, breachCount(state, at, run.extraAccesses, run.server));
}

function points(state: GameState, id: string, accesses: number): number {
  const server = state.corp.servers[id];
  if (!server) return 0;
  const best = (each: number[], n: number) => each.sort((a, b) => b - a).slice(0, n).reduce((a, b) => a + b, 0);
  // The points a steal adds to the Runner's score now (stolenPointsOf: Project Vacheron's 0 outside Archives)
  const taken = (code: string) => stolenPointsOf(code, id);
  let points = server.root.filter(isAgenda).reduce((n, c) => n + taken(c.cardCode), 0);
  if (server.id === 'hq') points += best(state.corp.hq.filter(isAgenda).map(c => taken(c.cardCode)), accesses);
  else if (server.id === 'rd') points += best(rdAgendas(state).map(taken), Math.min(accesses, state.corp.rd.length));
  else if (server.id === 'archives') points += [...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(isAgenda).reduce((n, c) => n + pts(c), 0);
  return points;
}

/**
 * What the Runner's run takes if it gets in, on the value model's scale: the agendas it would
 * steal (the Corp knows its own cards), each worth the points it brings the Runner closer to 7.
 */
export function runLoss(state: GameState): number {
  const run = state.activeRun;
  // At the server the run breaches (stakeServer): Maintenance Access's HQ, Eru's and Beatriz's R&D; none for no breach
  const at = run && stakeServer(run);
  if (!run || !at || !state.corp.servers[at]) return 0;
  // A certain win once the Runner gets in is the lost game (evaluate's sentinel), not a price on the clock
  const accesses = breachCount(state, at, run.extraAccesses, run.server);
  if (certainWin(state, at, accesses)) return evaluate(state, 'corp') - evaluate({ ...state, winner: 'runner' }, 'corp');
  return loss(state, at, accesses);
}

/** A stolen set of `points`: the game where it wins (stealWinWorth, the Corp's view), else the points' gain on the clock. */
export const stealPrice = (state: GameState, points: number): number => (points <= 0 ? 0 : stealWins(state, points) ? stealWinWorth(state, 'corp') : pointGain(progress(state, 'runner'), points));

/** The cards an access to HQ or R&D draws from, as agenda points (0 a non-agenda), and the agendas among them, by the Corp's own knowledge (breachPool's 'real' view). */
function accessPool(state: GameState, id: string): { each: number[]; size: number; agendas: CardInstance[] } | undefined {
  const drawn = breachPool(state, id, 'real').drawn;
  return drawn && { each: drawn.agendas.map(pts), size: drawn.size, agendas: drawn.agendas };
}

/**
 * The mean of `f` over every set of k cards drawn from `size` cards of which `each` are the agendas' points (the rest
 * score 0), every set alike (M1: exact over the access sets; equal to the per-card share at k = 1).
 */
function setMean(each: number[], size: number, k: number, f: (points: number) => number): number {
  k = Math.min(k, size);
  if (k <= 0) return f(0);
  const choose = (n: number, r: number) => {
    if (r < 0 || r > n) return 0;
    let c = 1;
    for (let i = 0; i < r; i++) c = (c * (n - i)) / (i + 1);
    return c;
  };
  const blanks = size - each.length;
  let sum = 0;
  const walk = (from: number, taken: number, points: number) => {
    const sets = choose(blanks, k - taken);
    if (sets > 0) sum += sets * f(points);
    for (let i = from; i < each.length && taken < k; i++) walk(i + 1, taken + 1, points + each[i]);
  };
  walk(0, 0, 0);
  return sum / choose(size, k);
}

/** What a breach of `id` with `accesses` takes where some stolen set can win: every access set priced once, as one set. */
function setLoss(state: GameState, id: string, accesses: number): number {
  const fixed = fixedAgendas(state, id).reduce((n, c) => n + pts(c), 0);
  const pool = accessPool(state, id);
  if (!pool) return stealPrice(state, fixed);
  const k = id === 'rd' ? Math.min(accesses, state.corp.rd.length) : accesses;
  return setMean(pool.each, pool.size, k, p => stealPrice(state, fixed + p));
}

/**
 * The Runner wins for certain once it gets in: the steals of the
 * breach as one set, through the Runner's owner `stealSet` (accessPrices.ts): the fixed set (the root's agendas, or Archives' whole set
 * from the Corp's view, 7.3.2), then with a pool (HQ, R&D) its k lowest-point cards on the purse and grip the fixed set
 * left (a non-agenda adds nothing, so only the agendas among them are passed). Certain only when that set is won (some
 * order reaches 7: 10.3.1c; each step's additional cost paid on what the steps before it left, 1.16.10; damage past the
 * grip flatlines first, 10.4.4) and every pool agenda's cost is payable on the fixed set's purse (another k-set can hold
 * one the lowest does not; joint costs across different pool sets are the named approximation).
 */
export function certainWin(state: GameState, id: string, accesses: number): boolean {
  if (!state.corp.servers[id]) return false;
  const fixed = stealSet(state, id, fixedAgendas(state, id), undefined, state.runner.grip.length);
  const pool = accessPool(state, id);
  if (!pool || fixed.won) return fixed.won;
  const k = Math.min(id === 'rd' ? Math.min(accesses, state.corp.rd.length) : accesses, pool.size);
  if (k <= 0) return false;
  // The k lowest: the pool's blanks first, then its agendas by points
  const lowest = [...pool.agendas].sort((a, b) => pts(a) - pts(b)).slice(0, Math.max(0, k - (pool.size - pool.agendas.length)));
  return stealSet(state, id, lowest, fixed.purse, fixed.grip, fixed.taken).won && pool.agendas.every(a => canPaySteal(state, id, a, fixed.purse));
}

function loss(state: GameState, id: string, accesses: number): number {
  const server = state.corp.servers[id];
  if (!server) return 0;
  // Where some set on this access wins, every access set priced as a set (setLoss); elsewhere today's code (Q-A)
  if (stealWins(state, points(state, id, accesses))) return setLoss(state, id, accesses);
  const steal = (c: CardInstance) => pointGain(progress(state, 'runner'), cardDef(c).agenda_points ?? 0);
  let loss = server.root.filter(isAgenda).reduce((n, c) => n + steal(c), 0);
  if (server.id === 'hq' && state.corp.hq.length > 0) {
    const agendas = state.corp.hq.filter(isAgenda);
    loss += (Math.min(accesses, state.corp.hq.length) / state.corp.hq.length) * agendas.reduce((n, c) => n + steal(c), 0);
  } else if (server.id === 'rd') {
    // R&D's odds by the Corp's own list (rdAgendaOdds, R4's pool; spec-match-point-rez.md E2), not the deck-wide
    // pool the Runner prices from (agendaOdds: it can't see HQ)
    const { odds, points } = rdAgendaOdds(state);
    loss += Math.min(accesses, state.corp.rd.length) * odds * pointGain(progress(state, 'runner'), points);
  } else if (server.id === 'archives') {
    // Every agenda in Archives, faceup or facedown (F185's pools half; rules 7.4.1d, 7.3.2,
    // 7.2.3), as points and fixedAgendas read it
    loss += [...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(isAgenda).reduce((n, c) => n + steal(c), 0);
  }
  return loss;
}

/**
 * The points at stake for one access to each central (centralIce's order): HQ, its agendas' pointGain over the cards left
 * in HQ once `leaving` goes (the Corp's own hand, 10.2.2a); R&D, the deck list's agendas not yet seen over R&D's cards,
 * times their average pointGain (rdAgendaOdds: the Corp's one R&D pool), never R&D's order.
 */
export function centralStake(state: GameState, leaving: string): { hq: number; rd: number } {
  const score = progress(state, 'runner');
  const hand = state.corp.hq.filter(c => c.instanceId !== leaving);
  const rd = rdAgendaOdds(state);
  // A central where one card's steal wins is priced card by card through stealPrice (the game where it wins; M2: R&D
  // per code only there); elsewhere today's
  const view: GameState = { ...state, corp: { ...state.corp, hq: hand } };
  return {
    hq: stealWins(state, points(view, 'hq', 1))
      ? setLoss(view, 'hq', 1)
      : hand.length
        ? hand.filter(isAgenda).reduce((n, c) => n + pointGain(score, cardDef(c).agenda_points ?? 0), 0) / hand.length
        : 0,
    rd: stealWins(state, points(state, 'rd', 1)) ? setLoss(state, 'rd', 1) : rd.odds * pointGain(score, rd.points),
  };
}

/**
 * The agendas the Corp's deck list still has in R&D, by code: the Corp's hidden-card pool (hiddenPool.ts corpRd: R&D as a
 * multiset, the decklist less every card the Corp knows is elsewhere; never R&D's order, 10.2.2a).
 */
const rdAgendas = (state: GameState): string[] => corpRd(state).agendas;

/**
 * The chance a card of R&D is an agenda, and those agendas' mean points, by the Corp's own list (spec E2): the agendas
 * it still has in R&D (rdAgendas, R4's pool) over R&D's size. Never R&D's order (10.2.2a). The Runner can't see HQ, so its
 * view stays the deck-wide pool (effectValues.ts agendaOdds).
 */
export function rdAgendaOdds(state: GameState): { odds: number; points: number } {
  const { odds, points } = corpRd(state);
  return { odds, points };
}

/** Agendas the Corp's deck list still has in R&D: the list's agendas less the ones it knows are elsewhere (HQ, installed, either score area, Archives). */
export function agendasUnseen(state: GameState): number {
  return rdAgendas(state).length;
}
