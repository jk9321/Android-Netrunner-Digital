import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { effectDrawWorth } from '../src/ai/effectDraw';
import { cardRate, handFilter } from '../src/ai/valueModel';
import { inDecision } from './helpers/pricing';
import { newGame } from './helpers';

// effectDrawWorth: cards an effect draws for the Runner now. Kept while grip + drawn - clicks left stays within the hand
// size (rules 5.7.2a, 4.3.6: the discard phase discards to the maximum hand size), each at cardRate 'now'; the first over at
// handFilter; the rest 0; none from an empty stack.
function board(): GameState {
  const s = newGame(5);
  s.activePlayer = 'runner';
  return s;
}
const worth = (s: GameState, n: number, grip: number, clicks: number) => inDecision(s, 'runner', () => effectDrawWorth(s, n, grip, clicks));
const rate = (s: GameState) => inDecision(s, 'runner', () => cardRate(s, 'runner', 'now'));
const filter = (s: GameState) => inDecision(s, 'runner', () => handFilter());

describe('effectDrawWorth: a card an effect draws, by the grip it joins', () => {
  it('room in the grip: the deck card rate', () => {
    const s = board();
    expect(worth(s, 1, 2, 0)).toBeCloseTo(rate(s), 9);
  });

  it('full grip on the last click: the card is discarded at the end of the turn, the worst goes (handFilter)', () => {
    const s = board();
    expect(worth(s, 1, s.runner.handSizeLimit, 0)).toBeCloseTo(filter(s), 9);
    expect(worth(s, 2, s.runner.handSizeLimit, 0)).toBeCloseTo(filter(s), 9);
    expect(worth(s, 1, s.runner.handSizeLimit + 1, 0)).toBe(0);
  });

  it('full grip with 2 clicks left: each click plays a card, so two drawn cards are kept', () => {
    const s = board();
    const limit = s.runner.handSizeLimit;
    expect(worth(s, 2, limit, 2)).toBeCloseTo(2 * rate(s), 9);
    expect(worth(s, 3, limit, 2)).toBeCloseTo(2 * rate(s) + filter(s), 9);
  });

  it('the grip passed in is the one read (the walk lowers it by damage), not the board grip', () => {
    const s = board();
    s.runner.grip = s.runner.grip.concat(s.runner.grip).slice(0, s.runner.handSizeLimit);
    expect(s.runner.grip.length).toBe(s.runner.handSizeLimit);
    expect(worth(s, 1, s.runner.handSizeLimit - 2, 0)).toBeCloseTo(rate(s), 9);
  });

  it('an empty stack draws nothing', () => {
    const s = board();
    s.runner.stack = [];
    expect(worth(s, 1, 0, 3)).toBe(0);
  });
});
