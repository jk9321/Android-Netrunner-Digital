import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { payoutWait, profileOf, runnerPayouts } from '../src/ai/cardProfiles';
import { clickWorth, heldWorth, inDecision, playedWorth } from '../src/ai/handValues';
import { K } from '../src/ai/params';
import { P } from '../src/ai/pricing';
import { creditsLessCost, turnsLeft } from '../src/ai/valueModel';
import { cardDef, findCardAnywhere, type GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { newGame } from './helpers';

/**
 * A Runner card that pays by the turn waits in hand as the same card installed next turn: it loses the payout it puts off,
 * and its cost is the one paid now (Jeff: "It sounds like daily casts is incorrectly valued of its gaining value by being in
 * hand. Not how it works").
 */
const CASTS = '26094', MARKET = '35022';
function holding(code: string, credits: number, edit: (s: GameState) => void = () => undefined): { s: GameState; card: ReturnType<typeof createCardInstance> } {
  const s = newGame();
  s.runner.credits = credits;
  const card = createCardInstance(s, code);
  s.runner.grip = [card];
  edit(s);
  return { s, card };
}
const asked = <T,>(s: GameState, fn: () => T): T => inDecision(s, 'runner', fn);

describe('a card that pays by the turn, held', () => {
  it.each([3, 5, 7, 10].flatMap(cr => [CASTS, MARKET].map(code => [code, cr] as const)))('%s at %i credits: next turn\'s payouts, less what it costs now', (code, credits) => {
    const { s, card } = holding(code, credits);
    asked(s, () => {
      const p = profileOf(code)!, cost = cardDef(card).cost!;
      const next = payoutWait(s, p, 'runner') * runnerPayouts(s, p, p.load, turnsLeft(s) - 1);
      expect(heldWorth(s, card, 'runner')).toBeCloseTo(Math.max(P(K.handFloor), next - creditsLessCost(s, 'runner', 'runner', cost) - P(K.click)));
      // Installing it now gains the payout waiting puts off, and only that
      expect(next).toBeLessThan(runnerPayouts(s, p, p.load));
    });
  });

  it('not payable yet: a share of its worth played, as any other card', () => {
    const { s, card } = holding(CASTS, 2);
    asked(s, () => expect(heldWorth(s, card, 'runner')).toBeCloseTo(Math.max(P(K.handFloor), P(K.soonLater) * playedWorth(s, card))));
  });

  it('near the end of the game next turn pays less, down to the floor', () => {
    const worth = (score: number, code = CASTS) => {
      const { s, card } = holding(code, 10, g => { g.corp.score = score; g.runner.score = score; g.turnNumber = score ? 20 : 1; });
      return asked(s, () => ({ held: heldWorth(s, card, 'runner'), turns: turnsLeft(s) }));
    };
    const early = worth(0), late = worth(6);
    expect(late.turns).toBeLessThan(early.turns);
    expect(late.held).toBeLessThan(early.held);
    expect(worth(6, MARKET).held).toBe(P(K.handFloor));
  });

  it('the click reads the same number: playing it now is worth its price played over its price held', () => {
    const { s, card } = holding(CASTS, 10, g => { g.runner.clicks = 1; });
    asked(s, () => {
      const cost = cardDef(card).cost!;
      const gain = playedWorth(s, card) + P(K.click) + cost - creditsLessCost(s, 'runner', 'runner', cost) - heldWorth(s, card, 'runner');
      expect(gain).toBeGreaterThan(1);
      expect(clickWorth(s, 'runner')).toBeGreaterThanOrEqual(Math.min(P(K.clickWorthCap), gain) - 1e-9);
    });
  });

  it('a card that pays by the click (Telework Contract) and one with no profile keep a share of their worth', () => {
    for (const code of ['30027', '30034']) {
      const { s, card } = holding(code, 10);
      asked(s, () => expect(heldWorth(s, card, 'runner')).toBeCloseTo(Math.max(P(K.handFloor), P(K.soonNow) * playedWorth(s, card))));
    }
  });

  it('a Corp asset that pays by the turn (Nico Campaign) keeps a share of its worth in HQ', () => {
    const s = newGame();
    s.corp.credits = 10;
    const card = createCardInstance(s, '30037');
    expect(cardDef(card).title).toBe('Nico Campaign');
    expect(profileOf('30037')!.every).toBe('turn');
    s.corp.hq = [card];
    inDecision(s, 'corp', () => expect(heldWorth(s, card, 'corp')).toBeCloseTo(Math.max(P(K.handFloor), P(K.soonNow) * playedWorth(s, card))));
  });

  it('turn 11, the last click, 3 credits: Daily Casts goes down rather than waiting behind a click for a credit', () => {
    // Self-play deal 57100308
    const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/held-daily-casts-t11.json', import.meta.url), 'utf8'));
    const move = createAgent('runner', 'normal').chooseAction(s) as { type: string; cardInstanceId?: string };
    expect(move.type).toBe('INSTALL_CARD');
    expect(cardDef(findCardAnywhere(s, move.cardInstanceId!)!).title).toBe('Daily Casts');
  });
});
