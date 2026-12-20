import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { createAgent } from '../src/ai';

/**
 * The held agenda's hand price into a remote whose root holds an asset (handValues.ts playedWorth): the install trashes the
 * asset (Comprehensive Rules v26.03, 8.5.6a), so the remote's agenda worth reads the board without it. Read on the board
 * with the asset still in the root, its steal odds priced the Runner's breach trashing the asset while the asset's own
 * worth (its draw, pricing this install) was being priced: a value loop (strict in tests). Board: tests/aiGames Agency v
 * Prick Thyself (seed 100 + its index), turn 19, the Runner to act, Mercia B4LL4RD in a remote behind 2 or more ice.
 */
const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r399/agency-prick-t19.json', import.meta.url), 'utf8'));

describe('an agenda installed over an asset reads the board without the asset (8.5.6a)', () => {
  it('Agency v Prick Thyself T19: the Runner decides with no value loop through Mercia B4LL4RD', { timeout: 120_000 }, () => {
    const s = board();
    expect(s.activePlayer).toBe('runner');
    expect(() => createAgent('runner', 'normal').chooseAction(structuredClone(s))).not.toThrow();
  });
});
