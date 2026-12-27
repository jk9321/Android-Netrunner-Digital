import { describe, expect, it } from 'vitest';
import '../src/ai';
import { breakerOdds } from '../src/ai/effectValues';
import { breakerTypesNow, coverageWorth, oneIceShares, rigCoverage, runnerRigValue } from '../src/ai/evaluate';
import { inDecision, playedWorth } from '../src/ai/handValues';
import { iceFitsRig, rigTypes } from '../src/ai/iceFit';
import { iceTypeCounts } from '../src/ai/iceValues';
import { withPricing } from '../src/ai/pricing';
import { createCardInstance, type CardInstance, type GameState } from '../src/core';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

// A breaker that works on its host ice only (Slap Vandal, "Interface -> 1 credit: Break 1 subroutine on host ice",
// runFacts.breaker.breaksPerEncounter) covers that ice's subtypes, not every subtype everywhere. A real breaker keeps its
// worth for the rest.
const C = { slap: '34026', cleaver: '30006', propeller: '33027', revolver: '33018', palisade: '30072', whitespace: '30074', tatuBola: '34044', sentry: '36059' };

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
    const { covered, shares } = rigCoverage(s, s.runner.rig.programs);
    expect(covered.size).toBe(0);
    expect([...shares.keys()]).toEqual(['barrier']);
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

  it('a fracter adds the rest of the barriers to expect: less than with no Slap Vandal, never nothing, more with a second barrier', () => {
    const left = (ice: string[]) => {
      const s = board(ice);
      const alone = adds(s, C.propeller);
      const killer = adds(s, C.revolver);
      slapOn(s, 'hq');
      expect(oneIceShares(s, s.runner.rig.programs).get('barrier')).toBeCloseTo(1 / iceTypeCounts(s).barrier, 9);
      expect(adds(s, C.revolver)).toBeCloseTo(killer, 9);
      return adds(s, C.propeller) / alone;
    };
    const one = left([C.palisade, C.whitespace]);
    const two = left([C.palisade, C.whitespace, C.tatuBola]);
    expect(one).toBeGreaterThan(0);
    expect(two).toBeGreaterThan(one);
    expect(two).toBeLessThan(1);
  });

  it('in hand, it goes on the ice the rig has no breaker for, whatever server that is on', () => {
    const worth = (ice: string[]) => {
      const s = board(ice);
      installProgramForTest(s, C.propeller);
      expect(breakerTypesNow(s, createCardInstance(structuredClone(s), C.slap))).toEqual(['sentry']);
      return adds(s, C.slap);
    };
    const barrierFirst = worth([C.palisade, C.sentry]);
    expect(barrierFirst).toBeGreaterThan(0);
    expect(worth([C.sentry, C.palisade])).toBeCloseTo(barrierFirst, 9);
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
    expect(inDeck(s, C.cleaver)).toBeLessThan(inDeck(bare, C.cleaver));
    expect(inDeck(s, C.cleaver)).toBeGreaterThan(0);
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
