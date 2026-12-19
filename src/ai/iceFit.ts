import { CardInstance, GameState, iceSubtypes, installedIcebreakers } from '../core';
import { breakerTypesNow } from './evaluate';
import { BLOCK, asRezzed, iceCreditNeed } from './runs';

/**
 * Credits the Runner needs on its next turn (4 clicks, 1.6.2) to get past `ice` read as rezzed (asRezzed,
 * iceCreditNeed); BLOCK when it can't be got past.
 */
export function iceNeedNow(state: GameState, ice: CardInstance): number {
  const next: GameState = { ...state, activePlayer: 'runner', activeRun: null, runsThisTurn: [], turnFlags: {}, runner: { ...state.runner, clicks: 4 } };
  return iceCreditNeed(next, asRezzed(next, ice));
}

/** The subtypes the Runner's installed icebreakers break now ('any' for an AI breaker). Public info only: the rig, never the grip. */
function rigTypes(state: GameState): Set<string> | 'any' {
  const out = new Set<string>();
  for (const c of installedIcebreakers(state)) {
    const t = breakerTypesNow(state, c);
    if (t === 'any') return 'any';
    for (const x of t ?? []) out.add(x);
  }
  return out;
}

/**
 * Whether `ice` fits the Runner's rig (lessons S4, Jeff's remote ice): no installed breaker breaks one of its subtypes,
 * or getting past it costs the Runner more than `budget` (BLOCK: it can't).
 */
export function iceFitsRig(state: GameState, ice: CardInstance, budget: number): boolean {
  const rig = rigTypes(state);
  if (rig !== 'any' && !iceSubtypes(ice).some(t => rig.has(t))) return true;
  const need = iceNeedNow(state, ice);
  return need >= BLOCK || need > budget;
}
