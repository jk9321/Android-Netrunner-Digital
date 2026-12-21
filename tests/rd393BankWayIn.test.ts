/**
 * R-393 (split-valuation rows; R-D 2026-12-19): on the Runner's own turn a way in it can't pay from its bank is no way in.
 * runRestWorth priced the ice ahead on the credit slide (spendCost), which goes cheap past the bank, so a broke Runner
 * read a run as worth more than a rich one; creditsAhead read the approach toll with unlimited credits. Both now pay the
 * rezzed ice, then the toll from what is left, out of runBudget, or the way in is closed.
 * Rules (Comprehensive Rules v26.03): 1.16.1 (a cost that can't be paid in full is not paid), 6.9.4g (approach tolls),
 * 6.5.8 (breaking), 7.4.1 (breach).
 */
import { describe, expect, it } from 'vitest';
import { executeAction } from '../src/core';
import type { GameState } from '../src/core';
import { inDecision } from '../src/ai/handValues';
import { runRestWorth } from '../src/ai/runs';
import { creditsAhead } from '../src/ai/iceCosts';
import { BLOCK } from '../src/ai/subroutineCosts';
import { installCorpForTest, installForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

const PALISADE = '30072';
const CLEAVER = '30006';
const MANEGARM = '30042';
const ANEMONE = '33043';
const CARMEN = '30015';

/** The gameplan builder's gate board (tests/gateOwner.test.ts on ai-corp-gate-owner): Cleaver v rezzed Palisades on remote-1, a facedown agenda. */
function board(palisades: number, bank: number, manegarm = false): GameState {
  const s = structuredClone(newGame(1));
  installProgramForTest(s, CLEAVER);
  for (let i = 0; i < palisades; i++) installIceForTest(s, PALISADE, 'remote-1', true);
  installForTest(s, 'agenda', 'remote-1');
  if (manegarm) installCorpForTest(s, MANEGARM, 'remote-1', true);
  s.runner.credits = bank;
  return s;
}

function runOn(s: GameState, clicks?: number): GameState {
  const r = structuredClone(s);
  startRunnerTurn(r);
  if (clicks !== undefined) r.runner.clicks = clicks;
  return executeAction(r, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-1' });
}

const restWorth = (run: GameState): number => inDecision(run, 'runner', () => runRestWorth(run));

describe('R-393: no way in priced past the bank', () => {
  for (const n of [1, 2, 3])
    it(`${n} Palisade(s): the run's worth never falls as the bank grows (0..20), and a bank that can't pay reads 0`, () => {
      const worths = Array.from({ length: 21 }, (_, bank) => restWorth(runOn(board(n, bank))));
      for (let bank = 1; bank <= 20; bank++) expect(worths[bank], `bank ${bank}`).toBeGreaterThanOrEqual(worths[bank - 1] - 1e-9);
      expect(worths[0]).toBe(0);
      // Before the fix one Palisade read 5.36 at bank 0 and 3.12 at bank 3; three Palisades are not worth running at any bank
      if (n < 3) expect(worths[20]).toBeGreaterThan(0);
    });

  it('an ice the Runner can let through is a way in at bank 0, though its break is priced dearer than the bank (R-D review condition)', () => {
    // Anemone ("Do 1 net damage", a sentry) against Carmen (1 credit a break): the price picks the break; with 0 credits
    // the Runner lets the subroutine through instead, 1 card of a grip of 5
    const anemone = (bank: number): GameState => {
      const s = structuredClone(newGame(1));
      installProgramForTest(s, CARMEN);
      installIceForTest(s, ANEMONE, 'remote-1', true);
      installForTest(s, 'agenda', 'remote-1');
      s.runner.credits = bank;
      return s;
    };
    const worths = Array.from({ length: 11 }, (_, bank) => restWorth(runOn(anemone(bank))));
    expect(worths[0]).toBeGreaterThan(0);
    for (let bank = 1; bank <= 10; bank++) expect(worths[bank], `bank ${bank}`).toBeGreaterThanOrEqual(worths[bank - 1] - 1e-9);
  });

  it("Manegarm Skunkworks' toll: with no 2 clicks to spare, a bank short of the ice and the 5 closes the way in", () => {
    // After the run's own click the Runner has 1 click: the toll is 5 credits or nothing
    const enough = runOn(board(1, 20, true), 2);
    const short = runOn(board(1, 5, true), 2);
    expect(restWorth(enough)).toBeGreaterThan(0);
    expect(restWorth(short)).toBe(0);
  });

  it('creditsAhead: a toll the Runner can pay neither way blocks; one it can pay adds its credits', () => {
    const rich = runOn(board(1, 20, true), 2);
    const broke = runOn(board(1, 3, true), 2);
    expect(rich.activeRun?.icePosition).not.toBeNull(); // the run starts outside the Palisade
    const ice = inDecision(rich, 'runner', () => creditsAhead(runOn(board(1, 20), 2)));
    expect(inDecision(rich, 'runner', () => creditsAhead(rich))).toBe(ice + 5);
    expect(inDecision(broke, 'runner', () => creditsAhead(broke))).toBe(BLOCK);
  });
});
