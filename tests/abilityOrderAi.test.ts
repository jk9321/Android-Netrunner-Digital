/**
 * X-05 (rules 9.2.8d): both AIs answer the ability-order question with option 0, the engine's order
 * (src/ai/prompts.ts abilityOrderAnswer). Every pricing path at that question reads option 0 alone, never the order
 * neither AI plays (Corp review R1 and R2 of 4a0b101).
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState, activePrompt, getLegalActions } from '../src/core';
import { ABILITY_ORDER_STEP } from '../src/core/engine/triggers';
import { runRest } from '../src/ai/runner/inRun';
import { abilityOrderAnswer, promptAnswers, simulate, walkStepTerms } from '../src/ai/prompts';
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

describe('X-05: the AIs price the order question by option 0 only', () => {
  it('R1: promptAnswers lists only option 0 while the order question is up', () => {
    const s = approached();
    expect(getLegalActions(s, 'corp').filter(a => a.type === 'RESOLVE_PROMPT')).toHaveLength(2);
    expect(promptAnswers(s, 'corp')).toEqual([abilityOrderAnswer(s)]);
  });

  it('R2: the in-run walk prices the order the Corp plays (Anoetic first), not the worse order for the Runner', () => {
    const s = approached();
    const [first, other] = getLegalActions(s, 'corp').filter(a => a.type === 'RESOLVE_PROMPT');
    // The two orders differ in worth: Manegarm first takes the Runner's toll before Anoetic Void can end the run
    expect(worth(s, other)).toBeLessThan(worth(s, first) - 1);
    expect(runRest(s, undefined)).toBeCloseTo(worth(s, first), 9);
  });
});
