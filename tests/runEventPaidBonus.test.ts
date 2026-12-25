import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import '../src/ai';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';

/**
 * A run event's bonus is priced on the credits left once its play cost is paid (rule 1.16.7; runnerAI.ts paidBoard), as
 * the run itself is: Pinhole Threading (1 credit: access 1 card in another server's root) buys no trash its own cost makes
 * unpayable.
 */
const PINHOLE = '33013';
const NICO = '30037'; // Nico Campaign, trash cost 2

/** The ranking's price of playing Pinhole Threading with `credits`, a rezzed Nico Campaign alone in a remote. */
function price(credits: number): number {
  const s: GameState = newGame(5);
  startRunnerTurn(s);
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  const id = installCorpForTest(s, NICO, 'remote-9');
  Object.assign(s.corp.servers['remote-9'].root.find(c => c.instanceId === id)!, { isRezzed: true, faceUp: true, tokens: { credit: 9 } });
  s.runner.grip = [{ ...s.runner.grip[0], instanceId: 'pinhole', cardCode: PINHOLE }];
  s.runner.credits = credits;
  s.runner.clicks = 1;
  const row = new HeuristicRunnerAI({ planner: false }).rankMainActions(s).find(r => 'cardInstanceId' in r.action && r.action.cardInstanceId === 'pinhole');
  return row?.score ?? -Infinity;
}

describe("a run event's bonus on the credits its cost leaves", () => {
  it('Pinhole Threading pays for the trash only with the credits left after it is played', () => {
    expect(price(3)).toBeGreaterThan(2);
    expect(price(2)).toBeLessThan(0);
  });
});
