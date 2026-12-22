import { beforeEach, describe, expect, it } from 'vitest';
import { createCardInstance, GameState } from '../src/core';
import '../src/ai';
import { clearBuildTargets } from '../src/ai/valueModel';
import { certainHit, flatlineOdds, ownTurnDamage } from '../src/ai/damageClock';
import { giveCard, installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * R-457: an asset that hits "when your turn begins" can't hit next turn from HQ. The Corp's turn begins (5.6.1d) before
 * its first action (5.6.2b), so a copy still in HQ on the Runner's turn is installed too late for it. On the Corp's own turn
 * one can still be installed for the next turn's start.
 */
const ASSETS: [string, string, number][] = [['Reaper Function', '33107', 2], ['Bladderwort', '33041', 1], ['Clearinghouse', '30061', 1]];
const SURE_GAMBLE = '30030';
const HEDGE_FUND = '30075';

beforeEach(() => clearBuildTargets());

/** Two cards in the grip, no credits, and a Corp whose only damage is three copies of `code` in HQ. */
function board(code: string): GameState {
  const s = newGame(5);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.grip = [];
  s.runner.credits = 0;
  for (let i = 0; i < 2; i++) giveCard(s, 'runner', SURE_GAMBLE);
  s.corp.hq = [];
  s.corp.rd = [0, 1, 2, 3, 4, 5].map(() => createCardInstance(s, HEDGE_FUND));
  for (let i = 0; i < 3; i++) giveCard(s, 'corp', code);
  s.corp.credits = 2;
  return s;
}
const runnerEnd = (code: string): GameState => {
  const s = board(code);
  startRunnerTurn(s);
  s.runner.clicks = 0;
  return s;
};

describe('R-457: start-of-turn damage from HQ', () => {
  it.each(ASSETS)('%s: 0 on the Runner\'s turn, its damage on the Corp\'s own', (_name, code, damage) => {
    const corp = board(code);
    expect(corp.activePlayer).toBe('corp');
    expect(ownTurnDamage(corp, code)).toBe(damage);
    expect(ownTurnDamage(runnerEnd(code), code)).toBe(0);
  });

  it.each(ASSETS)('%s: the Runner\'s clock with no other damage in the deck is 0', (_name, code) => {
    const s = runnerEnd(code);
    inDecision(s, 'runner', () => expect(flatlineOdds(s, 1, true)).toBe(0));
  });

  it('a rezzed Reaper Function is still a certain 2', () => {
    const s = runnerEnd('33107');
    installCorpForTest(s, '33107', 'remote-1', true);
    inDecision(s, 'runner', () => {
      expect(certainHit(s, 0).hit).toBe(2);
      expect(flatlineOdds(s, 1, true)).toBe(1);
    });
  });
});
