import { GameState } from '../core';

/**
 * What is left of the Corp's threat model: the turn's seed (the planner and the Runner reply deal their hidden cards from
 * it). The Corp's steal and access risk by server is accessRisk.ts's.
 */

/** A seed fixed for the game and turn: every candidate of one decision sees the same guessed grip. */
export function turnSeed(state: GameState): number {
  let h = 2166136261 ^ state.turnNumber;
  for (let i = 0; i < state.id.length; i++) h = Math.imul(h ^ state.id.charCodeAt(i), 16777619);
  return h >>> 0;
}
