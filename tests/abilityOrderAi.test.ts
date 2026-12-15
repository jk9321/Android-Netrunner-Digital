/**
 * X-05 and F280 (rules 9.2.8d): the Runner answers the ability-order question with option 0, the engine's order; the
 * Corp prices every order on the board where the abilities have resolved (src/ai/prompts.ts pricedOrder, answerBoard,
 * plan.orderPriced, off in the Runner's frames by sideOff.runner). Every Runner read (its walk, its look-ahead) keeps
 * option 0 for the Corp's order, as X-05 shipped; only the Corp's own frames price it.
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState, activePrompt, getLegalActions } from '../src/core';
import { ABILITY_ORDER_STEP } from '../src/core/engine/triggers';
import { runRest } from '../src/ai/runner/inRun';
import { abilityOrderAnswer, answerPrompt, promptAnswers, simulate, walkStepTerms } from '../src/ai/prompts';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { asSide } from '../src/ai/pricing';
import { cont, installCorpForTest, newGame, run, startRunnerTurn } from './helpers';

const MANEGARM = '30042';
const ANOETIC = '30050';

/** Anoetic Void, then Manegarm Skunkworks, in remote-1; the Runner approaches it: the Corp's order question is up. */
function approached(): GameState {
  let s = newGame();
  installCorpForTest(s, ANOETIC, 'remote-1', true);
  installCorpForTest(s, MANEGARM, 'remote-1', true);
  startRunnerTurn(s);
  s.runner.credits = 5;
  s.corp.credits = 5;
  s = cont(run(s, 'remote-1'));
  const p = activePrompt(s);
  expect(p?.kind === 'effect_choice' && p.source.step).toBe(ABILITY_ORDER_STEP);
  expect(p?.kind === 'effect_choice' && p.options.map(o => o.label)).toEqual(['Anoetic Void', 'Manegarm Skunkworks']);
  return s;
}

const worth = (s: GameState, a: Parameters<typeof simulate>[1]) => {
  const next = simulate(s, a)!;
  return walkStepTerms(s, next).terms + runRest(next, undefined);
};

/** `fn` with plan.orderPriced off (option 0, as X-05 shipped). */
const unpriced = <T>(fn: () => T): T => {
  const was = tuning.plan;
  try {
    applyPlanOff('orderPriced');
    return fn();
  } finally {
    tuning.plan = was;
  }
};

describe('X-05 and F280: each side\'s order is priced as that side plays it', () => {
  it('R1: the Corp lists every order (plan.orderPriced); off, option 0 alone', () => {
    const s = approached();
    const legal = getLegalActions(s, 'corp').filter(a => a.type === 'RESOLVE_PROMPT');
    expect(legal).toHaveLength(2);
    expect(abilityOrderAnswer(s)).toBeUndefined();
    expect(promptAnswers(s, 'corp')).toEqual(legal);
    unpriced(() => expect(promptAnswers(s, 'corp')).toEqual([abilityOrderAnswer(s)]));
  });

  it('R2: the Runner\'s frames read the order the X-05 Corp plays (option 0): plan.orderPriced is off there (sideOff.runner)', () => {
    const s = approached();
    const [first, other] = getLegalActions(s, 'corp').filter(a => a.type === 'RESOLVE_PROMPT');
    // Outside any frame the two orders differ in worth for the walk: Manegarm first takes the Runner's toll before Anoetic Void can end the run
    expect(worth(s, other)).toBeLessThan(worth(s, first) - 1);
    // The Runner's frame (its decisions and the Corp's imagined Runner turns): option 0 only, the walk the same as with the switch off
    asSide('runner', () => {
      expect(abilityOrderAnswer(s)).toEqual(first);
      expect(promptAnswers(s, 'corp')).toEqual([first]);
    });
    expect(asSide('runner', () => runRest(s, undefined))).toBe(unpriced(() => asSide('runner', () => runRest(s, undefined))));
    // The Corp's frame prices the order: both orders listed
    expect(asSide('corp', () => promptAnswers(s, 'corp'))).toHaveLength(2);
  });

  it('no difference, option 0 kept: both orders reach the same board (Void declined, the toll paid in clicks), so the Corp keeps Anoetic first', () => {
    const s = approached();
    const pick = (a: ReturnType<typeof answerPrompt>) => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? a.choice.optionId : '');
    const option0 = (activePrompt(s) as { options: { id: string }[] }).options[0].id;
    expect(pick(answerPrompt(s, 'corp'))).toBe(option0);
    expect(unpriced(() => pick(answerPrompt(s, 'corp')))).toBe(option0);
  });
});
