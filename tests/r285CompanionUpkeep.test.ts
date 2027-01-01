/**
 * R-285, R-455: Fencer Fueno, Trickster Taka, Mystic Maemi and Paladin Poemu each place 1 credit on themselves as the
 * Runner's turn begins; when that turn ends with 3 or more hosted, the Runner pays 1 credit (Fueno), takes 1 tag (Taka)
 * or trashes a random grip card (Maemi), or trashes the card; Poemu trashes an installed card (card text; a conditional
 * ability, comprehensive rules 9.6). Their worth counts the turns of income until that upkeep, not every turn left; the
 * hosted credits keep their own worth, so spending them brings the income back. Poemu is spent as it pays, so
 * its upkeep comes due only when the unspent part has piled up to 3 (turnsToDue).
 */
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { COMPANION_SPEND, runnerEffect, turnsToDue } from '../src/ai/effectValues';
import { counterWorth } from '../src/ai/counterValues';
import { perTurn, turnsLeft } from '../src/ai/valueModel';
import { type CardInstance, type GameState, activePrompt, executeAction } from '../src/core';
import { addCounters, counters } from '../src/core/engine/cardEffects';
import { newGame, runnerInstall, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

const FUENO = '26007', TAKA = '26009', MAEMI = '26072', POEMU = '26073', DAILY_CASTS = '26094';

function board(code: string, hosted: number): { s: GameState; card: CardInstance } {
  let s = newGame();
  startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = 10;
  let id: string;
  [s, id] = runnerInstall(s, code);
  const card = s.runner.rig.resources.find(c => c.instanceId === id)!;
  addCounters(card, 'credit', hosted - counters(card, 'credit'));
  return { s, card };
}
const worth = (code: string, hosted: number): number => {
  const { s, card } = board(code, hosted);
  return inDecision(s, 'runner', () => runnerEffect(s, code, card)!);
};

describe('R-285: a companion pays until its upkeep starts', () => {
  for (const [name, code] of [['Fencer Fueno', FUENO], ['Trickster Taka', TAKA], ['Mystic Maemi', MAEMI], ['Paladin Poemu', POEMU]] as const) {
    it(`${name}: less income to come with each hosted credit, none from 3 on`, () => {
      const [w0, w1, w2, w3, w5] = [0, 1, 2, 3, 5].map(n => worth(code, n));
      expect(w0).toBeGreaterThan(w1);
      expect(w1).toBeGreaterThan(w2);
      expect(w2).toBeGreaterThan(0);
      expect(w3).toBe(0);
      expect(w5).toBe(0);
    });
    it(`${name}: a copy not installed yet reads as an empty one`, () => {
      const { s } = board(code, 0);
      expect(inDecision(s, 'runner', () => runnerEffect(s, code)!)).toBeCloseTo(worth(code, 0), 10);
    });
  }
  it('Trickster Taka: a credit a turn until it holds 3', () => {
    for (const hosted of [0, 1, 2, 3]) {
      const { s, card } = board(TAKA, hosted);
      const [price, stream] = inDecision(s, 'runner', () => [runnerEffect(s, TAKA, card)!, perTurn(s, 1, 'runner', 0, 3 - hosted)]);
      expect(price).toBeCloseTo(stream, 8);
    }
    expect(worth(TAKA, 0)).toBeCloseTo(2.49, 1);
  });
  it('Paladin Poemu: pays its spend share until the unspent part piles up to 3 hosted', () => {
    for (const [hosted, turns] of [[0, 15], [1, 10], [2, 5], [3, 0]]) {
      const { s, card } = board(POEMU, hosted);
      expect(turnsToDue(card)).toBeCloseTo(turns, 8);
      const [price, stream] = inDecision(s, 'runner', () => [runnerEffect(s, POEMU, card)!, perTurn(s, COMPANION_SPEND, 'runner', 0, Math.min(turns, turnsLeft(s)))]);
      expect(price).toBeCloseTo(stream, 8);
    }
  });
  it('Paladin Poemu: spending from 2 hosted to 1 brings back more income than the credit was worth', () => {
    const { s, card } = board(POEMU, 2);
    expect(worth(POEMU, 1) - worth(POEMU, 2)).toBeGreaterThan(inDecision(s, 'runner', () => counterWorth(s, card, 'credit')));
  });
  it('Trickster Taka is let go when the tag puts another resource at risk', () => {
    const { s: s0 } = board(TAKA, 3);
    let s = runnerInstall(s0, DAILY_CASTS)[0];
    s.runner.clicks = 0;
    s.corp.credits = 10;
    s = executeAction(s, { type: 'END_TURN', player: 'runner' });
    for (let i = 0; i < 10 && activePrompt(s)?.kind !== 'effect_choice'; i++) s = executeAction(s, createAgent(activePrompt(s)?.side ?? s.priority?.holder ?? 'runner').chooseAction(structuredClone(s)));
    expect(activePrompt(s)).toMatchObject({ kind: 'effect_choice', side: 'runner' });
    expect(createAgent('runner').chooseAction(structuredClone(s))).toMatchObject({ choice: { optionId: 'trash' } });
  });
});
