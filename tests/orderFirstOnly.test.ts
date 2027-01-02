/**
 * Which of several abilities that triggered together goes first (rules 9.2.8d: their controller chooses one, then again
 * among the rest). The Corp weighs each choice for the first place once; a later order question met on the way takes the
 * engine's order (prompts.ts answerBoard), so the work grows with the abilities and not with their orders. Board: a saved
 * game at the Corp's turn start, The Holo Man, Federal Fundraising, Balanced Coverage and Warm Reception asking together.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/ai';
import { GameState, activePrompt, executeAction, getLegalActions } from '../src/core';
import { orderQuestion } from '../src/ai/prompts';
import { SimpleCorpAI } from '../src/ai/simpleCorp';

/** The orders played out (answerBoard's only call of settled), by the option put first. */
const played: string[] = [];
vi.mock('../src/ai/promptOutcome', async original => {
  const real = await original<typeof import('../src/ai/promptOutcome')>();
  return {
    ...real,
    settled: (...args: Parameters<typeof real.settled>) => {
      const a = args[1];
      if (args[2] === 'order' && a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice') played.push(a.choice.optionId);
      return real.settled(...args);
    },
  };
});

const four = (): GameState => JSON.parse(readFileSync('tests/fixtures/order-four-triggers.json', 'utf8'));
const labels = (s: GameState) => orderQuestion(s)?.options.map(o => o.label);
const ids = (s: GameState) => orderQuestion(s)!.options.map(o => o.id);
const answer = (s: GameState) => new SimpleCorpAI().chooseAction(structuredClone(s));
/** The next board whose order question offers `n` abilities, every prompt before it given the engine's first answer. */
function until(n: number): GameState {
  let s = four();
  while (labels(s)?.length !== n) s = executeAction(s, getLegalActions(s, activePrompt(s)!.side).find(a => a.type === 'RESOLVE_PROMPT')!);
  return s;
}

describe('the order of abilities that triggered together', () => {
  beforeEach(() => void (played.length = 0));

  it('four: each is put first once, and The Holo Man goes first', { timeout: 60_000 }, () => {
    const s = four();
    expect(labels(s)).toEqual(['The Holo Man', 'Federal Fundraising', 'Balanced Coverage', 'Warm Reception']);
    const a = answer(s);
    expect(played).toEqual(ids(s));
    expect(a).toMatchObject({ choice: { kind: 'effect_choice', optionId: ids(s)[0] } });
  });

  it.each([3, 2])('%i: each is put first once', { timeout: 60_000 }, n => {
    const s = until(n);
    answer(s);
    expect(played).toEqual(ids(s));
  });
});
