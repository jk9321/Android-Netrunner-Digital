import { describe, expect, it } from 'vitest';
import { icePrice } from '../src/ai/iceCosts';
import { bestBreakPlan, breakPlans } from '../src/ai/breakPlans';
import { asSide } from '../src/ai/pricing';
import { installIceForTest, installProgramForTest, newGame } from './helpers';

const MATRYOSHKA = '33094'; // breaker entry breakMax 0: "X credits, turn 1 hosted copy facedown: Break X subroutines" is a card ability
const ICE_WALL_LIKE = '30074'; // a System Gateway ice
const ANY_BREAKER = '33088'; // Nanuq: an AI breaker with a plain breaker entry (2 credits: break up to 2)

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

  // R-D 2d-2 (break plans per breaker in plansAt): beside a breaker that has a plan, every plan for every subroutine
  // count is a finite number, and the best is the other breaker's
  it('leaves every other plan finite, and the best plan is the other breaker\'s', () => {
    const s = newGame(3);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    s.runner.credits = 20;
    const iceId = installIceForTest(s, ICE_WALL_LIKE, 'remote1', true);
    installProgramForTest(s, MATRYOSHKA);
    installProgramForTest(s, ANY_BREAKER);
    const ice = s.corp.servers.remote1.ice.find(c => c.instanceId === iceId)!;
    asSide('runner', () => {
      for (let n = 1; n <= 3; n++) {
        for (const { plan } of breakPlans(s, ice, n)) {
          expect(Number.isFinite(plan.credits), `${plan.breaker.cardCode} ${n}`).toBe(true);
          expect(Number.isFinite(plan.value), `${plan.breaker.cardCode} ${n}`).toBe(true);
        }
        expect(bestBreakPlan(s, ice, n)?.breaker.cardCode).toBe(ANY_BREAKER);
      }
    });
  });
});
