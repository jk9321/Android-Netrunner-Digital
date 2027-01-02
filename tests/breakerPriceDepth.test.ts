/**
 * ai-breaker-price-depth (brief rev 2 + red team rulings, 2026-11-16): a breaker's played worth is the rig with it less
 * the rig without it (playedWorth, handValues.ts), and the rig walks its hosted breakers through the same branch. Before
 * the fix every other hosted breaker nested one level deeper, R(k) = 1 + 2k R(k-1) rig values for k hosted breakers
 * (1, 3, 13, 79, 633): deal 3061 turn 16 (Madani hosting Echelon and three Mayfly) took minutes for one Corp decision.
 * Now a breaker met while any breaker is priced takes the rule-based worth: 1 + 2k rig values (depth 1).
 * The state is the saved hang state, cut down to k hosted breakers (Devadatta Drone stays hosted: not a breaker).
 * Calls are counted through the module mock, so they include the top-level call these tests make and every nested one
 * from handValues; calls evaluate.ts makes to its own function (tagsWorth's rig values) are not counted.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CardInstance, GameState } from '../src/core';
import { clearHandCaches, playedWorth } from '../src/ai/handValues';
import { HOSTED_BREAKERS, hangState } from '../scripts/breaker-price-depth/time-state-lib';

const calls = { n: 0 };
vi.mock('../src/ai/evaluate', async importOriginal => {
  const orig = await importOriginal<typeof import('../src/ai/evaluate')>();
  return { ...orig, runnerRigValue: (s: GameState) => (calls.n++, orig.runnerRigValue(s)) };
});
const { runnerRigValue, tagsWorth } = await import('../src/ai/evaluate');
const { runSuccess } = await import('../src/ai/effectValues');
const { withPricing } = await import('../src/ai/pricing');

const madani = (s: GameState) => s.runner.rig.hardware.find(c => c.cardCode === '35028')!;
/** A fourth Mayfly in the grip, beside k hosted breakers. */
function gripMayfly(k: number): [GameState, CardInstance] {
  const s = hangState(k);
  const mayfly = { ...structuredClone(madani(hangState(4)).hostedCards!.find(h => h.instanceId === 'inst-92')!), instanceId: 'inst-900' };
  s.runner.grip.push(mayfly);
  return [s, mayfly];
}
function counted<T>(fn: () => T): [T, number] {
  calls.n = 0;
  const v = fn();
  return [v, calls.n];
}

beforeEach(() => clearHandCaches());

