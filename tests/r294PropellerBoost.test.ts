import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, executeAction } from '../src/core';
import { createAgent } from '../src/ai';
import { cont, installCorpForTest, installIceForTest, newGame, run, runnerInstall, swapCorpCard } from './helpers';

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

  // R-388: the Doomscroll board held only through Orbital Superiority read as a tag punisher (without Orbital, beta
  // already took the tag and the 1 net damage). The boost pin stands on Karuna (strength 3, two "Do 2 net damage"), where
  // breaking is plainly right; the Orbital Doomscroll board took the tag until R-396 reads whether Orbital is scorable.
  // Since a trashed breaker is priced at the coverage the rig loses with it (runs.ts trashedCardCost), the tag's punisher
  // (Retribution, Predictive Planogram in the deck) prices Hantu, the sole killer, at 17.7 (its coverage), so the Runner
  // breaks Doomscroll with its boost (recorded as found)
  const hantuBoard = (ice: string, noOrbital: boolean) => {
    let [s, hantu] = runnerInstall(noOrbital ? swapCorpCard(newGame(), '30068', '30067') : newGame(), '35008');
    installIceForTest(s, ice, 'remote-1'); // a sentry, strength 3
    installCorpForTest(s, '30067', 'remote-1'); // Offworld Office, an agenda behind it
    s.runner.credits = 10;
    s = cont(run(s, 'remote-1'));
    expect(s.activeRun?.phase).toBe('encounter_ice');
    return [s, hantu] as const;
  };
  it('Hantu: its boost is still its card ability (USE_ABILITY)', () => {
    const [s, hantu] = hantuBoard('30047', true); // Karuna
    expect(aiAction(s)).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: hantu });
  });
  it('Hantu v Doomscroll on an Orbital deck: boosts to break, the tag priced by the sole killer a punisher could trash', () => {
    const [s, hantu] = hantuBoard('35063', false); // Doomscroll
    expect(aiAction(s)).toMatchObject({ type: 'USE_ABILITY', cardInstanceId: hantu });
  });
});
