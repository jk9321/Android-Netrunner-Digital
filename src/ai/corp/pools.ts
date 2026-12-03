import { CardInstance, GameState, cardDef, getCardDefinition } from '../../core';
import { pointGain, stealWinWorth, stealWins } from '../valueModel';
import { corpRd } from '../hiddenPool';
import { evaluate } from '../evaluate';
import { breachedServer, canPaySteal, stealSet } from '../runs';

/**
 * Owner: the Corp's view of the agenda pools, and what one access to a server stakes (Step 4 Stage A,
 * spec-step4-corp-core.md 1.6; registry row "agenda odds", the Corp pool). The Runner's view of the Corp's cards
 * (effectValues agendaOdds and the others the registry lists) is the Runner audit's, not this file's.
 *
 * Viewpoint: the Corp knows its own HQ exactly; R&D is its deck list less every card it knows is elsewhere (HQ,
 * installed, either score area, Archives). Never R&D's order and never the Runner's grip (rule 10.2.2a).
 *
 * Stage A moves today's three stake computations here unchanged (runLoss from corpAI.ts, reachablePoints and the R&D
 * pool from rezModel.ts, centralStake from countedScore.ts) and adds `corpPools` and `stake` as the one reader of them.
 * Where the three disagree (HQ: a share of the hand against the best agendas; Archives agreed since lane 6 brief B, both
 * piles) `stake` returns each as today, in its own field; the disagreement log is
 * scripts/stage-a/pools.ts.
 *
 * The game-ending steal (F173, brief untangle/briefs/f173-f171b-winning-steal.md rev 1, rev 2 and the step-0 rulings;
 * rules 1.7.2a, 10.3.1c): where some stolen set on an access reaches 7 (stealWins, valueModel.ts), the access is priced
 * by its sets (setLoss: each set of cards the accesses can take, priced once through stealPrice, the game where it wins);
 * elsewhere the code below is today's, verbatim. The run under way (runLoss) reads a CERTAIN win (certainWin: every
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
 * The server the run under way stakes: the one its breach takes cards from (F169, cleanup lane 6 brief B rev 1). R-D's
 * in-run owner `breachedServer` (runs.ts: Eru's and Beatriz's breachInstead, else runDestination, Maintenance Access's HQ
 * once the attacked server changes, 6.9.4d-g); null for a run that breaches nothing (breachInstead 'none': Burner,
 * Privileged Access), which stakes nothing. Every Corp read of what a run takes reads it; the ice being approached is
 * still `run.server`'s.
 */
export const stakeServer = (run: NonNullable<GameState['activeRun']>): string | null => (run.breachInstead === 'none' ? null : breachedServer(run));

/** What one successful run on `server` stakes, by the Corp's own knowledge (see the file comment). */
export function stake(state: GameState, server: string, opts: StakeOptions = {}): Stake {
  const run = state.activeRun;
  const accesses = opts.accesses ?? (run && stakeServer(run) === server ? 1 + run.extraAccesses : 1);
  const view = opts.leaving ? { ...state, corp: { ...state.corp, hq: state.corp.hq.filter(c => c.instanceId !== opts.leaving) } } : state;
  return { points: points(view, server, accesses), loss: loss(view, server, accesses) };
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
  return points(state, at, 1 + run.extraAccesses);
}

