/**
 * The Corp's money when the Runner next runs has one read for every runner-turn hold count of a move (placement.ts
 * runnerTurnHold on rezMoney.ts corpCreditsOnRunnerTurn: credits and the clicks left after the move as credits, rule
 * 5.2.6a, less what the move pays). Before, iceCount and the candidates' lines counted the credits alone and scoringShort
 * the clicks too, so one board could hold for one and not the other.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type GameAction, type GameState, executeAction, getCardDefinition } from '../src/core';
import '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { serverHold } from '../src/ai/corp/hold';
import { iceCount, runnerTurnHold } from '../src/ai/corp/placement';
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

  it("iceCount reads it before and after an ice install (the install's credits taken off)", () => {
    const s = board();
    // An ice from R&D drawn to HQ (the fixture's HQ holds none)
    const i = s.corp.rd.findIndex(c => getCardDefinition(c.cardCode)?.type_code === 'ice');
    const ice = s.corp.rd.splice(i, 1)[0];
    s.corp.hq.push(ice);
    const a = { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: ice.instanceId, targetServerId: 'remote-1' } as GameAction & { targetServerId: string };
    const after = executeAction(s, a);
    inDecision(s, 'corp', () => {
      const count = iceCount(s, a as never, ice, after)!;
      expect(count.was).toEqual(runnerTurnHold(s, 'remote-1'));
      expect(count.now).toEqual(serverHold(after, 'remote-1', { when: 'runnerTurn', corpCredits: corpCreditsOnRunnerTurn(s, s.corp.credits - after.corp.credits) }));
    });
  });
});
