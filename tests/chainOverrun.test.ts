import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { GameState } from '../src/core';
import { answerPrompt } from '../src/ai/prompts';
import { CHAIN_BUDGET } from '../src/ai/promptChain';
import { chainStats } from '../src/ai/stepCounts';
import { evalCalls } from '../src/ai/workMeter';

/**
 * A Runner prompt whose chained answers must pass CHAIN_BUDGET is scored at one step from the start (promptChain.ts
 * refuseOverrun). Board: Muse's install prompt from a self-play game, 15 answers; three of them are a trojan, each
 * asking "which ice?" with 4 options, so its chains score 12 answers.
 */
const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/runner-prompt-view/muse-install.json', import.meta.url), 'utf8')).state;
const CHAINED = 12;
const size = CHAIN_BUDGET.size;

/** The real answer under a budget: the answer, the evaluations it cost, the prompts sent to one step and the chained answers scored. */
const ask = (budget: number) => {
  CHAIN_BUDGET.size = budget;
  chainStats.used = [];
  chainStats.capped.clear();
  const from = evalCalls.n;
  const answer = answerPrompt(board(), 'runner');
  return { answer, evals: evalCalls.n - from, capped: [...chainStats.capped.values()].reduce((a, b) => a + b, 0), used: [...chainStats.used] };
};
const oneStep = () => {
  const from = evalCalls.n;
  const answer = answerPrompt(board(), 'runner', undefined, { work: { left: Infinity, used: 0, oneStep: true }, depth: 0 });
  return { answer, evals: evalCalls.n - from };
};

describe('a chained attempt that must pass the budget is not started', () => {
  beforeEach(() => {
    chainStats.on = true;
  });
  afterEach(() => {
    CHAIN_BUDGET.size = size;
    chainStats.used = [];
    chainStats.capped.clear();
  });

  it('exactly at the budget it still chains every answer', () => {
    const at = ask(CHAINED);
    expect(at.capped).toBe(0);
    expect(at.used).toEqual([CHAINED]);
    expect(at.answer).toEqual(ask(size).answer);
  });

  it('one past it, it goes straight to one step: the answer and the evaluations of one-step scoring alone', () => {
    const over = ask(CHAINED - 1);
    const plain = oneStep();
    expect(over.capped).toBe(1);
    expect(over.answer).toEqual(plain.answer);
    expect(over.evals).toBe(plain.evals);
  });
});
