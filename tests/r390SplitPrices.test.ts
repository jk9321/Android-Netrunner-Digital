import { describe, expect, it } from 'vitest';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports (the Corp view's credit need reads the keep)
import { knownSubroutineCost, trashedCardCost } from '../src/ai/runs';
import { P, asSide, withPricing } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { inDecision } from '../src/ai/handValues';
import { cardRate, creditsLessCost } from '../src/ai/valueModel';
import { installProgramForTest, newGame } from './helpers';
import { createCardInstance } from '../src/core/engine/gameState';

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
    it(`${side}'s frame: the draw rows read the deck average once per decision, on the decision's own board`, () => {
      asSide(side, () => inDecision(s, side, () => {
        const walked = { ...s, corp: { ...s.corp, credits: s.corp.credits + 7 } };
        expect(cardRate(walked, 'corp', 'now')).not.toBe(cardRate(s, 'corp', 'now'));
        expect(knownSubroutineCost(walked, 'You may draw 1 card.')).toBe(cardRate(s, 'corp', 'now'));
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

/**
 * R-390 S7a (R-D ruling 2026-12-19): trashType prices the card lost over the cards the effect can hit (trashHits), not the
 * rig's dearest card; with none it can hit, install()'s price (K.subInstall), as with an empty zone before.
 */
describe('R-390 S7a: trashType reads the proxy over the cards the effect can hit', () => {
  const CARMEN = '30015'; // a killer, install cost 5
  const TELEWORK = '30027'; // a resource, install cost 1
  const s = newGame();
  installProgramForTest(s, CARMEN);
  const telework = createCardInstance(s, TELEWORK);
  s.runner.rig.resources.push(telework);

  it('a resource trash prices the resource, not the breaker', () => {
    inDecision(s, 'runner', () => {
      const resource = trashedCardCost(s, 'resource');
      expect(resource).toBeLessThan(trashedCardCost(s));
      expect(knownSubroutineCost(s, 'Trash 1 installed resource.')).toBe(resource);
      expect(knownSubroutineCost(s, 'Trash 1 installed program.')).toBe(trashedCardCost(s, 'program'));
      expect(knownSubroutineCost(s, 'Trash 1 installed resource or piece of hardware.')).toBe(resource);
    });
  });

  it('a program trash that spares breakers has no card to hit: the install price', () => {
    inDecision(s, 'runner', () => {
      expect(trashedCardCost(s, 'nonBreakerProgram')).toBe(0);
      expect(knownSubroutineCost(s, 'Trash 1 installed program that is not a decoder, fracter, or killer.')).toBe(P(K.subInstall));
      expect(knownSubroutineCost(s, 'Trash 1 installed piece of hardware.')).toBe(P(K.subInstall));
    });
  });
});
