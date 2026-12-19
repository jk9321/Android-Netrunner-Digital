import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { anyAgendaScorable, threatDamage } from '../src/ai/effectValues';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';

/**
 * R-396b (after R-396): a card that deals damage as an agenda is scored (Djupstad Grid: 1 core damage per agenda scored
 * from its root; Phật Gioan Baotixita: net damage the first time each turn an agenda is scored or stolen) is a damage-clock
 * threat on the Corp's turn only when that turn can score one of the Corp's agendas (agendaScorable, rule 7.1).
 */
const DJUPSTAD = '33102';
const GIOAN = '35051';
const ORBITAL = '30068'; // the deck's one agenda, requirement 4
const HEDGE_FUND = '30075';

/** The Runner's turn; HQ and R&D all Hedge Fund but Djupstad, Phật Gioan and one Orbital in R&D; a remote card with `counters`. */
function board(counters?: number): GameState {
  const s = newGame(5);
  startRunnerTurn(s);
  s.corp.credits = 5;
  s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: HEDGE_FUND }));
  s.corp.rd = s.corp.rd.map((c, i) => ({ ...c, cardCode: [DJUPSTAD, GIOAN, ORBITAL][i] ?? HEDGE_FUND }));
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  if (counters !== undefined) {
    const id = installCorpForTest(s, HEDGE_FUND, 'remote-9');
    s.corp.servers['remote-9'].root.find(c => c.instanceId === id)!.advancementCounters = counters;
  }
  return s;
}

describe('R-396b: damage on an agenda score counts only when the Corp can score one', () => {
  it('no agenda can be scored next turn: Djupstad Grid and Phật Gioan are no threat', () => {
    for (const s of [board(), board(0)]) {
      expect(anyAgendaScorable(s)).toBe(false);
      expect(threatDamage(s, DJUPSTAD, true)).toBe(0);
      expect(threatDamage(s, GIOAN, true)).toBe(0);
    }
  });

  it('a remote card 2 advances from Orbital: both count their damage', () => {
    const s = board(2);
    expect(anyAgendaScorable(s)).toBe(true);
    expect(threatDamage(s, DJUPSTAD, true)).toBe(1);
    expect(threatDamage(s, GIOAN, true)).toBeGreaterThan(0);
  });

  it('the Runner-turn read (corpTurn false) is the card text, unchanged', () => {
    expect(threatDamage(board(), DJUPSTAD, false)).toBeGreaterThan(0);
  });
});
