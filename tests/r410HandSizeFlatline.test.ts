import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { HeuristicRunnerAI } from '../src/ai';
import { withCoreDamage } from '../src/ai/effectValues';
import { evaluate } from '../src/ai/evaluate';
import { GameAction, GameState, createInitialGameState, executeAction, maxHandSize } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * Issue #120 (Jeff's Corp, Poétrï v the Runner AI's Dewi and the Drones): at 5 core damage (maximum hand size 0) the Runner
 * accessed Nightmare Archive and took the 1 core damage over the -1 point, and was flatlined at its discard step (rule
 * 1.7.2b: "The Runner is also flatlined if, at the beginning of their discard step, their maximum hand size is less than
 * 0"). A board whose maximum hand size is below 0 is the lost game (valueModel.ts runnerFlatlinesAtDiscard), as
 * evaluate reads a decked Corp (1.7.2c).
 */
const boardAt = (move: number): GameState => {
  const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-120.json', import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  for (const m of (report.moves as GameAction[]).slice(0, move)) s = executeAction(s, m);
  return s;
};

describe('a maximum hand size below 0 is a lost game (rule 1.7.2b, #120)', () => {
  it('at hand size 0 the Runner takes the -1 point, not the core damage that flatlines it (#120 move 233, Nightmare Archive)', () => {
    const s = boardAt(233);
    const p = s.pendingPrompts[0];
    expect(p && 'source' in p && p.source.cardCode).toBe('33097');
    expect(maxHandSize(s, 'runner')).toBe(0);
    const a = new HeuristicRunnerAI().chooseAction(structuredClone(s));
    expect(a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' && a.choice.optionId).toBe('score');
  }, 60_000);

  it('evaluate reads the board below 0 as the Corp\'s win in both views', () => {
    const at = structuredClone(boardAt(233));
    at.pendingPrompts = [];
    // The hand size the AI reads moves with the core damage (effectValues.ts withCoreDamage)
    const s = withCoreDamage(at, 1);
    expect(maxHandSize(s, 'runner')).toBe(-1);
    expect(evaluate(s, 'runner')).toBe(-1000);
    expect(evaluate(s, 'corp')).toBe(1000);
  }, 60_000);
});
