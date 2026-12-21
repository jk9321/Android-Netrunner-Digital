import { describe, expect, it } from 'vitest';
import { GameState, createCardInstance } from '../src/core';
import '../src/ai';
import { bioroidClicks, iceCreditNeed, icePrice } from '../src/ai/iceCosts';
import { payOrTank, tankPrice } from '../src/ai/subroutineCosts';
import { installIceForTest, installProgramForTest, newGame, runIntoFirstIce, startRunnerTurn } from './helpers';

/**
 * R-401 commit 1 (structure, play-identical): icePrice and iceCreditNeed read one owner of the ways to break an ice's
 * subroutines (iceCosts.ts breakWays) and iceCreditNeed and bioroidClicks one count of its run-ending subroutines
 * (runEndingSubs). The golden price table (tests/runsGolden.test.ts) pins every ice against every breaker on its boards;
 * these pin the two board kinds it does not hold, recorded on beta before the fold: a bypass board (Physarum Entangler
 * hosted on the ice, rules 6.5.8a) and a mid-run board (an encounter under way with a subroutine broken, a bioroid broken
 * by the clicks left, rule 6.9.3).
 */
const C = { WHITESPACE: '30074', PHYSARUM: '34082', BRAN: '30039', ANSEL: '30038', NPOT: '35064', CLEAVER: '30006', UNITY: '30026' };
const round = (n: number) => (Number.isFinite(n) ? Math.round(n * 1000) / 1000 : 'BLOCK');
const priced = (s: GameState, id: string) => {
  const ice = Object.values(s.corp.servers).flatMap(v => v.ice).find(c => c.instanceId === id)!;
  const p = icePrice(s, ice);
  return [round(p.credits), round(p.value), round(iceCreditNeed(s, ice))];
};

function bypassBoard(physarum: number, credits: number) {
  const s = newGame(5);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  const ice = installIceForTest(s, C.WHITESPACE, 'hq', true);
  for (let i = 0; i < physarum; i++) {
    const c = createCardInstance(s, C.PHYSARUM);
    c.isRezzed = true;
    c.hostedOnId = ice;
    s.runner.rig.programs.push(c);
  }
  s.runner.credits = credits;
  startRunnerTurn(s);
  return { s, ice };
}

describe('R-401: one owner of the ways past one ice, its two views unchanged', () => {
  it('a bypass board: Physarum on Whitespace, with and without the money', () => {
    const rows = [[1, 5], [1, 1], [0, 5], [2, 5]].map(([n, c]) => {
      const { s, ice } = bypassBoard(n, c);
      return priced(s, ice);
    });
    expect(rows).toEqual(PINS.bypass);
  });

  it('a mid-run board: a bioroid in its encounter, broken by the clicks left, one subroutine already broken', () => {
    const s0 = newGame(5);
    s0.runner.rig = { ...s0.runner.rig, programs: [], hardware: [], resources: [] };
    const bran = installIceForTest(s0, C.BRAN, 'hq', true);
    const npot = installIceForTest(s0, C.NPOT, 'rd', true);
    const ansel = installIceForTest(s0, C.ANSEL, 'archives', true);
    installProgramForTest(s0, C.CLEAVER);
    s0.runner.credits = 6;
    const s = runIntoFirstIce(s0, 'hq');
    const iceOf = (id: string) => Object.values(s.corp.servers).flatMap(v => v.ice).find(c => c.instanceId === id)!;
    const out: unknown[] = [priced(s, bran), priced(s, npot), priced(s, ansel), bioroidClicks(s, [iceOf(bran), iceOf(ansel)])];
    // one subroutine broken already, then the clicks spent
    out.push(round(iceCreditNeed(s, iceOf(bran), [true, false])));
    const poor: GameState = { ...s, runner: { ...s.runner, clicks: 1 } };
    out.push(priced(poor, bran), priced(poor, ansel), bioroidClicks(poor, [iceOf(bran), iceOf(ansel)]));
    expect(s.activeRun?.server).toBe('hq');
    expect(out).toEqual(PINS.midRun);
  });
});

