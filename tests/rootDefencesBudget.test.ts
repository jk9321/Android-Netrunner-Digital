/**
 * The walk budget of the Corp's count of its root defences (corp/hold.ts defendedTurn, walk/traversal.ts WALK_BUDGET), set
 * to a few entries here: a count given up is the count without them, never a hold, and what the decision keeps answers
 * right afterwards. Rules (Comprehensive Rules v26.03): 6.9.4e, 6.9.4g.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/ai/walk/traversal', async original => ({ ...(await original<typeof import('../src/ai/walk/traversal')>()), WALK_BUDGET: 3 }));

import { readFileSync } from 'node:fs';
import { GameState } from '../src/core';
import '../src/ai';
import { holdCacheStats, serverHold } from '../src/ai/corp/hold';
import { inDecision } from '../src/ai/handValues';
import { corpCreditsOnRunnerTurn } from '../src/ai/corp/rezMoney';

const load = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/f345-flower-700002-t6.json', import.meta.url), 'utf8'));
const ask = (s: GameState, rootDefences: boolean) => {
  const { holds, rezCost, rez, need } = serverHold(s, 'remote-1', { when: 'runnerTurn', corpCredits: corpCreditsOnRunnerTurn(s), rootDefences });
  return { holds, rezCost, rez, need };
};

describe('a root-defence count over its walk budget', () => {
  it('is the count without them, asked twice searched once, and leaves the other answers as they are', () => {
    const plain = inDecision(load(), 'corp', () => ask(load(), false));
    expect(plain.holds).toBe(false);
    const s = load();
    inDecision(s, 'corp', () => {
      expect(ask(s, true)).toEqual(plain);
      const searched = holdCacheStats.searched;
      expect(ask(s, true)).toEqual(plain);
      expect(holdCacheStats.searched).toBe(searched);
      expect(ask(s, false)).toEqual(plain);
    });
  });
});
