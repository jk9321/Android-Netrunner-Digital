import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { createAgent } from '../src/ai';

/**
 * Inside a draw's average a root card reads its listed keep (evaluate.ts averagedCardValue). Mercia B4LL4RD (an upgrade:
 * install ice from HQ) is worth a draw; the draw prices an agenda installed into Mercia's own server, whose steal odds
 * price the Runner's breach there, whose trash line (accessPrices.ts trashNetNoPurse) priced Mercia again: a value loop (strict
 * in tests). Board: tests/aiGames Agency v Prick Thyself (seed 100 + its index), turn 19, the Runner to act, Mercia in a
 * remote behind 3 ice. With the Runner at 25 credits the Corp's run gate opens on the same board under the pool-share read.
 */
const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r399/agency-prick-t19.json', import.meta.url), 'utf8'));

describe('a root card inside a draw average reads its listed keep: no value loop through Mercia B4LL4RD', () => {
  it('Agency v Prick Thyself T19: the Runner decides with no value loop', { timeout: 120_000 }, () => {
    const s = board();
    expect(s.activePlayer).toBe('runner');
    expect(() => createAgent('runner', 'normal').chooseAction(structuredClone(s))).not.toThrow();
  });
  it('the same board with the Runner at 25 credits: no value loop', { timeout: 120_000 }, () => {
    const s = board();
    s.runner.credits = 25;
    expect(() => createAgent('runner', 'normal').chooseAction(structuredClone(s))).not.toThrow();
  });
});
