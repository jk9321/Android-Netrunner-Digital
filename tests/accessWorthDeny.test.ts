import { describe, expect, it } from 'vitest';
import { accessWorth, agendaOdds } from '../src/ai/effectValues';
import { serverDeny } from '../src/ai/accessPrices';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { pointGain, progress } from '../src/ai/valueModel';
import { newGame, startRunnerTurn } from './helpers';

// A card that gives the Runner one more access (Docklands Pass, Conduit, The Twinning) is priced on what a steal is worth in a
// run: the Runner's points and a central's share of the points the Corp is denied (accessPrices.ts serverDeny).
describe("one more access, as the Runner's cards price it", () => {
  const board = () => {
    const s = newGame(3);
    startRunnerTurn(s);
    return s;
  };

  it('counts what the steal denies the Corp, at the share a run on a central reads', () => {
    const s = board();
    asSide('runner', () =>
      inDecision(s, 'runner', () => {
        const { odds, points } = agendaOdds(s, 'runner');
        const steal = pointGain(progress(s, 'runner'), points) + serverDeny(s, 'rd') * pointGain(progress(s, 'corp'), points);
        expect(accessWorth(s, 'any')).toBeCloseTo(odds * steal, 9);
        expect(serverDeny(s, 'hq')).toBe(serverDeny(s, 'rd'));
      }),
    );
  });

  it("leaves the Corp's own view of an access at the Runner's points", () => {
    const s = board();
    asSide('corp', () =>
      inDecision(s, 'corp', () => {
        const { odds, points } = agendaOdds(s, 'corp');
        expect(accessWorth(s, 'any', 'corp')).toBeCloseTo(odds * pointGain(progress(s, 'runner'), points), 9);
      }),
    );
  });
});
