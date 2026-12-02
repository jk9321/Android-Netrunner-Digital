import { describe, expect, it } from 'vitest';
import { bestBreakPlan, breakPlans, icePrice } from '../src/ai/runs';
import { asSide } from '../src/ai/pricing';
import { installIceForTest, installProgramForTest, newGame } from './helpers';

const MATRYOSHKA = '33094'; // breaker entry breakMax 0: "X credits, turn 1 hosted copy facedown: Break X subroutines" is a card ability
const ICE_WALL_LIKE = '30074'; // a System Gateway ice

/**
 * ai-set-parhelion: breakPlans skips a breaker whose breaker entry has breakMax 0 (Matryoshka). Before the skip,
 * ceil(n / 0) * 0 made its plan's credits NaN, and every price that compared plans (bestBreakPlan, icePrice, the hold
 * walk, the Runner's walk) read NaN on a board with Matryoshka installed.
 */
describe('a breaker with breakMax 0 (Matryoshka)', () => {
  it('makes no break plan, and the ice price stays a number', () => {
    const s = newGame(3);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.credits = 10;
    const iceId = installIceForTest(s, ICE_WALL_LIKE, 'remote1', true);
    installProgramForTest(s, MATRYOSHKA);
    const ice = s.corp.servers.remote1.ice.find(c => c.instanceId === iceId)!;
    asSide('runner', () => {
      expect(breakPlans(s, ice, 1)).toEqual([]);
      expect(bestBreakPlan(s, ice, 1)).toBeNull();
      const price = icePrice(s, ice);
      expect(Number.isNaN(price.credits)).toBe(false);
      expect(Number.isNaN(price.value)).toBe(false);
    });
  });
});
