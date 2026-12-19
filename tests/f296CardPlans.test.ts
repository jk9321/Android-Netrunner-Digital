/**
 * F296a (split-valuation sweep S6; Corp half): the Corp's card plans price the Runner's choice with the Runner's own
 * owner. "Unless the Runner pays N" (Public Trail, Measured Response) is the paysOr rule (runs.ts paysOrPrice: the cheaper
 * of paying and the rest, the rest where the Runner can't pay).
 * Rules (Comprehensive Rules v26.03): 1.16.10 (paying a cost), 10.4 (damage).
 */
import { describe, expect, it } from 'vitest';
import { CARD_PLANS } from '../src/ai/cardPlans';
import { inDecision } from '../src/ai/handValues';
import { paysOrPrice } from '../src/ai/runs';
import { createCardInstance } from '../src/core/engine/gameState';
import type { GameState } from '../src/core';
import { newGame } from './helpers';

const MEASURED_RESPONSE = '35078';

const payoff = (s: GameState, code: string) => {
  const card = createCardInstance(structuredClone(s), code);
  return inDecision(s, 'corp', () => CARD_PLANS[code].hand!.payoff(s, card));
};

describe('F296: Corp card plans read the Runner owners', () => {
  it('unless the Runner pays N: the rest where it cannot pay, the cheaper where it can', () => {
    const at = (credits: number) => {
      const s = structuredClone(newGame(1));
      s.runner.credits = credits;
      return inDecision(s, 'corp', () => paysOrPrice(s, 8, 20));
    };
    expect(at(3)).toBe(20);
    expect(at(30)).toBeLessThan(20);
  });

  it('Measured Response is worth more against a Runner that cannot pay the 8', () => {
    const at = (credits: number) => {
      const s = structuredClone(newGame(1));
      s.runner.credits = credits;
      return payoff(s, MEASURED_RESPONSE);
    };
    expect(at(2)).toBeGreaterThan(at(30));
  });

});
