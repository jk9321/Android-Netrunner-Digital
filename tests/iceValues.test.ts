import { describe, expect, it } from 'vitest';
import { iceStop, iceWorth } from '../src/ai/iceValues';
import { iceCost } from '../src/ai/runs';
import { installIceForTest, installProgramForTest, newGame } from './helpers';
import { tuning } from '../src/ai/synergy';

const PALISADE = '30072'; // barrier, end the run
const CLEAVER = '30006'; // fracter

describe('ice is worth what it costs the Runner to get past (value model step 5)', () => {
  it('a full stop while the Runner has no breaker for it, less once they do', () => {
    let s = newGame();
    installIceForTest(s, PALISADE, 'remote-9');
    const ice = () => s.corp.servers['remote-9'].ice[0];
    expect(iceWorth(s, ice(), 'corp')).toBe(1 + iceStop(s));
    s = structuredClone(s); // asked boards are frozen (askedFreeze): edit a copy
    installProgramForTest(s, CLEAVER);
    expect(iceWorth(s, ice(), 'corp')).toBeCloseTo(1 + iceCost(s, ice()));
    expect(iceWorth(s, ice(), 'corp')).toBeLessThan(1 + iceStop(s));
  });

  it("unrezzed ice counts only while the Corp can pay to rez it, and the Runner guesses", () => {
    const s = newGame();
    installIceForTest(s, PALISADE, 'remote-9', false);
    const ice = s.corp.servers['remote-9'].ice[0];
    // Rez budget: with no credits it counts at the next-turn share while a turn's income covers the rez, else nothing
    s.corp.credits = 0;
    expect(iceWorth(s, ice, 'corp')).toBeCloseTo(1 + 0.3 * iceStop(s));
    // asked boards are frozen (askedFreeze): each edit on a copy
    const costly = structuredClone(s);
    costly.corp.servers['remote-9'].ice[0] = { ...ice, cardCode: '30063' }; // Pharos (7), a costlier ice: out of a turn's reach
    expect(iceWorth(costly, costly.corp.servers['remote-9'].ice[0], 'corp')).toBe(1);
    const rich = structuredClone(s);
    rich.corp.credits = 10;
    const own = rich.corp.servers['remote-9'].ice[0];
    expect(iceWorth(rich, own, 'corp')).toBeCloseTo(1 + 0.6 * iceStop(rich));
    expect(iceWorth(rich, own, 'runner')).toBeCloseTo(1 + iceCost(rich, own));
  });
});

describe('breakers are worth the stops they save (value model step 5b)', () => {
  it('splits 24 across the ice types by the Corp decklist, less late in the game', async () => {
    const { breakerTypeWorth, deckIceShare } = await import('../src/ai/iceValues');
    const s = newGame();
    const share = deckIceShare(s);
    expect(share.barrier + share['code gate'] + share.sentry).toBeCloseTo(1);
    const total = ['barrier', 'code gate', 'sentry'].reduce((n, t) => n + breakerTypeWorth(s, t), 0);
    expect(total).toBeCloseTo(24);
    s.corp.score = 6;
    // Under 4 turns left (iceValues.ts clock): with the measured turns left (plan.measuredTurnsLeft) 4 remain at 6 points
    const late = () => ['barrier', 'code gate', 'sentry'].reduce((n, t) => n + breakerTypeWorth(s, t), 0);
    expect(late()).toBeCloseTo(24);
    tuning.plan.measuredTurnsLeft = false;
    try {
      expect(late()).toBeCloseTo(12);
    } finally {
      tuning.plan.measuredTurnsLeft = true;
    }
  });
});
