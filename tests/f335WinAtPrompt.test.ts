import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, activePrompt, executeAction } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { winNowAction } from '../src/ai/winNow';
import { inDecision } from './helpers/pricing';

/*
 * A win this turn that goes through a card's own question (rules 1.7.2b, 10.4.4: a Runner who takes more damage than their
 * grip holds is flatlined): the win search answers the question, before the score search and the prompt rules.
 */

const board = (id: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f335-${id}.json`, import.meta.url), 'utf8'));

describe('the Corp finishes a winning line at its own prompts', () => {
  // Recorded Standard games of Reapality+, each at the question where the win was dropped
  it.each([
    ['701220-157', "Shipment from Vladisibirsk's four counters go on Orbital Superiority"],
    ['700102-234', 'the same with the Runner on 5 tags'],
    ['702348-125', 'Bigger Picture keeps the tags End of the Line needs'],
    ['700103-47', 'the same on turn 3'],
    ['700097-103', 'the same on turn 6'],
  ])('%s: %s', { timeout: 60_000 }, id => {
    let s = board(id);
    expect(activePrompt(s)?.side).toBe('corp');
    const ai = new SimpleCorpAI({ search: false });
    for (let i = 0; i < 12 && !s.winner; i++) s = executeAction(s, ai.chooseAction(s));
    expect(s.winner).toBe('corp');
  });

  it("asks nothing in a run or on the Runner's turn", () => {
    const s = board('700103-47');
    expect(inDecision(s, 'corp', () => winNowAction(s))).not.toBeNull();
    const theirs: GameState = { ...s, activePlayer: 'runner' };
    expect(inDecision(theirs, 'corp', () => winNowAction(theirs))).toBeNull();
    const run = { ...s, activeRun: { server: 'hq' } } as unknown as GameState;
    expect(winNowAction(run)).toBeNull();
  });
});
