import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { creditCost, subroutineCost, subroutineRowsFor, tagCost } from '../src/ai/subroutineCosts';
import { inDecision } from './helpers/pricing';
import { newGame } from './helpers';

/**
 * R-389 (split-valuation audit S6): "Give the Runner 1 tag unless they pay N credits" (Lamplighter 3, Funhouse 4) is
 * priced by paysOr's rule, the cheaper of paying and the tag, and the tag when the Runner can't pay. Before, the 3 always
 * paid (even below 3 credits, tracker I71) and the 4 always took the tag (tracker R-131).
 */
const PAY3 = 'Give the Runner 1 tag unless they pay 3 credits.';
const PAY4 = 'Give the Runner 1 tag unless they pay 4 credits.';

function board(credits: number): GameState {
  const s = newGame(5);
  s.activePlayer = 'runner';
  s.runner.clicks = 4;
  s.runner.credits = credits;
  return s;
}

describe('R-389: "a tag unless the Runner pays N" is paysOr', () => {
  it('both labels select paysOr, the tag row nested', () => {
    for (const label of [PAY3, PAY4]) expect(subroutineRowsFor(label).find(r => r.selected)?.id).toBe('paysOr');
  });

  for (const [label, n] of [[PAY3, 3], [PAY4, 4]] as const) {
    it(`${n} credits: a rich Runner prices the cheaper of paying and the tag`, () => {
      const s = board(20);
      const [price, pay, tag] = inDecision(s, 'runner', () => [subroutineCost(s, label), creditCost(s, n), tagCost(s)]);
      expect(price).toBeCloseTo(Math.min(pay, tag), 9);
    });

    it(`${n} credits: a Runner that can't pay takes the tag`, () => {
      const s = board(n - 1);
      const [price, tag] = inDecision(s, 'runner', () => [subroutineCost(s, label), tagCost(s)]);
      expect(price).toBeCloseTo(tag, 9);
    });
  }
});
