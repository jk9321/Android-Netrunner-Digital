// A breaker that breaks any number of subroutines (Orca, breakMax 99) against an ice with many interchangeable ones
// (Starlit Knight at X tags gains X "End the run." subroutines, rules 9.8.3) must not list every subset: 2^n actions
// crashed the engine at 15+ tags. Any exact set the player picks stays legal (the engine judges it), and the list keeps
// one set per count of each kind of subroutine.
import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, GameAction, GameState, getLegalActions, isLegalAction } from '../src/core';
import { seatCan } from '../src/ui/seatLegality';
import { answer, cont, installIceForTest, keepGoing, newGame, run, useAbility } from './helpers';

const ORCA = '33089';
const STARLIT = '34053';

function knightBoard(tags: number): GameState {
  const s = newGame();
  installIceForTest(s, STARLIT, 'hq');
  const orca = createCardInstance(s, ORCA);
  orca.isRezzed = true;
  s.runner.rig.programs.push(orca);
  s.runner.tags = tags;
  s.corp.score = 4; // Threat 4
  s.runner.credits = 40;
  let t = cont(run(s, 'hq'));
  for (let i = 0; i < 3 && !t.activeRun?.encounter; i++) t = cont(t);
  return t;
}
const breaks = (s: GameState) => getLegalActions(s, 'runner').filter((a): a is Extract<GameAction, { type: 'BREAK_SUBROUTINE' }> => a.type === 'BREAK_SUBROUTINE');

describe('break sets for a breaker with no limit', () => {
  it('Orca against Starlit Knight at 20 tags: the list is small, and has the sets by count of each subroutine', () => {
    const s = knightBoard(20);
    expect(s.activeRun?.encounter?.broken).toHaveLength(22);
    const t0 = Date.now();
    const list = breaks(s);
    expect(Date.now() - t0).toBeLessThan(20_000);
    // 2 printed "Give the Runner 1 tag" (each its own subroutine) and 20 copies of one gained "End the run.":
    // 2 x 2 x 21 - 1 non-empty sets
    expect(list).toHaveLength(2 * 2 * 21 - 1);
    expect(list.some(a => a.subroutineIndices.length === 22)).toBe(true);
  });

  it('any exact set of subroutines is still legal, as the player picks it', () => {
    const s = knightBoard(20);
    const pick: GameAction = { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: s.runner.rig.programs[0].instanceId, subroutineIndices: [1, 5, 17] };
    expect(breaks(s).some(a => JSON.stringify(a.subroutineIndices) === '[1,5,17]')).toBe(false);
    expect(isLegalAction(s, pick)).toBe(true);
    // The seat (local and online tables) takes a set of a listed breaker that the list doesn't spell out
    expect(seatCan(getLegalActions(s, 'runner'), 'runner', s, pick)).toBe(true);
    const after = executeAction(s, pick);
    expect(after.activeRun?.encounter?.broken.flatMap((b, i) => (b ? [i] : []))).toEqual([1, 5, 17]);
  });

  it('a short list is unchanged: every subset at 2 tags', () => {
    expect(breaks(knightBoard(2))).toHaveLength(2 ** 4 - 1);
  });

  // Matryoshka's "X credits: break X subroutines" asks X, then which X (rules 1.15.1): the same list by count
  it('Matryoshka against Starlit Knight at 25 tags: the list and the "which X" question stay small', { timeout: 60_000 }, () => {
    const s0 = newGame();
    installIceForTest(s0, STARLIT, 'hq');
    const m = createCardInstance(s0, '33094');
    m.isRezzed = true;
    m.hostedCards = [createCardInstance(s0, '33094')];
    s0.runner.rig.programs.push(m);
    s0.runner.tags = 25;
    s0.corp.score = 4;
    s0.runner.credits = 30;
    let s = cont(run(s0, 'hq'));
    for (let i = 0; i < 3 && !s.activeRun?.encounter; i++) s = cont(s);
    const t0 = Date.now();
    expect(getLegalActions(s, 'runner').length).toBeGreaterThan(0);
    s = useAbility(s, 'runner', m.instanceId, 1);
    s = keepGoing(answer(s, { kind: 'effect_choice', optionId: '3' }));
    const p = s.pendingPrompts[0];
    // 1 or 2 of the two printed tag subroutines (each its own) with the rest from the 25 "End the run.": 4 sets of 3
    expect(p?.kind === 'effect_choice' && p.options.length).toBe(4);
    expect(Date.now() - t0).toBeLessThan(20_000);
  });
});

