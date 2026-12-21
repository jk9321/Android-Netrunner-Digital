import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import '../src/ai/corpAI';
import { corpEffect } from '../src/ai/effectValues';
import { countersPlacedWorth, keptCountersWorth } from '../src/ai/placedCounters';
import { corpBoardValue } from '../src/ai/evaluate';
import { countersOneUsePlaces } from '../src/ai/cards';
import { cardRate } from '../src/ai/valueModel';
import { inDecision } from './helpers/pricing';
import { installCorpForTest, newGame } from './helpers';

// An installed card that places advancement counters (its placesCounters fact) keeps their worth at their best place
// (placedCounters.ts keptCountersWorth -> countersPlacedWorth), read once on the decision's root board.
const ORBITAL = '30068'; // agenda 4/2
const HEDGE_FUND = '30075';
const MOON_POOL = '33042';
const PLACERS = ['33042', '33056', '36055', '34120']; // Moon Pool, Vladisibirsk City Grid, Hype Machine, The Holo Man

function board(hq: string, rd = HEDGE_FUND): GameState {
  const s = newGame(5);
  s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: hq }));
  s.corp.rd = s.corp.rd.map(c => ({ ...c, cardCode: rd }));
  return s;
}

describe('R-406: placesCounters keeps read the counters at their best place', () => {
  it('Moon Pool rezzed (Corp view): its card rate plus the counters placed; an agenda in HQ raises it', () => {
    const none = board(HEDGE_FUND);
    const some = board(ORBITAL);
    const keep = (s: GameState) => inDecision(s, 'corp', () => corpEffect(s, MOON_POOL, true)!.keep);
    const counters = inDecision(some, 'corp', () => countersPlacedWorth(some, 2, 'corp'));
    expect(counters).toBeGreaterThan(1);
    expect(keep(some)).toBeCloseTo(Math.max(0.3, inDecision(some, 'corp', () => cardRate(some, 'corp', 'now')) + counters), 6);
    expect(keep(some)).toBeGreaterThan(keep(none));
  });

  it('each placer reads the counters its fact places, in the frame side\'s view', () => {
    const s = board(ORBITAL);
    installCorpForTest(s, ORBITAL, 'remote-1');
    for (const code of PLACERS)
      for (const side of ['corp', 'runner'] as const) {
        const n = countersOneUsePlaces(code, s);
        expect(n, code).toBeGreaterThan(0);
        expect(inDecision(s, side, () => keptCountersWorth(s, code)), `${code} ${side}`).toBeCloseTo(inDecision(s, side, () => countersPlacedWorth(s, n, side)), 6);
      }
  });

  it("a board the decision prices reads the root's counters (one read per decision)", () => {
    const root = board(ORBITAL);
    const leaf = structuredClone(root);
    leaf.corp.hq = leaf.corp.hq.map(c => ({ ...c, cardCode: HEDGE_FUND }));
    const atRoot = inDecision(root, 'corp', () => countersPlacedWorth(root, 2, 'corp'));
    expect(atRoot).toBeGreaterThan(0);
    expect(inDecision(root, 'corp', () => keptCountersWorth(leaf, MOON_POOL))).toBeCloseTo(atRoot, 6);
  });

  it("the Runner's facedown-card odds price a pool of placers with no agenda without pricing themselves again", () => {
    // Moon Pool's keep (in the pool's mean keep) reads the counters on a facedown root, whose step reads the pool's agendas
    // (hiddenPool.ts poolAgendaMean: no keep read), so the pool average ends
    const s = board(MOON_POOL, MOON_POOL);
    installCorpForTest(s, MOON_POOL, 'remote-1');
    expect(Number.isFinite(inDecision(s, 'runner', () => corpBoardValue(s, 'runner')))).toBe(true);
  });
});
