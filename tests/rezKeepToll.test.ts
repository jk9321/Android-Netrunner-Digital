import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState } from '../src/core';
import { rezMoney } from '../src/ai/corp/rezMoney';
import { RunFlag } from '../src/core/engine/flags';

/**
 * Stage D item 3, exploit F1 (item3-rez-money/design-answer.md section 2, point 7, and section 6): the move-level mirrors of the F1 pin
 * (tests/exploitPins.test.ts). On F1's board (a run on HQ with Offworld Office in HQ; the Runner pays through the
 * Palisade with Cleaver; the Corp has 11 and keeps 9 for remote-1 through the rest of the Runner's turn) the toll rez is
 * passed. Each mirror changes one input of the condition (section 6: after the rez the Corp cannot pay the keep counted
 * with the Runner's credits after the toll; every server of that keep is held, and its keep affordable, when the ice is
 * left unrezzed; keeps without the run's server) and the rez is made, as before the fix: the rez is optional either way
 * (rules 6.9.2b, 6.9.2c).
 */
const f1: GameState = JSON.parse(readFileSync(new URL('./fixtures/adversarial/stage-c-f1-hq-toll-rez.json', import.meta.url), 'utf8'));
const T = 120_000;
const keepRest = (s: GameState, runnerCredits: number) => rezMoney(s, { restOfTurn: { runnerCredits }, except: s.activeRun!.server });

describe('F1 toll rez: the money kept for the rest of the Runner turn', () => {

  // The run under way is over in the rest of the turn (hold.ts afterRun): its rez cost increase (rezCost adds it to
  // every ice while the run lasts) does not price remote-1's three Palisades
  it('the rest-of-turn keep reads the board with the run over: a run rez cost increase of 2 leaves the keep at 9', { timeout: T }, () => {
    const s: GameState = { ...f1, activeRun: { ...f1.activeRun!, runFlags: { ...f1.activeRun!.runFlags, [RunFlag.iceRezCostIncrease]: 2 } } };
    expect(keepRest(s, 4).keep).toBe(9);
  });
});
