/**
 * Ice in front of an agenda is rezzed when it stops the run or taxes it, and a break paid in the breaker's hosted counters is
 * a tax (iceCosts.ts counterBreaks). Revolver (33018): "[trash] or hosted power counter: Break 1 sentry subroutine." The board: No Docs
 * Allowed against Dullumination Vic at beta 5fa78611, Sacrifice Zone Expansion installed and advanced twice behind an
 * unrezzed Event Horizon, the Runner on 0 credits approaching it (6.9.2c, the Corp's window to rez it).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState, cardDef } from '../src/core';
import { counterBreaks, iceCreditNeed } from '../src/ai/iceCosts';
import { rezCandidates } from '../src/ai/playout';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { asRezzed } from '../src/ai/subroutineCosts';

/** The board edited before anything is asked of it (RULE-NO-MUTATE-AFTER-LEGALITY). */
const board = (edit: (s: GameState) => void = () => {}): GameState => {
  const s: GameState = JSON.parse(readFileSync('tests/fixtures/f352/board-700199-t8.json', 'utf8'));
  edit(s);
  return s;
};
const revolver = (s: GameState) => s.runner.rig.programs.find(c => cardDef(c).title === 'Revolver')!;
const horizon = (s: GameState) => asRezzed(s, s.corp.servers['remote-2'].ice[0]);
const rezzes = (s: GameState) => new SimpleCorpAI().chooseRez!(s, rezCandidates(s, 'approach_ice'))?.type === 'REZ_CARD';

describe('a rez whose toll is paid in hosted counters', () => {
  it('Revolver past Event Horizon for counters and no credits: a toll, so the Corp rezzes it', () => {
    const s = board();
    expect(s.runner.credits).toBe(0);
    expect(iceCreditNeed(s, horizon(s))).toBe(0);
    expect(counterBreaks(s, horizon(s))).toBe(true);
    expect(rezzes(s)).toBe(true);
  });
  it('Revolver with no counters left breaks nothing for free: no counter toll', () => {
    const s = board(b => {
      revolver(b).tokens = {};
    });
    expect(counterBreaks(s, horizon(s))).toBe(false);
  });
});
