/**
 * Remote ice against the Runner's installed rig: the one owner of "does this server lock" and "does this ice fit the
 * rig", shared by the Corp planners (SimpleCorpAI, the step plan). Both read beta's hold walk (corp/hold.ts
 * through runnerTurnHold below): the Runner's next turn with its clicks split between earning and the run,
 * real click breaks, bypass, tanks, its installed income (runnerBudget) and the Corp's money that turn. Public
 * information only: the installed rig, never the grip (rules 1.13).
 *
 * serverBreakIn / iceNeedNow are the window-count bar metric (iceCreditNeed summed, 4 clicks per ice, credits + 3), kept
 * so bar numbers compare with the window count; iceNeedNow also ranks ice for the Simple Corp's install pick (the dearest
 * tax). Plans decide lock and fit with remoteLocked / iceFitsRig, and the lock's money with lockRezCost.
 */
import { CardInstance, GameState, iceSubtypes, installedIcebreakers } from '../core';
import { breakerTypesNow, oneIceBreaker } from './evaluate';
import { iceCreditNeed, rezzableAside } from './iceCosts';
import { BLOCK, asRezzed } from './subroutineCosts';
import { withIceInstalled } from './board';
import { noteSwallowed } from './stepCounts';
import { serverHold } from './corp/hold';
import { corpCreditsOnRunnerTurn } from './corp/rezMoney';
import { centralStake } from './corp/pools';

/**
 * The hold count of `server` on the Runner's next turn with the Corp's money then (corpCreditsOnRunnerTurn: credits and
 * the clicks left after the move judged, less `cost`, what that move pays now). `board`: the board the count walks, the
 * move's after-board where the move is made; `state`: the board before it, whose clicks the money counts. The server's own
 * root defences count, the unrezzed ones the Corp can pay for too (serverHold `rootDefences`).
 */
export function runnerTurnHold(state: GameState, server: string, cost = 0, board: GameState = state) {
  return serverHold(board, server, { when: 'runnerTurn', corpCredits: corpCreditsOnRunnerTurn(state, cost), rootDefences: true });
}

/** The ice on a server that can stop a Runner: rezzed, or one the Corp can rez on this board money aside (iceCosts.ts rezzableAside). */
export const coverOf = (s: GameState, id: string): number => s.corp.servers[id].ice.filter(c => c.isRezzed || rezzableAside(s, c)).length;

/**
 * HQ and R&D (`ids`) ordered for an ice install: the thinnest first by the ice that can stop a Runner (coverOf), then the
 * larger central stake (centralStake), then HQ before R&D (a fixed order; servers carry no instance id). Read through
 * corpPorts.centralOrder by prompts.ts's tie between an ice install prompt's servers.
 */
export function thinnestCentrals(
  state: GameState,
  card: CardInstance,
  ids: readonly ('hq' | 'rd')[] = ['hq', 'rd'],
  stakes: { hq: number; rd: number } = centralStake(state, card.instanceId),
): ('hq' | 'rd')[] {
  return [...ids].sort((x, y) => coverOf(state, x) - coverOf(state, y) || stakes[y] - stakes[x]);
}

/** The board the Runner's next turn starts from, for break-in costs: no run, `clicks` clicks. */
export function runnerTurnBoard(s: GameState, clicks = 4): GameState {
  return { ...s, activePlayer: 'runner', activeRun: null, runsThisTurn: [], turnFlags: {}, runner: { ...s.runner, clicks } };
}

/** Bar metric: credits the Runner needs to get past `ice` read as rezzed (BLOCK: it can't); unpriceable reads 0. */
export function iceNeedNow(s: GameState, ice: CardInstance, clicks = 4): number {
  const rb = runnerTurnBoard(s, clicks);
  try {
    return iceCreditNeed(rb, asRezzed(rb, ice));
  } catch {
    return 0;
  }
}

/** Bar metric: the Runner's break-in to a server, iceNeedNow summed over its ice as rezzed (BLOCK if any is a wall). */
export function serverBreakIn(s: GameState, serverId: string, clicks = 4): number {
  const server = s.corp.servers[serverId];
  if (!server) return 0;
  let sum = 0;
  for (const ice of server.ice) {
    const n = iceNeedNow(s, ice, clicks);
    if (n === BLOCK) return BLOCK;
    sum += n;
  }
  return sum;
}

/** The server keeps the Runner out over its next turn with a rez set the Corp can pay for (`cost`: credits spent first). */
export function remoteLocked(s: GameState, serverId: string, cost = 0): boolean {
  if (!s.corp.servers[serverId]?.ice.length) return false;
  try {
    return runnerTurnHold(s, serverId, cost).holds;
  } catch {
    return false;
  }
}

/**
 * The cheapest rez set that holds the server over the Runner's next turn (the hold walk's rezCost), whatever the Corp has
 * now: what it should save, as corp/rezMoney.ts byServer asks it of the staked servers, here of any one server with its
 * root defences. Infinity when no money buys one.
 */
export function lockRezCost(s: GameState, serverId: string): number {
  if (!s.corp.servers[serverId]?.ice.length) return Infinity;
  try {
    return serverHold(s, serverId, { when: 'runnerTurn', corpCredits: Infinity, rootDefences: true }).rezCost;
  } catch (err) {
    // Counted (stepCounts.ts noteSwallowed) and thrown under vitest, so a walk that fails on a real board shows in tests
    noteSwallowed(err, 'lockRezCost');
    if (typeof process !== 'undefined' && process.env?.VITEST) throw err;
    return Infinity;
  }
}

/**
 * The subtypes the Runner's installed icebreakers break now on an ice still to be installed ('any' for an AI breaker; a
 * one-ice breaker sits on other ice, so it breaks none of it). A fast pre-check only.
 */
export function rigTypes(s: GameState): Set<string> | 'any' {
  const out = new Set<string>();
  for (const c of installedIcebreakers(s)) {
    if (oneIceBreaker(c)) continue;
    const t = breakerTypesNow(s, c);
    if (t === 'any') return 'any';
    for (const x of t ?? []) out.add(x);
  }
  return out;
}

/**
 * `ice` fits the rig on `serverId` (null: a new remote): no installed breaker breaks any of its subtypes, or the server
 * holds over the Runner's next turn once the ice is installed there (its install cost paid first).
 */
export function iceFitsRig(s: GameState, ice: CardInstance, serverId: string | null): boolean {
  const rig = rigTypes(s);
  if (rig !== 'any' && !iceSubtypes(ice).some(t => rig.has(t))) return true;
  const server = serverId ? s.corp.servers[serverId] : null;
  const board = withIceInstalled(s, ice, server ?? null);
  const id = server ? server.id : 'remote-placed';
  try {
    return runnerTurnHold(s, id, server ? server.ice.length : 0, board).holds;
  } catch {
    return false;
  }
}
