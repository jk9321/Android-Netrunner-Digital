import type { GameState } from '../../src/core';
import { hiddenFromRunner } from '../../src/core/engine/helpers';
import { unseenArm } from '../../src/ai/walk/traversal';

/**
 * The board the Runner's agent decides on, by arm: a copy, so no price kept on the Corp's board is shared with it. In the
 * true arm every unrezzed ice is marked as one the Runner has seen, which its walk then meets as the real card.
 */
export function runnerSees(s: GameState, arm: string): GameState {
  if (arm === 'base') return s;
  if (arm === 'fair') return { ...s };
  const servers = Object.fromEntries(Object.entries(s.corp.servers).map(([id, v]) => [id, { ...v, ice: v.ice.map(c => (c.isRezzed ? c : { ...c, runnerKnows: true })) }]));
  return { ...s, corp: { ...s.corp, servers } };
}

/** Asks the Runner in its arm: the board it sees, with the switches on for this one question only (never for the Corp). */
export function asRunner<T>(s: GameState, arm: string, ask: (b: GameState) => T): T {
  unseenArm.fair = arm === 'fair';
  unseenArm.told = new Set(arm === 'true' ? Object.values(s.corp.servers).flatMap(v => v.ice).filter(hiddenFromRunner).map(c => c.instanceId) : []);
  try {
    return ask(runnerSees(s, arm));
  } finally {
    unseenArm.fair = false;
    unseenArm.told = new Set();
  }
}
