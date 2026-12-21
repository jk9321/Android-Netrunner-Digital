import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef } from '../src/core';
import { iceCost } from '../src/ai/iceCosts';
import { stealOdds } from '../src/ai/effectValues';
import { serverHold } from '../src/ai/corp/hold';
import { inDecision } from './helpers/pricing';
import { installIceForTest, installProgramForTest, newGame, runnerInstall } from './helpers';

const isIcebreaker = (c: CardInstance) => /icebreaker/i.test(cardDef(c).keywords ?? '');
const PALISADE = '30072'; // barrier
const UNITY = '30026'; // decoder: breaks code gates only
const CHROMATOPHORES = '35030'; // host ice gains barrier, code gate and sentry

/** A rezzed Palisade on HQ and a Runner with only a decoder and 10 credits. */
function board(): { s: GameState; ice: string } {
  const s = newGame();
  const ice = installIceForTest(s, PALISADE, 'hq');
  s.corp.servers.hq.ice.find(i => i.instanceId === ice)!.isRezzed = true;
  installProgramForTest(s, UNITY);
  s.runner.credits = 10;
  // Unity is its only breaker: plan.breakerReach prices a breaker it could still find (Marjanah in the starting grip)
  s.runner.grip = s.runner.grip.filter(c => !isIcebreaker(c));
  s.runner.stack = s.runner.stack.filter(c => !isIcebreaker(c));
  return { s, ice };
}
const hqIce = (s: GameState, id: string) => s.corp.servers.hq.ice.find(i => i.instanceId === id)!;

// Rules 2.16.5: abilities can add subtypes; the host ice has them, so a decoder can break a barrier hosting Chromatophores.
describe('Corp AI protection counts subtypes gained from Chromatophores (rules 2.16.5)', () => {
  it('a decoder can get through a barrier hosting Chromatophores, and the steal odds rise', () => {
    const { s, ice } = board();
    expect(iceCost(s, hqIce(s, ice))).toBe(Infinity);
    const before = stealOdds(s, 'hq');
    const [after] = runnerInstall(structuredClone(s), CHROMATOPHORES, ice); // asked boards are frozen (askedFreeze): edit a copy
    expect(iceCost(after, hqIce(after, ice))).toBeLessThan(5);
    expect(stealOdds(after, 'hq')).toBeGreaterThan(before * 5);
  });

  // Rewritten in Step 4 Stage C7 against the hold owner (corp/hold.ts serverHold), which replaced the ranking's outOfReach
  const holds = (s: GameState) => inDecision(s, 'corp', () => serverHold(s, 'hq', { when: 'runnerTurn' }).holds);
  it('the Corp no longer counts the server as holding', () => {
    const { s, ice } = board();
    s.runner.credits = 5;
    expect(holds(s)).toBe(true);
    const [after] = runnerInstall(structuredClone(s), CHROMATOPHORES, ice); // asked boards are frozen (askedFreeze): edit a copy
    expect(holds(after)).toBe(false);
  });

  it('also when the Chromatophores host is still unrezzed', () => {
    const { s, ice } = board();
    hqIce(s, ice).isRezzed = false;
    s.runner.credits = 5;
    s.corp.credits = 10; // the Corp can afford the rez, so the ice counts (Jeff)
    expect(holds(s)).toBe(true);
    const [after] = runnerInstall(structuredClone(s), CHROMATOPHORES, ice); // asked boards are frozen (askedFreeze): edit a copy
    expect(holds(after)).toBe(false);
  });
});
