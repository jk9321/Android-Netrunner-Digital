import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, activePrompt, cardDef, executeAction, getLegalActions } from '../src/core';
import { corpDecisionView } from '../src/ai/turnPlanner';
import { winNowAction } from '../src/ai/winNow';
import { inDecision } from './helpers/pricing';

/*
 * A win this turn that goes through a question the Runner answers (Steelskin Scarring: may draw 3 when it is trashed; Measured
 * Response: may pay 8 credits). Rules 1.7.2b, 10.4.4: a Runner who takes more damage than their grip holds is flatlined.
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
  // Recorded Standard games of Still no targets and Reapality+, the Runner's cards as the Corp guesses them (Steelskin Scarring among them)
  it.each(['702416-195', '701441-196'])('%s: whatever the Runner answers', { timeout: 60_000 }, id => {
    const s = inDecision(board(id), 'corp', () => corpDecisionView(board(id)));
    expect(s.runner.grip.map(c => cardDef(c).title)).toContain('Steelskin Scarring');
    const asked = { n: 0 };
    expect(new Set(ends(s, asked))).toEqual(new Set(['corp']));
    expect(asked.n).toBeGreaterThan(0);
    // Not in the look-ahead's playouts
    expect(inDecision(s, 'corp', () => winNowAction(s, true))).toBeNull();
  });

  it('no win when one answer escapes it', { timeout: 60_000 }, () => {
    // With 8 credits the Runner pays Measured Response off (its text: "unless the Runner pays 8 credits")
    const s = inDecision(board('702416-195'), 'corp', () => corpDecisionView(board('702416-195')));
    const rich: GameState = { ...s, runner: { ...s.runner, credits: 8 } };
    expect(inDecision(rich, 'corp', () => winNowAction(rich))).toBeNull();
  });
});
