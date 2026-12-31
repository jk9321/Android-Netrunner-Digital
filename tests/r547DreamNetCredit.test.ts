/**
 * DreamNet (26095): "The first time each turn you make a successful run, draw 1 card. If your identity is digital or you
 * have at least 2 link, also gain 1 credit." Its price counts the credit exactly when the board meets that condition.
 */
import { describe, expect, it } from 'vitest';
import { runnerEffect } from '../src/ai/effectValues';
import { perTurn } from '../src/ai/valueModel';
import { type GameState } from '../src/core';
import { linkValue } from '../src/core/scripts/effects';
import { newGame, runnerInstall, setIdentity, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const DREAMNET = '26095', TALUT = '26091', VIC = '36009', AZ = '26010', LOUP = '33001';

function board(identity: string, ...installed: string[]): GameState {
  let s = newGame();
  startRunnerTurn(s);
  setIdentity(s, 'runner', identity);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = 10;
  for (const code of installed) s = runnerInstall(s, code)[0];
  s.runner.credits = 10;
  return s;
}
/** The price beyond the drawn card's part, in credits a turn. */
const creditPart = (s: GameState): number =>
  inDecision(s, 'runner', () => {
    const plain = structuredClone(s);
    plain.runner.identity.cardCode = LOUP;
    plain.runner.rig.resources = [];
    return (runnerEffect(s, DREAMNET)! - runnerEffect(plain, DREAMNET)!) / perTurn(s, 1, 'runner');
  });

describe('DreamNet pays its credit with a digital identity or 2 link', () => {
  it('a digital identity', () => expect(creditPart(board(VIC))).toBeCloseTo(0.6, 1));
  it('2 link', () => {
    const s = board(AZ, TALUT);
    expect(linkValue(s)).toBe(2);
    expect(creditPart(s)).toBeCloseTo(0.6, 1);
  });
  it('neither, at 1 link', () => {
    const s = board(AZ);
    expect(linkValue(s)).toBe(1);
    expect(creditPart(s)).toBeCloseTo(0, 1);
  });
});
