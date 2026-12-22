import { describe, expect, it } from 'vitest';
import '../src/ai';
import { breakerOdds } from '../src/ai/effectValues';
import { breakerTypesNow, coverageWorth, oneIceShares, rigCoverage, runnerRigValue } from '../src/ai/evaluate';
import { inDecision, playedWorth } from '../src/ai/handValues';
import { iceFitsRig, rigTypes } from '../src/ai/iceFit';
import { withPricing } from '../src/ai/pricing';
import { createCardInstance, type CardInstance, type GameState } from '../src/core';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

// A breaker that works on its host ice only (Slap Vandal, "Interface -> 1 credit: Break 1 subroutine on host ice",
// runFacts.breaker.breaksPerEncounter) covers that ice's subtypes, not every subtype everywhere. A real breaker keeps its
// worth for the rest.
const C = { slap: '34026', propeller: '33027', revolver: '33018', palisade: '30072', whitespace: '30074', tatuBola: '34044' };

/** Ice on HQ, R&D, Archives in the order given (`up`: rezzed), the Runner's turn with 12 credits. */
function board(ice: string[], up = true): GameState {
  const s = newGame(7);
  startRunnerTurn(s);
  ice.forEach((code, i) => installIceForTest(s, code, ['hq', 'rd', 'archives'][i]));
  for (const id of ['hq', 'rd', 'archives']) for (const c of s.corp.servers[id].ice) c.isRezzed = up;
  s.runner.credits = 12;
  return s;
}
function slapOn(s: GameState, server: string): CardInstance {
  const id = installProgramForTest(s, C.slap);
  const card = s.runner.rig.programs.find(c => c.instanceId === id)!;
  card.hostedOnId = s.corp.servers[server].ice[0].instanceId;
  return card;
}
/** What installing `code` adds to the rig's coverage. */
const adds = (board0: GameState, code: string) => {
  const s = structuredClone(board0);
  const card = createCardInstance(s, code);
  return inDecision(s, 'runner', () => coverageWorth(s, [...s.runner.rig.programs, card]) - coverageWorth(s, s.runner.rig.programs));
};

describe('a one-ice breaker covers its host ice only', () => {
  it('covers its host\'s subtypes while the host is rezzed, none on facedown ice', () => {
    const s = board([C.palisade, C.whitespace]);
    const slap = slapOn(s, 'hq');
    expect(breakerTypesNow(s, slap)).toEqual(['barrier']);
    expect([...rigCoverage(s, s.runner.rig.programs).covered]).toEqual(['barrier']);
    const down = board([C.palisade, C.whitespace], false);
    expect(breakerTypesNow(down, slapOn(down, 'hq'))).toEqual([]);
    expect(runnerRigValue(down)).toBeLessThan(runnerRigValue(s));
  });

  it('not yet installed: one rezzed ice\'s subtypes, the next one once that ice hosts a copy; none with no rezzed ice', () => {
    const s = board([C.palisade, C.whitespace]);
    expect(breakerTypesNow(s, createCardInstance(s, C.slap))).toEqual(['barrier']);
    slapOn(s, 'hq');
    expect(breakerTypesNow(s, createCardInstance(s, C.slap))).toEqual(['code gate']);
    const down = board([C.palisade], false);
    expect(breakerTypesNow(down, createCardInstance(down, C.slap))).toEqual([]);
  });

  it('on one of two rezzed barriers a fracter still adds half its coverage; on the only one, none', () => {
    const two = board([C.palisade, C.whitespace, C.tatuBola]);
    const alone = adds(two, C.propeller);
    slapOn(two, 'hq');
    expect(oneIceShares(two, two.runner.rig.programs).get('barrier')).toBe(0.5);
    expect(adds(two, C.propeller)).toBeCloseTo(alone / 2, 6);
    const one = board([C.palisade, C.whitespace]);
    const killer = adds(one, C.revolver);
    slapOn(one, 'hq');
    expect(adds(one, C.propeller)).toBe(0);
    expect(killer).toBeGreaterThan(0);
    expect(adds(one, C.revolver)).toBe(killer);
  });

  it('the deck average reads the same share', () => {
    const inDeck = (board0: GameState, code: string) => {
      const s = structuredClone(board0);
      const card = createCardInstance(s, code);
      return inDecision(s, 'runner', () => withPricing({ averaging: true }, () => playedWorth(s, card)));
    };
    const bare = board([C.palisade, C.whitespace, C.tatuBola]);
    const s = board([C.palisade, C.whitespace, C.tatuBola]);
    slapOn(s, 'hq');
    expect(inDeck(s, C.propeller)).toBeLessThan(inDeck(bare, C.propeller));
    expect(inDeck(s, C.propeller)).toBeGreaterThan(0);
    expect(inDeck(s, C.revolver)).toBeCloseTo(inDeck(bare, C.revolver), 6);
  });

  it('the Corp\'s reads: it covers its host in a line, and no ice still to be installed', () => {
    const s = board([C.palisade, C.tatuBola]);
    slapOn(s, 'hq');
    const covers = (id: string) => inDecision(s, 'corp', () => breakerOdds(s, s.corp.servers[id].ice).rig);
    expect(covers('hq')).toBe(true);
    expect(covers('rd')).toBe(false);
    expect(rigTypes(s)).toEqual(new Set());
    expect(iceFitsRig(s, createCardInstance(s, C.tatuBola), null)).toBe(true);
  });
});
