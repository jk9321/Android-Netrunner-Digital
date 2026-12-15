import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import '../src/ai'; // the AI entry: corpAI.ts fills the Corp ports as it loads
import { corpCardValue } from '../src/ai/evaluate';
import { rootSlot, tollWorth } from '../src/ai/effectValues';
import { inDecision } from '../src/ai/handValues';
import { trashNetNoPurse } from '../src/ai/runs';
import { clickRate } from '../src/ai/valueModel';
import { plan, withPricing } from '../src/ai/pricing';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

/**
 * Tracker F270 (R-324 trial: the toll on a root card priced as paid on every run): plan.tollStops prices a root card's run
 * toll at effectValues.ts tollWorth, the cheaper of the toll the Runner can pay (its choice of the alternatives, CR 1.16.11b)
 * and the access it gives up, with neither payable the access kept. Manegarm Skunkworks (end the run unless 2 clicks or 5
 * credits), Cayambe Grid (2 credits for each advanced ice protecting its server), Cold Site Server (a click and a credit
 * for each counter, an additional cost to run its server).
 */
const off = <T>(f: () => T): T => withPricing({ plan: { ...plan(), tollStops: false } }, f);
const worth = (s: GameState, id: string) => inDecision(s, 'corp', () => corpCardValue(s.corp.servers[serverOf(s, id)].root.find(c => c.instanceId === id)!, s, 'corp'));
const serverOf = (s: GameState, id: string) => Object.values(s.corp.servers).find(v => v.root.some(c => c.instanceId === id))!.id;
function board(clicks: number, credits: number): GameState {
  const s = newGame();
  startRunnerTurn(s);
  s.runner.clicks = clicks;
  s.runner.credits = credits;
  return s;
}

describe('F270: a root card\'s run toll is the cheaper of the toll the Runner can pay and the access it gives up (plan.tollStops)', () => {
  it('Manegarm on R&D (the R-324 board shape): the toll by clicks is cheaper than an R&D access, so the worth is today\'s', () => {
    const s = board(4, 7);
    installIceForTest(s, '35041', 'rd');
    const id = installCorpForTest(s, '30042', 'rd', true);
    expect(worth(s, id)).toBeCloseTo(off(() => worth(s, id)), 9);
  });

  it('Manegarm over Nico Campaign: the access given up is the Runner\'s own trash net (runs.ts trashNetNoPurse)', () => {
    const at = (credits: number) => {
      const s = board(4, credits);
      const nico = installCorpForTest(s, '30037', 'remote-1', true);
      const card = s.corp.servers['remote-1'].root.find(c => c.instanceId === nico)!;
      card.tokens.credit = 9; // loaded as rezzed (its rez trigger)
      const id = installCorpForTest(s, '30042', 'remote-1', true);
      const slot = inDecision(s, 'corp', () => rootSlot(s, s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!))!;
      const trash = inDecision(s, 'corp', () => trashNetNoPurse(s, card, 'remote-1', s.runner.grip.length));
      return { access: slot.access, trash, toll: inDecision(s, 'corp', () => tollWorth(s, slot, { clicks: 2, credits: 5 })), on: worth(s, id), off: off(() => worth(s, id)) };
    };
    const rich = at(30);
    expect(rich.access).toBe(0); // no agenda in the root
    expect(rich.trash).toBeGreaterThan(0);
    expect(rich.toll).toBeCloseTo(Math.min(2 * clickRate(), 5, rich.trash), 9);
    expect(rich.on).toBeLessThanOrEqual(rich.off);
    const broke = at(1); // can't pay Nico Campaign's trash cost of 2: nothing to run there for
    expect(broke.trash).toBe(0);
    expect(broke.toll).toBe(0);
    expect(broke.on).toBeLessThan(broke.off);
  });

  it('a toll the Runner cannot pay ends the run there: the toll is the access (5 credits against its 2)', () => {
    const s = board(4, 2);
    installIceForTest(s, '35041', 'rd');
    const id = installCorpForTest(s, '30042', 'rd', true);
    const slot = inDecision(s, 'corp', () => rootSlot(s, s.corp.servers.rd.root.find(c => c.instanceId === id)!))!;
    expect(inDecision(s, 'corp', () => tollWorth(s, slot, { credits: 5 }))).toBeCloseTo(slot.access, 9);
    expect(inDecision(s, 'corp', () => tollWorth(s, slot, { credits: 2 }))).toBeLessThan(slot.access);
  });

  it('the Runner view reads a root asset only once rezzed (rule 10.2.2a); the Corp knows its facedown asset', () => {
    const s = board(4, 30);
    installCorpForTest(s, '30037', 'remote-1', false); // Nico Campaign, facedown
    const id = installCorpForTest(s, '30042', 'remote-1', true);
    const slot = inDecision(s, 'corp', () => rootSlot(s, s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!))!;
    const rezzed = structuredClone(s); // RULE-NO-MUTATE-AFTER-LEGALITY: the reads below cache legality on s
    rezzed.corp.servers['remote-1'].root[0].isRezzed = true;
    const view = (b: GameState, v: 'corp' | 'runner') => inDecision(b, v, () => tollWorth(b, slot, { clicks: 2, credits: 5 }, v));
    expect(view(s, 'corp')).toBeGreaterThan(0);
    expect(view(s, 'runner')).toBe(0);
    expect(view(rezzed, 'runner')).toBeGreaterThan(0);
    expect(view(rezzed, 'runner')).toBeCloseTo(view(rezzed, 'corp'), 9);
  });

  it('Cayambe Grid reads the advanced ice on its server (off: one flat guess)', () => {
    const at = (advanced: number) => {
      const s = board(4, 9);
      installIceForTest(s, '30072', 'rd');
      installIceForTest(s, '35041', 'rd');
      s.corp.servers.rd.ice.slice(0, advanced).forEach(c => (c.advancementCounters = 1));
      const id = installCorpForTest(s, '26127', 'rd', true);
      return [worth(s, id), off(() => worth(s, id))];
    };
    const [one, oneOff] = at(0); // the counter it places as the Corp's turn begins: one advanced ice
    const [two, twoOff] = at(2);
    expect(two).toBeGreaterThan(one);
    expect(oneOff).toBe(twoOff);
  });

  it('Cold Site Server: a Runner with no credit makes no run there, the toll is the access', () => {
    const s = board(4, 0);
    const id = installCorpForTest(s, '26038', 'rd', true);
    const slot = inDecision(s, 'corp', () => rootSlot(s, s.corp.servers.rd.root.find(c => c.instanceId === id)!))!;
    expect(inDecision(s, 'corp', () => tollWorth(s, slot, { clicks: 1, credits: 1, both: true }))).toBeCloseTo(slot.access, 9);
  });
});