describe('a hosted breaker is priced at most one level deep', () => {
  it('one rig value costs 1 + 2k rig values for k hosted breakers (beta: 1, 3, 13, 79, 633)', () => {
    const counts = [0, 1, 2, 3, 4].map(k => (clearHandCaches(), counted(() => runnerRigValue(hangState(k)))[1]));
    expect(counts).toEqual([1, 3, 5, 7, 9]);
  });

  it('with at most one breaker priced this way, the values are beta\'s exactly', () => {
    // Untangle U5 V1-5 (arm Ab) moved both rig values by the same 2.448 (beta: 53.51356564066562, 54.46956564066562): the
    // central agenda count leaves installed ice out, so the rig's access worth rises; the depth bar (their difference, the
    // one hosted breaker's price) and the Mayfly's own worth are unchanged. Zone odds (hiddenPool.ts zoneAgendas): both move
    // by the same -2.340 (HQ and R&D read by the count; were 55.9614473480561, 56.9174473480561); the difference holds.
    // Re-counted run pace: both by the same +1.957 (were 53.62156093137109, 54.57756093137108). The played cards weigh in
    // the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT): both by the same +1.341 (were 55.578325672631436, 56.53432567263144).
    // runSuccess's pass odds on the Runner's own way past (effectValues.ts passOdds on runs.ts runPrices): the run cards'
    // worths read the servers' new odds, and a Mayfly in the rig is now a way past the ice it breaks, so the two move by
    // different amounts (-0.0499, -0.0150; were 56.91964286275811, 57.87564286275811) and the Mayfly's worth rises
    // 0.1157 -> 0.1656. The deck's average prices a breaker by what it adds to the rig: with a Mayfly installed the Unity
    // still in the stack adds less, so the Mayfly's own worth takes that in (0.1656 -> -0.0907). R-476 (the pool's odds for
    // HQ and R&D, hiddenPool.ts zoneAgendaOdds): both by the same +1.273 (were 56.86976786275811, 57.6812700101501); the
    // Mayfly's worth unchanged. Knickknack O'Brian beside an installed Principia no longer pays for the burn the board plan
    // pays (cards/elevation.ts 35033): -0.8266 and -0.7984 (were 58.143067564507135, 58.954569711899126), the Mayfly's worth
    // -0.0907 -> -0.0504: it lowers the average card Knickknack draws, and less of that is charged
    expect(runnerRigValue(hangState(0))).toBe(62.616067788415876);
    clearHandCaches();
    expect(runnerRigValue(hangState(1))).toBe(63.455793935807876);
    clearHandCaches();
    // the one hosted Mayfly's own played worth (a difference of two rig values: under zone odds both moved by the same
    // amount, so it is the same to 1e-12, its last bits a float's)
    const s = hangState(1);
    expect(playedWorth(s, madani(s).hostedCards!.find(h => h.instanceId === 'inst-92')!)).toBeCloseTo(-0.050391218011427, 12);
    clearHandCaches();
    // a Mayfly in the grip, nothing hosted beside it: two rig values, as on beta
    const [g, m] = gripMayfly(0);
    const [w0, n0] = counted(() => playedWorth(g, m));
    expect(n0).toBe(2);
    expect(w0).toBeCloseTo(-0.050391218011427, 12);
  });

  it('a breaker in the grip beside a hosted one prices the rig twice, the hosted one rule-based (beta: 6 calls)', () => {
    const [g, m] = gripMayfly(1);
    const [v, n] = counted(() => playedWorth(g, m));
    expect(n).toBe(2);
    // less than with nothing hosted: once this Mayfly is installed, the hosted one is a second copy that adds no coverage
    expect(v).toBeCloseTo(-0.506391218011423, 10);
    expect(v).toBeLessThan(-0.050391218011427);
  });

  it('two and four hosted breakers: finite, the same on a second call, whatever the host order', () => {
    for (const k of [2, 4]) {
      const first = runnerRigValue(hangState(k));
      expect(Number.isFinite(first)).toBe(true);
      clearHandCaches();
      expect(runnerRigValue(hangState(k))).toBe(first);
      clearHandCaches();
      const reversed = hangState(k);
      madani(reversed).hostedCards!.reverse();
      expect(runnerRigValue(reversed)).toBe(first);
      clearHandCaches();
    }
    // and whatever was asked first: the rig walks Madani (hardware) before Red Team (a resource), so the hosted breakers'
    // rig values ask Red Team's runSuccess with the guard up before the outer rig reads it with the guard down
    // (ai-breaker-guard-key, red team finding 3). The guard is in pricingKey, so the two are kept apart: the same rig
    // value with the resource's chain asked first outside the guard, or first inside it
    for (const k of [2, 4]) {
      clearHandCaches();
      const first = runnerRigValue(hangState(k));
      for (const inside of [false, true]) {
        clearHandCaches();
        const s = hangState(k);
        const ask = () => ['hq', 'rd'].forEach(server => runSuccess(s, server));
        if (inside) withPricing({ pricingBreaker: true }, ask);
        else ask();
        expect(runnerRigValue(s)).toBe(first);
      }
    }
    clearHandCaches();
    // and a breaker added to the host never lowers the rig (beta: the third lowered it, 57.42 -> 56.90)
    const values = [2, 3, 4].map(k => (clearHandCaches(), runnerRigValue(hangState(k))));
    expect(values[1]).toBeGreaterThan(values[0]);
    expect(values[2]).toBeGreaterThan(values[1]);
  });

  it('the hang path: one tag price on the saved state nests 8 rig values a rig value (beta: 2,528)', () => {
    expect(HOSTED_BREAKERS).toHaveLength(4);
    // Until ai-tag-loss-bp, tagsWorth -> tagClock priced the rig and the rig without each of its 3 resources (evaluate.ts,
    // not counted), each of those 4 rig values pricing the 4 hosted breakers at 2 counted rig values each: 32. The clock
    // now prices a resource by its own term (Madani is hardware, so no hosted breaker is priced in there): 0
    const [v, n] = counted(() => tagsWorth(hangState(4), 'corp', 1));
    expect(n).toBe(0);
    expect(Number.isFinite(v)).toBe(true);
    // the depth this file pins, on the same state: one rig value prices the 4 hosted breakers at 2 rig values each
    const [, m] = counted(() => runnerRigValue(hangState(4)));
    expect(m).toBe(1 + 8);
  });
});
