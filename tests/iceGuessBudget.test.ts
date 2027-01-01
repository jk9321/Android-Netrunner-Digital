import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../src/ai';
import { guessedIceBoard } from '../src/ai/iceGuess';
import { inDecision } from '../src/ai/handValues';
import { agentDecision } from '../src/ai/pricing';
import { runWorth, runWorthInBudget } from '../src/ai/runner/read';
import { createCardInstance, type GameState } from '../src/core';
import { giveCard, installIceForTest, newGame, startRunnerTurn } from './helpers';

// R-550: a guess that takes a run's walk over its budget (traversal.ts WALK_BUDGET) is dropped, so the Runner decides as
// with no record. The budget is the test's here; the boards that pass the real one take a minute a question.
const walk = vi.hoisted(() => ({ budget: 0 }));
vi.mock('../src/ai/walk/traversal', async importOriginal => Object.defineProperty({ ...(await importOriginal<object>()) }, 'WALK_BUDGET', { enumerable: true, get: () => walk.budget }));
beforeEach(() => void (walk.budget = 25_000));

const WHITESPACE = '30074';
const KARUNA = '30047';
const FILLER = '30075';
const asRunner = <T>(s: GameState, f: () => T): T => agentDecision('runner', () => inDecision(s, 'runner', f));

/** HQ behind a facedown Karuna, where the Runner surely saw a Whitespace. */
function board(): GameState {
  const s = newGame();
  startRunnerTurn(s);
  s.corp.credits = s.runner.credits = 12;
  s.corp.hq = [];
  s.corp.rd = [WHITESPACE, KARUNA, '30070', '30070', ...Array<string>(12).fill(FILLER)].map(c => createCardInstance(s, c));
  for (let i = 0; i < 5; i++) giveCard(s, 'corp', FILLER);
  s.runner.grip = Array.from({ length: 5 }, () => createCardInstance(s, '30026'));
  s.corp.iceFromHq = { [installIceForTest(s, KARUNA, 'hq', false)]: { unknown: 0, sure: [[WHITESPACE, 1]] } };
  return s;
}
const guessOn = (s: GameState) => guessedIceBoard(s, {}, new Map());

describe("a guess the walk can't think through inside its budget", () => {
  it('counts inside the budget; over it the Runner keeps the board it sees, asked fresh or again', () => {
    const inside = board();
    const on = asRunner(inside, () => guessOn(inside));
    expect(on.corp.servers.hq.ice[0]).toMatchObject({ cardCode: WHITESPACE, isRezzed: true });
    walk.budget = 0;
    const over = board();
    const [first, again] = asRunner(over, () => [guessOn(over), guessOn(over)]);
    expect(first).toBe(over);
    expect(again).toBe(over);
    expect(asRunner(over, () => guessOn(over))).toBe(over);
  });

  it('over the budget a worth is still given, by the coarser walk, and runWorthInBudget gives none', () => {
    for (const [budget, none] of [[25_000, false], [0, true]] as const) {
      walk.budget = budget;
      const s = board();
      // Each asked first once: what the other kept doesn't change it
      for (const ask of [[runWorth, runWorthInBudget], [runWorthInBudget, runWorth]]) {
        const got = asRunner(s, () => ask.map(f => f(s, 'hq')));
        const [worth, inBudget] = ask[0] === runWorth ? got : [got[1], got[0]];
        expect(Number.isFinite(worth)).toBe(true);
        expect(inBudget).toBe(none ? null : worth);
      }
    }
  });
});
