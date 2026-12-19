/**
 * Remote ice against the Runner's installed rig: the one owner of "ice the rig can't break or can't afford" and of a
 * server's break-in, shared by the Corp planners (SimpleCorpAI, the step plan). Public information only: the Runner's
 * installed breakers and credits, never its grip (rules 1.13: the grip is hidden).
 */
import { CardInstance, GameState, ServerState, iceSubtypes, installedIcebreakers, rezCostOf, cardDef } from '../core';
import { breakerTypesNow } from './evaluate';
import { BLOCK, asRezzed, iceCreditNeed } from './runs';

/** The board the Runner's next turn starts from, for break-in costs: no run, `clicks` clicks. */
export function runnerTurnBoard(s: GameState, clicks = 4): GameState {
  return { ...s, activePlayer: 'runner', activeRun: null, runsThisTurn: [], turnFlags: {}, runner: { ...s.runner, clicks } };
}

/**
 * Credits the Runner needs on its next turn to get past `ice` read as rezzed (BLOCK: it can't), with `clicks` clicks
 * for click breaks (4 = the window-count bar's reading). A card the cost reader can't price reads 0 (open).
 */
export function iceNeedNow(s: GameState, ice: CardInstance, clicks = 4): number {
  const rb = runnerTurnBoard(s, clicks);
  try {
    return iceCreditNeed(rb, asRezzed(rb, ice));
  } catch {
    return 0;
  }
}

/** The Runner's break-in to a server: iceNeedNow summed over its ice, all read as rezzed (BLOCK if any ice is a wall). */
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

const rezCost = (s: GameState, c: CardInstance): number => {
  try {
    return rezCostOf(s, c);
  } catch {
    return cardDef(c).cost ?? 0;
  }
};

/** Credits to rez the server's unrezzed ice. */
export function serverRezMoney(s: GameState, server: ServerState | undefined): number {
  return server ? server.ice.filter(c => !c.isRezzed).reduce((n, c) => n + rezCost(s, c), 0) : 0;
}

/**
 * The Runner can't get into the server next turn: its break-in (all ice as rezzed) is over `budget` (the caller's
 * Runner budget: credits + 3 for the window-count bar, or a projected budget), and the Corp can pay to rez the
 * unrezzed ice with `corpCredits` (default: its credits now).
 */
export function remoteLocked(s: GameState, serverId: string, budget: number, clicks = 4, corpCredits = s.corp.credits): boolean {
  const server = s.corp.servers[serverId];
  if (!server || !server.ice.length) return false;
  const b = serverBreakIn(s, serverId, clicks);
  return (b === BLOCK || b > budget) && serverRezMoney(s, server) <= corpCredits;
}

/** The subtypes the Runner's installed icebreakers break now ('any' for an AI breaker). */
export function rigTypes(s: GameState): Set<string> | 'any' {
  const out = new Set<string>();
  for (const c of installedIcebreakers(s)) {
    const t = breakerTypesNow(s, c);
    if (t === 'any') return 'any';
    for (const x of t ?? []) out.add(x);
  }
  return out;
}

/**
 * `ice` fits the rig: no installed breaker breaks any of its subtypes, or getting past it costs more than `budget`
 * (BLOCK included). Installed rig only: a breaker in the grip is hidden.
 */
export function iceFitsRig(s: GameState, ice: CardInstance, budget: number, clicks = 4): boolean {
  const rig = rigTypes(s);
  const covered = rig === 'any' || iceSubtypes(ice).some(t => rig.has(t));
  if (!covered) return true;
  const need = iceNeedNow(s, ice, clicks);
  return need === BLOCK || need > budget;
}
