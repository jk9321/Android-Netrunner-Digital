import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, executeAction } from '../src/core';
import { createAgent } from '../src/ai';
import { cont, installCorpForTest, installIceForTest, newGame, run, runnerInstall } from './helpers';

/**
 * Issue #97 (R-294): the Runner encountered a rezzed Ping (barrier, strength 1, "End the run.") with Propeller (strength 0,
 * "Hosted power counter: +2 strength", 4 counters) and let the run end, four times. The walk planned the counter boost
 * and the break; the plan said the boost was a card ability, but Propeller's engine script boosts by its hosted counter
 * (BOOST_BREAKER), so no action matched and the Runner continued. Rules 3.9.5b (the boost lasts the encounter), 3.9.5g
 * (strength 2 >= 1), 3.9.5h (barrier), 6.9.3b (the paid ability window).
 */
const aiAction = (s: GameState): GameAction => createAgent('runner', 'normal').chooseAction(structuredClone(s));

describe('Breakers that boost by a hosted counter (R-294, issue #97)', () => {
  it('Propeller: the #97 Ping board (T11, Witch Hunt behind Ping): boost with a counter, then break', () => {
    let s: GameState = JSON.parse(readFileSync(new URL('./fixtures/bug-report-97-propeller.json', import.meta.url), 'utf8'));
    const propeller = 'inst-69';
    expect(s.activeRun?.encounter?.iceId).toBe('inst-11'); // Ping
    const boost = aiAction(s);
    expect(boost).toEqual({ type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: propeller });
    s = executeAction(s, boost);
    const brk = aiAction(s);
    expect(brk).toMatchObject({ type: 'BREAK_SUBROUTINE', breakerInstanceId: propeller, subroutineIndices: [0] });
    s = executeAction(s, brk);
    expect(s.activeRun?.encounter?.broken[0]).toBe(true);
  });

  it('Hantu: its boost is still its card ability (USE_ABILITY)', () => {
    let [s, hantu] = runnerInstall(newGame(), '35008');
    installIceForTest(s, '35063', 'remote-1'); // Doomscroll, a sentry, strength 3
    installCorpForTest(s, '30067', 'remote-1'); // Offworld Office, an agenda behind it
    s.runner.credits = 10;
    s = cont(run(s, 'remote-1'));
    expect(s.activeRun?.phase).toBe('encounter_ice');
    expect(aiAction(s)).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: hantu });
  });
});
