import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import '../src/ai';
import { flatlineOdds, handThreatOdds, lifeGrip, payableHit } from '../src/ai/effectValues';
import { clearBuildTargets } from '../src/ai/valueModel';

/**
 * The damage clock reads a damage operation the Runner saw in HQ but no longer surely knows is there (effectValues
 * flatlineOdds' mix over certainUsesOf's seen-but-not-sure uses; registry V18) at p = h / (h + L), its chance to still
 * be there (rules 10.2.2b, 1.12.3: a card that left the hand unseen could have been it). Measured Response 35078: play
 * only after a successful run during the Runner's last turn, 4 meat damage unless the Runner pays 8; flatline: more
 * damage than cards in the grip (10.4.4).
 */

const MR = '35078';

beforeEach(() => clearBuildTargets());

/**
 * Game 19 of the R-322 MR count (seed 1019), the Runner's turn 14 start: grip 3 at a hand size of 3, 8 credits, 4 clicks;
 * HQ is one card, which the Runner saw as a Measured Response with one card leaving HQ unseen since (p = 1/2).
 */
const game19 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r338/game19-t14.json', import.meta.url), 'utf8'));

/** The board after the line lands on HQ (the gate open) with `credits` and 3 clicks left, as openedStep and creditClock read it. */
const landed = (s: GameState, credits: number): GameState =>
  structuredClone({ ...s, runsThisTurn: [{ server: 'hq', successful: true }] as GameState['runsThisTurn'], runner: { ...s.runner, credits, clicks: 3 } });
const odds = (s: GameState) => flatlineOdds(s, lifeGrip(s, s.runner.grip.length, false), false);
type Marks = { knownToRunner: { id: string; code: string; lost?: Record<string, number> }[] };
const withMark = (s: GameState, edit: (m: Marks['knownToRunner']) => Marks['knownToRunner']): GameState => {
  const t = structuredClone(s);
  const corp = t.corp as unknown as Marks;
  corp.knownToRunner = edit(corp.knownToRunner);
  return t;
};
const sureMr = (s: GameState) => withMark(s, m => m.map(e => (e.code === MR ? { id: e.id, code: e.code } : e)));
const noMr = (s: GameState) => withMark(s, m => m.filter(e => e.code !== MR));

describe('R-338: the clock weighs a Measured Response seen in HQ but no longer sure (game 19 T14)', () => {
  it('the board: the MR mark is seen, one unseen departure since, HQ one card', () => {
    const s = game19();
    expect(s.corp.hq.length).toBe(1);
    expect((s.corp as unknown as Marks).knownToRunner.find(e => e.code === MR)?.lost).toEqual({ any: 1 });
  });

  it('below the pay-off the odds are p x 1 + (1 - p) x the board without the mark (p = 1/2); at 8 credits the pay-off clears it', () => {
    const s = game19();
    const low = odds(landed(s, 2));
    expect(low).toBeCloseTo(0.5 + 0.5 * odds(landed(noMr(s), 2)), 9);
    expect(low).toBeGreaterThan(0.5);
    expect(odds(landed(s, 8))).toBeLessThan(0.2);
    // creditClock reads the pay-off only where one is payable
    expect(payableHit(landed(s, 2))).toBe(true);
  });

  it('control: the mark made sure reads as before (a certain hit past the grip below 8 credits)', () => {
    const s = sureMr(game19());
    expect(odds(landed(s, 2))).toBe(1);
    expect(odds(landed(s, 8))).toBeLessThan(0.2);
  });

  it('control: with no MR mark the credits do not move the clock (no payable use)', () => {
    const s = noMr(game19());
    expect(payableHit(landed(s, 2))).toBe(false);
    expect(odds(landed(s, 2))).toBe(odds(landed(s, 8)));
  });

  it('a card read as still there is a certain use, so the hand chance reads one unseen card fewer for it', () => {
    const b = landed(game19(), 2);
    expect(handThreatOdds(b, false, 1)).toBeLessThan(handThreatOdds(b, false, 0));
  });
});