// Recorded on beta 6b4a1d96 before the fold (each row: icePrice credits, value; iceCreditNeed)
const PINS = {
  // Physarum 1 and 5 credits; 1 Physarum and 1 credit; none; 2 Physarum
  bypass: [[2, 0, 2], ['BLOCK', 'BLOCK', 'BLOCK'], ['BLOCK', 'BLOCK', 'BLOCK'], [2, 0, 2]],
  // Brân (the encounter), N-Pot, Ansel; bioroidClicks; Brân with one broken; with 1 click left: Brân, Ansel, bioroidClicks
  midRun: [[0, 3.75, 0], [9, 0, 3], [0, 3.75, 0], 1, 0, [8, 0, 7], ['BLOCK', 'BLOCK', 0], 1],
};

describe('R-401 commit 2: one click-break test for both views (iceCosts.ts breakClicksLeft)', () => {
  // Brân 1.0 (barrier, bioroid, 3 subroutines, 2 of them end the run), no breaker: the click break or nothing
  const bran = (clicks: number, runnerTurn: boolean) => {
    const s = newGame(5);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    const id = installIceForTest(s, C.BRAN, 'hq', true);
    if (runnerTurn) startRunnerTurn(s);
    s.runner.clicks = clicks;
    return { s, id };
  };
  it("the Corp's turn: the Runner's next turn has its clicks, so both views give the click break", () => {
    const { s, id } = bran(0, false);
    expect(s.activePlayer).toBe('corp');
    expect(priced(s, id)).toEqual([0, 3.75, 0]);
  });
  it("the Runner's turn before a run: the run's own click is not a break click (2 run-ending subroutines, 2 clicks: barred)", () => {
    const { s, id } = bran(2, true);
    expect(priced(s, id)).toEqual(['BLOCK', 'BLOCK', 'BLOCK']);
    expect(priced(bran(3, true).s, bran(3, true).id)).toEqual(['BLOCK', 'BLOCK', 0]);
    expect(priced(bran(4, true).s, bran(4, true).id)).toEqual([0, 3.75, 0]);
  });
});

/**
 * A tank whose end comes from the encounter's own tag (rule 9.8.7b, subroutines resolve in order): Lamplighter's first
 * subroutine tags a Runner that can't pay 3, so its "End the run if the Runner is tagged" fires, and the tank is no way
 * past (payOrTank null, the walk's G2 in tests/holdWalk.test.ts). With 3 credits the Runner pays off the tag and gets
 * through; already tagged, the end is the price row's own BLOCK.
 */
describe('R-401: a tank the encounter\'s own tag ends', () => {
  const LAMPLIGHTER = '35080';
  function board(credits: number, tags = 0) {
    const s = newGame(5);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    const id = installIceForTest(s, LAMPLIGHTER, 'hq', true);
    s.runner.credits = credits;
    s.runner.tags = tags;
    startRunnerTurn(s);
    const ice = s.corp.servers.hq.ice.find(c => c.instanceId === id)!;
    return { s, ice };
  }
  const wayPast = (credits: number, tags = 0) => {
    const { s, ice } = board(credits, tags);
    const t = tankPrice(s, ice);
    const way = payOrTank(s, ice, icePrice(s, ice), s.runner.credits, 0);
    return [round(t.credits), round(t.value), way ? round(way.credits) : null];
  };
  it('blocks with 0 or 2 credits (tagged by sub 1, ended by sub 2); passes paying 3; blocks already tagged', () => {
    expect([wayPast(0), wayPast(2)].map(r => r[0])).toEqual(['BLOCK', 'BLOCK']);
    expect([wayPast(0)[2], wayPast(2)[2]]).toEqual([null, null]);
    expect(wayPast(3)[0]).not.toBe('BLOCK');
    expect(wayPast(5, 1)[0]).toBe('BLOCK');
  });
});