function points(state: GameState, id: string, accesses: number): number {
  const server = state.corp.servers[id];
  if (!server) return 0;
  const best = (each: number[], n: number) => each.sort((a, b) => b - a).slice(0, n).reduce((a, b) => a + b, 0);
  let points = server.root.filter(isAgenda).reduce((n, c) => n + pts(c), 0);
  if (server.id === 'hq') points += best(state.corp.hq.filter(isAgenda).map(pts), accesses);
  else if (server.id === 'rd') points += best(rdAgendas(state).map(c => getCardDefinition(c).agenda_points ?? 0), Math.min(accesses, state.corp.rd.length));
  else if (server.id === 'archives') points += [...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(isAgenda).reduce((n, c) => n + pts(c), 0);
  return points;
}

/**
 * What the Runner's run takes if it gets in, on the value model's scale: the agendas it would
 * steal (the Corp knows its own cards), each worth the points it brings the Runner closer to 7.
 */
export function runLoss(state: GameState): number {
  const run = state.activeRun;
  // At the server the run breaches (stakeServer, F169): Maintenance Access's HQ, Eru's and Beatriz's R&D; none for no breach
  const at = run && stakeServer(run);
  if (!run || !at || !state.corp.servers[at]) return 0;
  // F173 rev 2: a certain win once the Runner gets in is the lost game (evaluate's sentinel), not a price on the clock
  if (certainWin(state, at, 1 + run.extraAccesses)) return evaluate(state, 'corp') - evaluate({ ...state, winner: 'runner' }, 'corp');
  return loss(state, at, 1 + run.extraAccesses);
}

/** A stolen set of `points` (F173): the game where it wins (stealWinWorth, the Corp's view), else the points' gain on the clock. */
export const stealPrice = (state: GameState, points: number): number => (points <= 0 ? 0 : stealWins(state, points) ? stealWinWorth(state, 'corp') : pointGain(state.runner.score, points));

/** The agendas every breach of `id` takes whatever is accessed: the root's, and on Archives every agenda there (7.3.2, 7.3.3). */
function fixedAgendas(state: GameState, id: string): CardInstance[] {
  const server = state.corp.servers[id];
  const root = server ? server.root.filter(isAgenda) : [];
  return id === 'archives' ? [...root, ...[...state.corp.archives.faceUp, ...state.corp.archives.faceDown].filter(isAgenda)] : root;
}

/** The cards an access to HQ or R&D draws from, as agenda points (0 a non-agenda), and the agendas among them, by the Corp's own knowledge. */
function accessPool(state: GameState, id: string): { each: number[]; size: number; agendas: CardInstance[] } | undefined {
  if (id === 'hq') {
    const agendas = state.corp.hq.filter(isAgenda);
    return { each: agendas.map(pts), size: state.corp.hq.length, agendas };
  }
  if (id === 'rd') {
    // R&D by the Corp's deck list less what it knows is elsewhere (corpRd), never the order (10.2.2a); the pool's size
    // is its agendas over their share
    const { odds, agendas: codes } = corpRd(state);
    const agendas = codes.map(cardCode => ({ instanceId: '', cardCode }) as CardInstance);
    const size = odds > 0 ? Math.max(codes.length, Math.round(codes.length / odds)) : codes.length;
    return { each: codes.map(c => getCardDefinition(c).agenda_points ?? 0), size, agendas };
  }
  return undefined;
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
 * The Runner wins for certain once it gets in (F173 rev 2; corp-cp-fix item 3, R-D cp fix red team R6): the steals of the
 * breach as one set, through R-D's owner `stealSet` (runs.ts): the fixed set (the root's agendas, or Archives' whole set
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
  // F173: where some set on this access wins, every access set priced as a set (setLoss); elsewhere today's code (Q-A)
  if (stealWins(state, points(state, id, accesses))) return setLoss(state, id, accesses);
  const steal = (c: CardInstance) => pointGain(state.runner.score, cardDef(c).agenda_points ?? 0);
  let loss = server.root.filter(isAgenda).reduce((n, c) => n + steal(c), 0);
  if (server.id === 'hq' && state.corp.hq.length > 0) {
    const agendas = state.corp.hq.filter(isAgenda);
    loss += (Math.min(accesses, state.corp.hq.length) / state.corp.hq.length) * agendas.reduce((n, c) => n + steal(c), 0);
  } else if (server.id === 'rd') {
    // R&D's odds by the Corp's own list (rdAgendaOdds, R4's pool; spec-match-point-rez.md E2), not the deck-wide
    // pool the Runner prices from (agendaOdds: it can't see HQ)
    const { odds, points } = rdAgendaOdds(state);
    loss += Math.min(accesses, state.corp.rd.length) * odds * pointGain(state.runner.score, points);
  } else if (server.id === 'archives') {
    // Every agenda in Archives, faceup or facedown (F185's pools half, carried in lane 6 brief B rev 1; rules 7.4.1d, 7.3.2,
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
  const score = state.runner.score;
  const hand = state.corp.hq.filter(c => c.instanceId !== leaving);
  const rd = rdAgendaOdds(state);
  // F173: a central where one card's steal wins is priced card by card through stealPrice (the game where it wins; M2: R&D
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
 * The agendas the Corp's deck list still has in R&D, by code: the Corp's hidden-card pool (hiddenPool.ts corpRd, untangle
 * U5 V1: R&D as a multiset, the decklist less every card the Corp knows is elsewhere; never R&D's order, 10.2.2a).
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
