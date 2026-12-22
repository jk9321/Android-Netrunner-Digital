import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, activePrompt, cardDef, executeAction, getLegalActions } from '../src/core';
import { corpDecisionView } from '../src/ai/turnPlanner';
import { winNowAction } from '../src/ai/winNow';
import { inDecision } from './helpers/pricing';

/*
 * A win this turn that goes through a question the Runner answers: the line must win after every answer. Rules 1.7.2b, 10.4.4: a Runner who takes more damage than their grip holds is flatlined.
 */

const board = (id: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f335-${id}.json`, import.meta.url), 'utf8'));

/** The winners of every game the search's line leads to, one for each way the Runner can answer (undefined: the search gave up). */
function ends(start: GameState, asked: { n: number }): (GameState['winner'] | undefined)[] {
  let s = start;
  for (let i = 0; i < 40 && !s.winner; i++) {
    if (activePrompt(s)?.side === 'runner') {
      asked.n++;
      const at = s;
      return getLegalActions(at, 'runner').flatMap(answer => ends(executeAction(at, answer), asked));
    }
    const board = s;
    const action = inDecision(board, 'corp', () => winNowAction(board));
    if (!action) return [undefined];
    s = executeAction(s, action);
  }
  return [s.winner];
}

describe('the Corp wins through a question the Runner answers', () => {
  // Recorded Standard games, nothing about them resting on a hidden card
  it.each([
    ['700032-212', 'Measured Response: pays 8 credits or takes 4 damage'],
    ['700919-195', 'the same, twice'],
    ['702495-246', 'Hermes: returns an unrezzed card to HQ after a score'],
  ])('%s, %s', { timeout: 60_000 }, id => {
    const s = board(id);
    const asked = { n: 0 };
    expect(new Set(ends(s, asked))).toEqual(new Set(['corp']));
    expect(asked.n).toBeGreaterThan(0);
    // Not in the look-ahead's playouts
    expect(inDecision(s, 'corp', () => winNowAction(s, true))).toBeNull();
  });

  it('702416-195, Steelskin Scarring in the grip the Corp guesses: draws or not', { timeout: 60_000 }, () => {
    const s = inDecision(board('702416-195'), 'corp', () => corpDecisionView(board('702416-195')));
    expect(s.runner.grip.map(c => cardDef(c).title)).toContain('Steelskin Scarring');
    const asked = { n: 0 };
    expect(new Set(ends(s, asked))).toEqual(new Set(['corp']));
    expect(asked.n).toBeGreaterThan(0);
  });

  it('no win when one answer escapes it', { timeout: 60_000 }, () => {
    // With 8 credits the Runner pays Measured Response off (its text: "unless the Runner pays 8 credits")
    const s = inDecision(board('702416-195'), 'corp', () => corpDecisionView(board('702416-195')));
    const rich: GameState = { ...s, runner: { ...s.runner, credits: 8 } };
    expect(inDecision(rich, 'corp', () => winNowAction(rich))).toBeNull();
  });
});
