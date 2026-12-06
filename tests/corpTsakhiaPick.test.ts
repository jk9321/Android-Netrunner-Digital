import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { reachOrder, reachQuestion, serverHold, turnReach } from '../src/ai/corp/hold';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

// Parhelion Corp gaps item 2 (brief netrunner-ai/fixes/parhelion-corp/brief.md, REV 1 item 2): on the Corp's turn the
// Runner's next turn has Tsakhia "Bankhar" Gantulga's pick still to make ("When your turn begins, you may choose a
// server", rules 5.7.1d: its turn-begins window), so the Corp's walk asks every pick, none included, and the Runner
// gets in if any pick gets it in. The swap itself (the first encounter there resolves each subroutine as "Do 1 net
// damage", rules 9.8.9) is R-261b's walk state. Each board fails on the base unless it says it is a guard.

const PALISADE = '30072', AGENDA = '30044', TSAKHIA = '33074';

/** The Corp's turn; a Runner with no breakers and 3 credits; remote1 an agenda behind one rezzed Palisade ("End the run."). */
function board(tsakhia = true): GameState {
  const s = newGame(3);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.credits = 3;
  installIceForTest(s, PALISADE, 'remote1', true);
  installCorpForTest(s, AGENDA, 'remote1');
  for (const sv of ['hq', 'rd', 'archives']) installIceForTest(s, PALISADE, sv, true);
  if (tsakhia) {
    const c = createCardInstance(s, TSAKHIA);
    c.isRezzed = true;
    s.runner.rig.resources.push(c);
  }
  return s;
}

const reaches = (s: GameState, servers: string[], rez: string[][] = servers.map(() => [])) => turnReach(s, servers, rez).reaches;

describe('Parhelion Corp gaps item 2: the Corp reads Tsakhia\'s pick on the Runner\'s next turn', () => {
  it('the Runner picks remote1: Palisade resolves 1 net damage, so remote1 does not hold', () => {
    const s = board();
    expect(s.activePlayer).toBe('corp');
    expect(reaches(s, ['remote1'])).toBe(true);
    expect(serverHold(s, 'remote1', { when: 'runnerTurn' }).holds).toBe(false);
  });

  it('guard: no Tsakhia, Palisade ends the run, so remote1 holds', () => {
    const s = board(false);
    expect(reaches(s, ['remote1'])).toBe(false);
    expect(serverHold(s, 'remote1', { when: 'runnerTurn' }).holds).toBe(true);
  });

  it('an unrezzed outer ice outside the rez set is not encountered, so the inner Palisade gets the swap', () => {
    const s = board();
    const outer = installIceForTest(s, PALISADE, 'remote1', false);
    expect(reaches(s, ['remote1'], [[]])).toBe(true);
    // guard: rezzed as approached, the outer Palisade takes the swap and the inner one ends the run
    expect(reaches(s, ['remote1'], [[outer]])).toBe(false);
  });

  it('grip 0 with no spare click: the swapped net damage flatlines it, so no pick gets in', () => {
    const s = board();
    s.runner.grip = [];
    s.runner.maxClicks = 1;
    expect(reaches(s, ['remote1'])).toBe(false);
  });

  it('grip 0 with a click to draw first: it draws, then takes the 1 net damage and steals', () => {
    const s = board();
    s.runner.grip = [];
    s.runner.maxClicks = 2;
    expect(s.runner.stack.length).toBeGreaterThan(0);
    expect(reaches(s, ['remote1'])).toBe(true);
  });

  it('two servers: one pick opens one of them, never both', () => {
    const s = board();
    installIceForTest(s, PALISADE, 'remote2', true);
    installCorpForTest(s, AGENDA, 'remote2');
    expect(reaches(s, ['remote1'])).toBe(true);
    expect(reaches(s, ['remote2'])).toBe(true);
    expect(reaches(s, ['remote1', 'remote2'])).toBe(false);
    // the gathered question (keepFor's) answers the same
    const q = reachQuestion(s, ['remote1', 'remote2']);
    expect([reachOrder(q, ['remote1']), reachOrder(q, ['remote2']), reachOrder(q, ['remote1', 'remote2'])]).toEqual([true, true, false]);
  });

  it('guard: on the Runner\'s turn after it began with no server chosen, there is no pick left to make', () => {
    const s = board();
    startRunnerTurn(s);
    expect(reaches(s, ['remote1'])).toBe(false);
  });
});
