import { describe, expect, it } from 'vitest';
import { GameAction, GameState, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { installCorpForTest, newGame } from './helpers';

// Spin Doctor (30053): "Remove this asset from the game: Shuffle up to 2 cards from Archives into R&D." The use takes no
// card from HQ, so an unchanged HQ is no result of it.
const SPIN_DOCTOR = '30053';

function board(archived: string): { s: GameState; spin: string } {
  const s = newGame();
  s.corp.hq = [];
  s.turnNumber = 5;
  s.corp.credits = 12;
  s.corp.archives.faceUp = [];
  s.corp.archives.faceDown = [createCardInstance(s, archived)];
  return { s, spin: installCorpForTest(s, SPIN_DOCTOR, 'remote-9', true) };
}
function turn(start: GameState): GameAction[] {
  const ai = new SimpleCorpAI({ search: false });
  const actions: GameAction[] = [];
  for (let s = structuredClone(start); s.activePlayer === 'corp' && actions.length < 20; s = executeAction(s, actions[actions.length - 1])) actions.push(ai.chooseAction(s));
  return actions;
}
const use = (id: string) => expect.objectContaining({ type: 'USE_ABILITY', cardInstanceId: id });

describe('SimpleCorpAI: an ability that leaves HQ as it was needs a result of its own', () => {
  it('keeps Spin Doctor while Archives holds no agenda', () => {
    const { s, spin } = board('30072'); // Palisade
    expect(getLegalActions(s, 'corp')).toContainEqual(use(spin));
    expect(turn(s)).not.toContainEqual(use(spin));
  });

  it('uses it to shuffle an agenda out of Archives', () => {
    const { s, spin } = board('30067'); // Offworld Office
    expect(turn(s)).toContainEqual(use(spin));
  });
});
