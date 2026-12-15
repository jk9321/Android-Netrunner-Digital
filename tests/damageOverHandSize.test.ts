/**
 * R-329 (correctness half): cards over the hand size that the Runner would discard at the end of its turn anyway (rule
 * 1.7.2b) cost nothing when damage takes them. damageWorth decides "no click left" from the clicks the line leaves
 * (drawBackClicks: in the Runner's own run, a run not yet started still takes its own click), the one owner the walk's
 * damage mark reads too (runner/walkWorth.ts drawBackBoard). Board: the downfallAI Saisentan pin's, a grip of 8, hand size
 * 5, 5 net damage taken on a run made with the last click: 2 cards lost that count, not 5. More damage than the grip
 * holds is the flatline (10.4.4); 6 of 8 is not.
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState } from '../src/core';
import { damageWorth, flatlineOdds, lifeGrip } from '../src/ai/effectValues';
import { cardRate, flatlineWorth } from '../src/ai/valueModel';
import { K } from '../src/ai/params';
import { P } from '../src/ai/pricing';
import { giveCard, newGame, startRunnerTurn } from './helpers';

const SURE_GAMBLE = '30030', CLEAVER = '30006', TELEWORK = '30027', T400 = '30031';

/** The Runner's turn with a grip of 8 mixed cards and `clicks` left, the run not yet started. */
function board(clicks: number): GameState {
  const s = newGame(5);
  s.runner.grip = [];
  for (let i = 0; i < 8; i++) giveCard(s, 'runner', [SURE_GAMBLE, CLEAVER, TELEWORK, T400][i % 4]);
  startRunnerTurn(s);
  s.runner.clicks = clicks;
  s.runner.score = 5;
  return s;
}
const clock = (s: GameState, from: number, to: number) =>
  flatlineWorth(s) * (flatlineOdds(s, lifeGrip(s, to, false), false, { certain: true }) - flatlineOdds(s, lifeGrip(s, from, false), false, { certain: true }));

describe('R-329: damage prices only the cards the Runner would keep', () => {
  it('the run with the last click: 5 net damage on 8 cards (hand size 5) costs 2 cards and the clock from 5 to 3', () => {
    const s = board(1);
    expect(s.runner.handSizeLimit).toBe(5);
    const card = cardRate(s, 'runner', 'now');
    expect(damageWorth(s, 5, true, 8, true)).toBeCloseTo(2 * card + clock(s, 5, 3), 9);
  });

  it('twin: a click left after the run, all 5 cards count (the cheaper of none or one drawn back with that click)', () => {
    const s = board(2);
    const card = cardRate(s, 'runner', 'now');
    const k0 = 5 * card + clock(s, 8, 3);
    const k1 = 4 * card + P(K.click) + clock(s, 8, 4);
    expect(damageWorth(s, 5, true, 8, true)).toBeCloseTo(Math.min(k0, k1), 9);
  });

  it('6 of 8 with no click left is no flatline (10.4.4: more damage than the grip); 9 of 8 is', () => {
    const s = board(1);
    expect(damageWorth(s, 6, true, 8, true)).toBeLessThan(flatlineWorth(s));
    expect(damageWorth(s, 9, true, 8, true)).toBe(flatlineWorth(s));
  });
});
