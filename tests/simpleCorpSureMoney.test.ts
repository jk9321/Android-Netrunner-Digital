import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GameState, createCardInstance } from '../src/core';
import { SIMPLE, SimpleCorpAI } from '../src/ai/simpleCorp';
import { newGame } from './helpers';

// Sudden Commandment (34119): "Draw 2 cards. You may play 1 non-terminal operation from HQ, paying its costs." What it draws is a
// guess on the Corp's view (10.2.2a), so the operation that pays has to be one the Corp holds or knows is there (10.2.2b).
const SUDDEN = '34119';
const HEDGE = '30075';
const PALISADE = '30072';

/** The money step's pick with Sudden Commandment alone in HQ and `rd` as every card of R&D; `known`: the Corp has seen its top card. */
function pick(rd: string, known = false) {
  const s: GameState = newGame();
  s.turnNumber = 5;
  s.corp.credits = 7;
  s.corp.hq = [createCardInstance(s, SUDDEN)];
  s.corp.rd = s.corp.rd.map(c => ({ ...c, cardCode: rd }));
  s.corp.rdKnownToCorp = known ? [{ id: s.corp.rd[0].instanceId, at: 0 }] : [];
  const a = new SimpleCorpAI({ search: false }).chooseAction(s);
  return a.type === 'PLAY_OPERATION_OR_EVENT' ? 'Sudden Commandment' : a.type;
}

describe('SimpleCorpAI: money counts what the Corp holds or knows, not what it might draw', () => {
  const steps = SIMPLE.steps;
  beforeEach(() => void (SIMPLE.steps = ['money']));
  afterEach(() => void (SIMPLE.steps = steps));

  it('does not count an operation a play would have to draw first', () => {
    expect(pick(HEDGE)).toBe('GAIN_CREDIT');
    expect(pick(PALISADE)).toBe('GAIN_CREDIT');
  });

  it('counts it when the Corp knows it is on top of R&D', () => {
    expect(pick(HEDGE, true)).toBe('Sudden Commandment');
  });
});
