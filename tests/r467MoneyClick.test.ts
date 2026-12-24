/**
 * A money card in the basic credit's place (R-467, Jeff 2026-12-24). Where the Runner picks the basic action "[click]: Gain
 * 1[credit]" (rules 5.2.7b), an event in the grip that pays 2 or more credits at once for that one click is played instead
 * (runner/core.ts decide, runnerAI.ts moneyInstead). Only that place: the ranking and the look-ahead stay as they are.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createAgent } from '../src/ai';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { type RunnerContext, runnerDecide } from '../src/ai/runner/core';
import type { PlanMemory } from '../src/ai/turnPlanner';
import { planWith } from '../src/ai/synergy';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { ALL_CARDS } from '../src/core/cards';
import { createCardInstance } from '../src/core/engine/gameState';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { newGame, startRunnerTurn } from './helpers';

const code = (title: string) => ALL_CARDS.find(c => c.title === title)!.code;
const CREDIT: GameAction = { type: 'GAIN_CREDIT', player: 'runner' };

/** The Runner's turn with these cards as its grip (and rig), `credits` and `clicks`. */
function board(grip: string[], credits: number, clicks = 3, resources: string[] = []): GameState {
  const s = newGame(3);
  startRunnerTurn(s);
  s.id = `r467-${grip.join('+')}-${resources.join('+')}-${credits}-${clicks}`;
  s.runner.grip = grip.map(t => createCardInstance(s, code(t)));
  s.runner.rig.resources.push(...resources.map(t => createCardInstance(s, code(t))));
  s.runner.credits = credits;
  s.runner.clicks = clicks;
  return s;
}
/** The action played where the ranking and the look-ahead settle on `pick`: the rest of the order is the agent's own. */
function played(s: GameState, pick: GameAction = CREDIT, ai = createAgent('runner') as HeuristicRunnerAI): GameAction {
  const ctx: RunnerContext = { ...ai.runnerContext(), counted: () => undefined, rank: () => [{ action: pick, score: 1 }], lookahead: () => pick };
  return asSide('runner', () => runnerDecide(s, ctx));
}
const title = (s: GameState, a: GameAction) => ('cardInstanceId' in a && a.cardInstanceId ? cardDef(findCardAnywhere(s, a.cardInstanceId)!).title : a.type);

describe('R-467: a money card in the basic credit\'s place', () => {
  it('Sure Gamble at 5 credits is played; at 4 it cannot be, and the credit click stays', () => {
    const five = board(['Sure Gamble'], 5);
    expect(title(five, played(five))).toBe('Sure Gamble');
    expect(played(board(['Sure Gamble'], 4))).toEqual(CREDIT);
  });

  it('two cards: the one that gains more, whichever comes first in the hand', () => {
    for (const grip of [['Strike Fund', 'Sure Gamble'], ['Sure Gamble', 'Strike Fund']]) {
      const s = board(grip, 8);
      expect(title(s, played(s))).toBe('Sure Gamble');
    }
  });

  it('Carpe Diem pays before it offers its run: it counts', () => {
    const s = board(['Carpe Diem'], 5);
    expect(title(s, played(s))).toBe('Carpe Diem');
  });

  it('one click only: Creative Commission loses a second click, so it goes in on the last click alone', () => {
    expect(played(board(['Creative Commission'], 5, 3))).toEqual(CREDIT);
    const last = board(['Creative Commission'], 5, 1);
    expect(title(last, played(last))).toBe('Creative Commission');
  });

  it('no draws, no run events, no slow installs, no abilities (Friend of a Friend)', () => {
    const s = board(['VRcation', 'Clean Getaway', 'Daily Casts'], 9, 3, ['Friend of a Friend']);
    expect(getLegalActions(s, 'runner').some(a => a.type === 'USE_ABILITY' && title(s, a) === 'Friend of a Friend')).toBe(true);
    expect(played(s)).toEqual(CREDIT);
  });

  it('any other pick stays: a money card in the hand displaces nothing but the credit click', () => {
    const s = board(['Sure Gamble'], 5);
    const draw: GameAction = { type: 'DRAW_CARD', player: 'runner' };
    expect(played(s, draw)).toEqual(draw);
  });

  it('is part of the debt plan.runnerDebts.dominated: off, the credit click stays', () => {
    const s = board(['Sure Gamble'], 5);
    expect(withPricing({ plan: planWith(plan(), ['runnerDebts.dominated']) }, () => played(s))).toEqual(CREDIT);
  });

  it('a credit click of the steal line under way stays: the line was judged with this hand', () => {
    const s = board(['Sure Gamble'], 5);
    const ai = createAgent('runner') as HeuristicRunnerAI;
    const memory: PlanMemory = ai['planMemory'];
    memory.steal = { turn: `${s.id}|${s.turnNumber}`, at: 0, answers: [], table: '', line: { steps: [{ action: CREDIT, answers: [] }], target: 'hq' } };
    expect(played(s, CREDIT, ai)).toEqual(CREDIT);
    expect(played(s, CREDIT, ai)).toEqual(CREDIT);
    delete memory.steal;
    expect(title(s, played(s, CREDIT, ai))).toBe('Sure Gamble');
  });

  it("is the deciding Runner's own: a Runner imagined in a Corp decision keeps the credit click", () => {
    const s = board(['Sure Gamble'], 5);
    expect(asSide('corp', () => played(s))).toEqual(CREDIT);
  });
});

/** A recorded Runner turn (self-play, Standard pool) where the look-ahead's pick is the credit click with Sure Gamble in hand. */
function recorded(): GameState {
  const g = JSON.parse(readFileSync(new URL('./fixtures/r467/credit-pick.json', import.meta.url), 'utf8')) as { seed: number; corp: string; runner: string; moves: GameAction[] };
  const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id) as never;
  let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deck(g.corp), deck(g.runner))), stops: { corp: 'ai', runner: 'ai' } };
  for (const m of g.moves) s = executeAction(s, m);
  return s;
}

describe('R-467: whole decisions', () => {
  it('the look-ahead picks the credit click, Sure Gamble is played; asked twice, the same answer', () => {
    const start = recorded();
    const ai = createAgent('runner') as HeuristicRunnerAI;
    const off = withPricing({ plan: planWith(plan(), ['runnerDebts.dominated']) }, () => createAgent('runner').chooseAction(structuredClone(start)));
    expect(off).toEqual(CREDIT);
    const first = ai.chooseAction(structuredClone(start));
    expect(title(start, first)).toBe('Sure Gamble');
    expect(ai.chooseAction(structuredClone(start))).toEqual(first);
  }, 120000);
});
