/**
 * The Corp's money when the Runner next runs has one read for every runner-turn hold count of a move (placement.ts
 * runnerTurnHold on rezMoney.ts corpCreditsOnRunnerTurn: credits and the clicks left after the move as credits, rule
 * 5.2.6a, less what the move pays). Before, iceCount and the candidates' lines counted the credits alone and scoringShort
 * the clicks too, so one board could hold for one and not the other.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type GameState } from '../src/core';
import '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { serverHold } from '../src/ai/corp/hold';
import { runnerTurnHold } from '../src/ai/iceFit';
import { corpCreditsOnRunnerTurn } from '../src/ai/corp/rezMoney';

const board = (): GameState => {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/steal-odds/semak.json', import.meta.url), 'utf8'));
  s.corp.credits = 2;
  return s;
};

describe('runnerTurnHold: one money read for the runner-turn hold counts', () => {
  it("counts the Corp's clicks left after the move as credits", () => {
    const s = board();
    expect(s.corp.clicks).toBe(2);
    expect(corpCreditsOnRunnerTurn(s)).toBe(3);
    inDecision(s, 'corp', () => expect(runnerTurnHold(s, 'remote-1')).toEqual(serverHold(s, 'remote-1', { when: 'runnerTurn', corpCredits: 3 })));
  });
});
