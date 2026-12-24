import { describe, expect, it } from 'vitest';
import fixture from './fixtures/all-stops-451402.json';
import { createInitialGameState, executeAction, isLegalAction, type GameAction, type GameState, type SideCode } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { createAgent } from '../src/ai';
import { AIClient } from '../src/ai/client';
import { computerStops } from '../src/ai/playout';

// A person's stops ('full' = "All", 'auto') decide only which windows open for them later. The computer decides on
// its own stops ('ai'), as GameRunner plays: on 'full' its imagined plays would wait for passes nobody gives.
// The boards: a recorded Standard game (Myoshued LEOgards v Dullumination Vic, seed 451402), each side's first main
// board of turn 3, where an AI asked on the person's 'full' stops picked another move.
const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;

function board(side: SideCode): GameState {
  let s = createInitialGameState(deckGameSetup(fixture.seed, deck(fixture.corp), deck(fixture.runner)));
  for (const move of fixture.moves.slice(0, fixture.boards[side])) s = executeAction(s, move as GameAction);
  return s;
}

describe('the AI decides on the computer stops whatever the person chose', () => {
  it('computerStops sets both sides to the computer stops and keeps a board that has them', () => {
    const s = board('corp');
    expect(s.stops ?? { corp: 'ai', runner: 'ai' }).toEqual({ corp: 'ai', runner: 'ai' });
    const ai = { ...s, stops: { corp: 'ai', runner: 'ai' } } as GameState;
    expect(computerStops(ai)).toBe(ai);
    expect(computerStops({ ...s, stops: { corp: 'ai', runner: 'full' } }).stops).toEqual({ corp: 'ai', runner: 'ai' });
  });

  for (const side of ['corp', 'runner'] as const) {
    it(`${side}: the client's pick on the person's "All" stops is the pick on the computer stops, and legal`, async () => {
      const other = side === 'corp' ? 'runner' : 'corp';
      const s = board(side);
      const onAi = createAgent(side, 'normal').chooseAction({ ...structuredClone(s), stops: { [side]: 'ai', [other]: 'ai' } });
      const real = { ...structuredClone(s), stops: { [side]: 'ai', [other]: 'full' } } as GameState;
      const asked = await new AIClient(side, 'normal').chooseAction(real);
      expect(asked).toEqual(onAi);
      expect(isLegalAction(real, asked)).toBe(true);
      // the real board is not changed by the ask
      expect(real.stops).toEqual({ [side]: 'ai', [other]: 'full' });
    });
  }
});
