/**
 * F296a (split-valuation sweep S6; Corp half): the Corp's card plans price the Runner's choice with the Runner's own
 * owner. "Unless the Runner pays N" (Public Trail, Measured Response) is the paysOr rule (subroutineCosts.ts paysOrPrice: the cheaper
 * of paying and the rest, the rest where the Runner can't pay). F296b: a rig card trashed (Retribution, Trust Operation)
 * is what the rig loses (evaluate.ts rigCardLost, the rig owner's moving terms).
 * Rules (Comprehensive Rules v26.03): 1.16.10 (paying a cost), 10.4 (damage).
 */
import { describe, expect, it } from 'vitest';
import { CARD_PLANS } from '../src/ai/cardPlans';
import { rigCardLost, runnerRigValue } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { paysOrPrice } from '../src/ai/subroutineCosts';
import { createCardInstance } from '../src/core/engine/gameState';
import type { GameState } from '../src/core';
import { installProgramForTest, newGame } from './helpers';

const MEASURED_RESPONSE = '35078';
const RETRIBUTION = '30065';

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


  it("Retribution on a rig of one breaker prices that breaker's whole worth to the rig", () => {
    const s = structuredClone(newGame(1));
    installProgramForTest(s, '30006'); // Cleaver
    const lost = inDecision(s, 'corp', () => rigCardLost(s, s.runner.rig.programs));
    const empty = { ...s, runner: { ...s.runner, rig: { ...s.runner.rig, programs: [] } } };
    expect(lost).toBeCloseTo(inDecision(s, 'corp', () => runnerRigValue(s) - runnerRigValue(empty)), 9);
    expect(lost).toBeGreaterThan(0);
    const tagged = structuredClone(newGame(1));
    installProgramForTest(tagged, '30006');
    tagged.runner.tags = 1;
    // Retribution's payoff is that loss less its cost and click (cardPlans.ts net)
    expect(payoff(tagged, RETRIBUTION)).toBeLessThan(lost);
    expect(payoff(tagged, RETRIBUTION)).toBeGreaterThan(lost - 5);
  });
});
