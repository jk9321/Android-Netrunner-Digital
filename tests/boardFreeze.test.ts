import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { askedFreeze, memo } from '../src/ai/valueModel';
import { asSide, frameChecks, plan, withPricing } from '../src/ai/pricing';
import { corpDecisionView, runnerDecisionView } from '../src/ai/turnPlanner';
import { freezeNamed } from '../scripts/cache-keys/freeze-named';
import { installCorpForTest, newGame } from './helpers';
import '../src/ai';

/**
 * R-115 (brief runner-rework/briefs/r115-board-freeze.md rev 1b): every board the AI is asked on is frozen where checks run
 * (tests, fuzzer, batches), so an in-place edit throws; in play (frameChecks off) memo's entries and the two decision views
 * hang on the state object, keyed only by what is not in it (L-40, L-41).
 */
const honest = <T>(side: 'corp' | 'runner', f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true, plannerSeed: true } }, () => asSide(side, f));
/** Runs `f` as play does: no frameChecks, no freeze (tests/setup.ts turns both on). */
function asInPlay<T>(f: () => T): T {
  frameChecks.on = false;
  askedFreeze.on = false;
  try {
    return f();
  } finally {
    frameChecks.on = true;
    askedFreeze.on = true;
  }
}

describe('R-115 step 1: the widened freeze', () => {
  it('memo freezes the board it is asked on', () => {
    const s = newGame();
    memo(s, 'r115-test', () => 1);
    expect(() => {
      s.runner.credits = 0;
    }).toThrow(TypeError);
  });

  it('the decision views freeze the board they are asked on and the view they return', () => {
    const s = newGame();
    const view = honest('runner', () => runnerDecisionView(s, new Map()));
    expect(view).not.toBe(s);
    expect(Object.isFrozen(s.corp.hq) && Object.isFrozen(view.corp.hq)).toBe(true);
    const t = newGame();
    const corpView = honest('corp', () => corpDecisionView(t));
    expect(Object.isFrozen(t.runner.grip) && Object.isFrozen(corpView.runner.grip)).toBe(true);
  });

  it("a batch's or the fuzzer's error line names a write to a frozen board as the freeze", () => {
    const s = newGame();
    memo(s, 'r115-test', () => 1);
    let err: unknown;
    try {
      s.corp.credits = 9;
    } catch (e) {
      err = e;
    }
    expect(freezeNamed(err)).toMatch(/^asked-board write \(askedFreeze, R-115\): Cannot assign to read only property 'credits'/);
    expect(freezeNamed(new Error('other'))).toBe('other');
  });
});

describe('R-115 step 3: in play the entries hang on the state object', () => {
  it('memo (L-40): with frameChecks off an entry is kept on its object; with it on, a moved fingerprint drops it', () => {
    const value = (s: GameState) => memo(s, 'r115-credits', () => s.runner.credits);
    const played = asInPlay(() => {
      const s = newGame();
      const first = value(s);
      s.runner.credits += 3; // play never does this (step 2, writers.md); here it shows the check is gone
      return [first, value(s)];
    });
    expect(played[1]).toBe(played[0]);
    askedFreeze.on = false;
    try {
      const s = newGame();
      const first = value(s);
      s.runner.credits += 3;
      expect(value(s)).toBe(first + 3);
    } finally {
      askedFreeze.on = true;
    }
  });

  it("runnerDecisionView (L-41, Corp side C1): the play key keeps the memory's root cards, edited in place", () => {
    asInPlay(() => {
      const s = newGame();
      const id = installCorpForTest(s, '30068', 'remote-1');
      const memory = new Map<string, string>();
      const first = honest('runner', () => runnerDecisionView(s, memory));
      expect(honest('runner', () => runnerDecisionView(s, memory))).toBe(first);
      memory.set(id, '30068'); // HeuristicRunnerAI.remember edits its memory in place
      expect(honest('runner', () => runnerDecisionView(s, memory))).not.toBe(first);
    });
  });

  it('corpDecisionView (L-41, C3): the same state, seed and plan give the same view; another plan a new one', () => {
    asInPlay(() => {
      const s = newGame();
      const first = honest('corp', () => corpDecisionView(s));
      expect(honest('corp', () => corpDecisionView(s))).toBe(first);
      const other = withPricing({ plan: { ...plan(), hiddenDraws: true, plannerSeed: true, bypass: !plan().bypass } }, () => asSide('corp', () => corpDecisionView(s)));
      expect(other).not.toBe(first);
    });
  });
});
