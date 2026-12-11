/**
 * The legality check's board handed to the move (gameEngine.ts keptBoards; level-up step 1 milestone 1, L-37): the
 * board isLegalAction built is the board executeAction returns for the same state object and action, once, and only
 * where a fresh build would be the same (no payment quote watching).
 */
import { describe, expect, it } from 'vitest';
import { executeAction, findCardAnywhere, getLegalActions, isLegalAction, paymentQuote, uncommittedChoice } from '../src/core';
import type { GameAction } from '../src/core';
import { keptCounts } from '../src/core/engine/gameEngine';
import { giveCard, newGame, runnerInstall } from './helpers';

const URBAN_ART = '34029'; // hosted credits pay only for installs (rules 1.10.4b)
const CLEAVER = '30006'; // program, install cost 3
const RED_TEAM = '30018'; // click: run a central; its server choice comes before anything resolves (uncommitted.ts)

function setup() {
  const [state, urban] = runnerInstall(newGame(), URBAN_ART);
  findCardAnywhere(state, urban)!.tokens.credit = 2;
  state.runner.credits = 5;
  state.runner.clicks = 3;
  const cleaver = giveCard(state, 'runner', CLEAVER);
  const install: GameAction = { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: cleaver };
  return { state, install };
}

function counted<T>(run: () => T): { out: T; taken: number } {
  const was = { ...keptCounts };
  Object.assign(keptCounts, { on: true, kept: 0, taken: 0, dropped: 0 });
  try {
    const out = run();
    return { out, taken: keptCounts.taken };
  } finally {
    Object.assign(keptCounts, was);
  }
}

describe('Legality board kept for the move', () => {
  it('hands the checked board to the move once, equal to a fresh build; the next build is its own', () => {
    const { state, install } = setup();
    const fresh = executeAction(structuredClone(state), install);
    const { out, taken } = counted(() => {
      expect(isLegalAction(state, install)).toBe(true);
      const first = executeAction(state, install);
      const second = executeAction(state, install);
      return { first, second };
    });
    expect(taken).toBe(1);
    expect(JSON.stringify(out.first)).toBe(JSON.stringify(fresh));
    expect(JSON.stringify(out.second)).toBe(JSON.stringify(fresh));
    // Each caller owns its board: editing one leaves the other as built
    expect(out.second).not.toBe(out.first);
    out.first.runner.credits = 99;
    expect(out.second.runner.credits).toBe(fresh.runner.credits);
  });

  it('a payment quote builds its own board, so it still sees the payment', () => {
    const { state, install } = setup();
    const { out, taken } = counted(() => {
      expect(isLegalAction(state, install)).toBe(true);
      return paymentQuote(state, install);
    });
    expect(taken).toBe(0);
    expect(out).toMatchObject({ side: 'runner', amount: 3 });
  });

  it("a watched build is never served a kept board: Red Team's choice can still be cancelled after the buttons were listed", () => {
    // The board audit off: its rebuild would hide a build whose side effects went missing
    const audit = keptCounts.audit;
    keptCounts.audit = false;
    try {
      const [s, id] = runnerInstall(newGame(), RED_TEAM);
      s.runner.clicks = 3;
      const action: GameAction = { type: 'USE_ABILITY', player: 'runner', cardInstanceId: id, abilityIndex: 0 };
      const { out, taken } = counted(() => {
        expect(getLegalActions(s, 'runner')).toContainEqual(action);
        return uncommittedChoice(s, action);
      });
      expect(taken).toBe(0);
      expect(out?.prompt).toMatchObject({ kind: 'effect_choice', side: 'runner' });
      // The move itself still takes the checked board
      expect(counted(() => executeAction(s, action)).taken).toBe(1);
    } finally {
      keptCounts.audit = audit;
    }
  });

  it('keeps nothing for an illegal action', () => {
    const { state } = setup();
    const bad: GameAction = { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: 'no-such-card' };
    const { taken } = counted(() => {
      expect(isLegalAction(state, bad)).toBe(false);
      expect(() => executeAction(state, bad)).toThrow();
      return null;
    });
    expect(taken).toBe(0);
  });
});
