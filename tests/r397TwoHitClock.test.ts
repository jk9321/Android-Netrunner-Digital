/**
 * R-397: the damage clock counts two drawn hits together and the Runner's pay-off of the ones it can stop.
 * damageClock flatlineOdds: the biggest drawn hit as likely as the hand holds one threat, the two biggest together as
 * likely as it holds two (handThreatCounts, hiddenPool foundAtMost); a hit with unlessPays lands only when the Runner's credits
 * can't stop it (payOff, the one pay-off rule, certainHit's too). Count: r-d/r397/report.md (two Measured Responses
 * flatlined 9 of 26 Runners at grip 4-7 under 8 credits; the clock read 0.060; 0 of 32 with 8 credits).
 * The board: seed 3001 (Pork Chops v Dashing Mad, g3 deals), the Runner's last board of turn 14 (grip 5, 3 credits, one
 * Measured Response the Runner surely knows of in HQ; the Corp drew the second and played both).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import type { GameState } from '../src/core';
import { certainHit, damageThreat, flatlineOdds, handThreatCounts, handThreatOdds, lifeGrip, payOff } from '../src/ai/damageClock';
import { foundAtMost, noneFound } from '../src/ai/hiddenPool';
import { inDecision } from '../src/ai/handValues';
import { asSide, modelling, P } from '../src/ai/pricing';
import { K, OWN_TABLES, PLAY_TABLES, tableValues } from '../src/ai/params';

const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r397/seed3001-t14-runner.json', import.meta.url), 'utf8'));
const lands = (grip: number, hit: number, burst: number) => (burst > 0 ? 1 / (1 + Math.exp((grip - hit + 0.5 - burst) / P(K.clockSpread))) : 0);
const MR = '35078', CLEARINGHOUSE = '30061', ANGELIQUE = '34063';

describe('R-397: two drawn hits and the pay-off in the damage clock', () => {
  it('foundAtMost: j = 0 is noneFound; the hypergeometric at most one', () => {
    expect(foundAtMost(30, 4.5, 6, 0)).toBe(noneFound(30, 4.5, 6));
    // 10 cards, 3 marked, 4 drawn: (C(7,4) + 3 C(7,3)) / C(10,4) = (35 + 105) / 210
    expect(foundAtMost(10, 3, 4, 1)).toBeCloseTo(140 / 210, 12);
    expect(foundAtMost(10, 3, 4, 3)).toBeCloseTo(1, 12);
  });

  it('payOff: biggest payable first from what is left; certainHit reads it', () => {
    expect(payOff([{ damage: 4, pays: 8 }, { damage: 4, pays: 8 }], 8)).toEqual({ hit: 4, left: 0, core: 0 });
    expect(payOff([{ damage: 4, pays: 8 }, { damage: 4, pays: 8 }], 16)).toEqual({ hit: 0, left: 0, core: 0 });
    expect(payOff([{ damage: 3 }], 20)).toEqual({ hit: 3, left: 20, core: 0 });
  });

  for (const side of ['runner', 'corp'] as const)
    it(`seed 3001 T14: the second Measured Response is read (${side} frame)`, () => {
      const s = board();
      inDecision(s, side, () => {
        const grip = lifeGrip(s);
        const { top } = damageThreat(s, true);
        expect(top.map(h => [h.damage, h.pays])).toEqual([[4, 8], [4, 8]]); // two Measured Responses live
        const held = handThreatCounts(s, true);
        expect(held.one).toBe(handThreatOdds(s, true));
        expect(held.two).toBeGreaterThan(0);
        const hit = certainHit(s, s.runner.credits).hit;
        expect(hit).toBe(0); // the known copy needs its threat level and run: not certain on this board
        const single = P(K.clockLands) * held.one * lands(grip, hit, 4); // beta's read: the biggest hit only
        const now = flatlineOdds(s, grip, true);
        expect(now).toBeCloseTo(P(K.clockLands) * (held.one * lands(grip, hit, 4) + held.two * (lands(grip, hit, 8) - lands(grip, hit, 4))), 12);
        expect(now).toBeGreaterThan(single);
        // 8 credits stop one: the pair lands as one Measured Response, one alone not at all
        const paid = flatlineOdds(s, grip, true, { credits: 8 });
        expect(paid).toBeCloseTo(P(K.clockLands) * held.two * lands(grip, hit, 4), 12);
        expect(paid).toBeLessThan(single);
      });
    });

  it('one Measured Response live and 8 credits: it is paid off; only the 1-damage card beside it can land', () => {
    const s = board();
    // The other copies out of the deck (trashed faceup): one live copy
    const mrs = [...s.corp.hq, ...s.corp.rd].filter(c => c.cardCode === MR);
    for (const c of mrs.slice(1)) {
      s.corp.hq = s.corp.hq.filter(x => x !== c);
      s.corp.rd = s.corp.rd.filter(x => x !== c);
      s.corp.archives.faceUp.push(c);
    }
    // The 1-damage card: Angelique Garza Correa (from HQ, threat 3) in the seat of Clearinghouse, whose damage "when
    // your turn begins" can't come from HQ on the turn ahead (answers.ts turnStartDamage)
    s.corp.rd.find(c => c.cardCode === CLEARINGHOUSE)!.cardCode = ANGELIQUE;
    inDecision(s, 'runner', () => {
      expect(damageThreat(s, true).top).toEqual([{ damage: 4, pays: 8 }, { damage: 1 }]);
      const grip = lifeGrip(s);
      const held = handThreatCounts(s, true);
      // The Measured Response alone: paid (0); with the 1-damage card: 1 lands
      expect(flatlineOdds(s, grip, true, { credits: 8 })).toBeCloseTo(P(K.clockLands) * held.two * lands(grip, 0, 1), 12);
      expect(flatlineOdds(s, grip, true, { credits: 8 })).toBeLessThan(flatlineOdds(s, grip, true, { credits: 0 }));
    });
  });

  it("the Runner's own decision reads its own Corp's-turn numbers; the Corp's model of it and the other frame keep the shared ones", () => {
    const s = board();
    const own = tableValues(OWN_TABLES.runner), model = tableValues(PLAY_TABLES.runner);
    expect(own.clockLands).not.toBe(model.clockLands);
    const read = () => [P(K.clockLands), P(K.clockSpread), P(K.flatlineLands), P(K.flatlineSpread)];
    const old = [model.clockLands, model.clockSpread, model.flatlineLands, model.flatlineSpread];
    expect(asSide('runner', read)).toEqual([own.clockLands, own.clockSpread, ...old.slice(2)]);
    expect(asSide('corp', () => modelling('runner', read))).toEqual(old);
    // The money that pays the hits off still takes the risk away
    const grip = lifeGrip(s);
    asSide('runner', () => {
      expect(flatlineOdds(s, grip, true)).toBeGreaterThan(0);
      expect(flatlineOdds(s, grip, true, { credits: 16 })).toBeLessThan(flatlineOdds(s, grip, true) / 10);
    });
  });
});
