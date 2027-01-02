import { describe, expect, it } from 'vitest';
import { createInitialGameState, type GameState } from '../src/core';
import { createAgent, HeuristicRunnerAI } from '../src/ai';
import { accessWorth, agendaOdds } from '../src/ai/effectValues';
import { GameRunner } from '../src/ai/playout';
import { pointGain, pointValue } from '../src/ai/valueModel';
import { deckGameSetup } from '../src/data/decks';
import { ALL_DECKS as DECKS } from '../scripts/nsg-sample-decks';
import board from './fixtures/below-zero-161.json';

/** A score can go below 0 (Nightmare Archive: "an agenda worth -1 agenda point"); the winning score stays 7 (rules 1.17.2). */
describe('points below 0', () => {
  const step = pointValue(1);

  it('each point below 0 is worth one first step', () => {
    expect(pointValue(0)).toBe(0);
    expect(pointGain(0, -1)).toBe(-step);
    expect(pointGain(-2, 2)).toBe(2 * step);
    expect(pointGain(-1, 1.5)).toBe(1.5 * step);
    expect(pointValue(-2, 0.5)).toBe(-step);
  });

  it('an access at R&D keeps its worth there', () => {
    const s: GameState = createInitialGameState(deckGameSetup(1, DECKS.find(d => d.side === 'corp')!, DECKS.find(d => d.side === 'runner')!));
    s.runner.score = -2;
    const { odds, points } = agendaOdds(s);
    expect(points).toBeLessThanOrEqual(2);
    expect(accessWorth(s, 'any')).toBeCloseTo(odds * points * step);
  });

  it('the Runner at -1 looks at an R&D with no ice (a replay of report #161, turn 7)', () => {
    const s = structuredClone(board) as unknown as GameState;
    expect([s.runner.score, s.corp.servers.rd.ice.length]).toEqual([-1, 0]);
    expect(new HeuristicRunnerAI({ planner: false }).chooseAction(s)).toMatchObject({ type: 'INITIATE_RUN', targetServerId: 'rd' });
  });
});

describe('GameRunner', () => {
  it('refuses a Corp agent that is never asked to rez', () => {
    const s = createInitialGameState(deckGameSetup(1, DECKS.find(d => d.side === 'corp')!, DECKS.find(d => d.side === 'runner')!));
    const corp = createAgent('corp');
    expect(() => new GameRunner(s, { corp: { side: 'corp', chooseAction: x => corp.chooseAction(x) }, runner: createAgent('runner') })).toThrow('chooseRez');
  });
});
