import { describe, expect, it } from 'vitest';
import '../src/ai'; // the AI entry: corpAI.ts fills the Corp ports (the Corp view's credit need reads the keep)
import { knownSubroutineCost } from '../src/ai/runs';
import { P, asSide, withPricing } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { inDecision } from '../src/ai/handValues';
import { cardRate, creditsLessCost } from '../src/ai/valueModel';
import { newGame } from './helpers';

/**
 * R-390 S12 (R-D ruling 2026-12-19): a subroutine's Corp gain is priced at the credit's owner (creditsLessCost, V1) and its
 * Corp draw at the card's (cardRate, V4) as the deciding side prices them; inside an open hold count and the tag clock the
 * rows read their flats (the keep's own hold count is not asked there, F110 part C's shape).
 */
describe('R-390 S12: the Corp gain and draw subroutine rows read their owners outside the hold count', () => {
  const s = newGame();
  for (const side of ['runner', 'corp'] as const) {
    it(`${side}'s frame: "Gain 1 credit." is creditsLessCost, "You may draw 1 card." is cardRate`, () => {
      asSide(side, () => inDecision(s, side, () => {
        const gain = knownSubroutineCost(s, 'Gain 1 credit.')!;
        expect(gain).toBeCloseTo(-creditsLessCost(s, 'corp', side, -1), 9);
        expect(gain).not.toBeCloseTo(P(K.subGain1), 2);
        expect(knownSubroutineCost(s, 'Gain 2 [credit].')).toBeCloseTo(-creditsLessCost(s, 'corp', side, -2), 9);
        expect(knownSubroutineCost(s, 'You may draw 1 card.')).toBeCloseTo(cardRate(s, 'corp', 'now'), 9);
        expect(knownSubroutineCost(s, 'You may draw 2 cards.')).toBeCloseTo(2 * cardRate(s, 'corp', 'now'), 9);
      }));
    });
    it(`${side}'s frame: inside the hold count and the tag clock the rows are the flats`, () => {
      for (const frame of [{ countingHold: true }, { pricingTagLoss: true }]) {
        asSide(side, () => inDecision(s, side, () => withPricing(frame, () => {
          expect(knownSubroutineCost(s, 'Gain 1 credit.')).toBe(P(K.subGain1));
          expect(knownSubroutineCost(s, 'Gain 2 [credit].')).toBe(2 * P(K.subGainN));
          expect(knownSubroutineCost(s, 'Gain 1 [credit]. You may draw 1 card.')).toBe(P(K.subGain1Draw));
          expect(knownSubroutineCost(s, 'You may draw 1 card.')).toBe(P(K.subDraw));
          expect(knownSubroutineCost(s, 'You may draw 2 cards.')).toBe(0.8);
        })));
      }
    });
  }
});
