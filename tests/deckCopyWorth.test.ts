import { afterEach, describe, expect, it } from 'vitest';
import { createCardInstance, createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { drawAudit } from '../src/ai/handValues';
import { cardRate } from '../src/ai/valueModel';
import { newGame } from './helpers';

// The deck's average card outside a decision (handValues.ts drawWorth's per-board sum, deckSum) prices each card once per
// board and serves its copies the first copy's worth. With the audit on, every copy is priced again for itself: none may
// differ, on either side's deck, on the boards of whole turns by both AIs. A decision's own prices, taken at its root, have
// their audit in rootDeckAverage.test.ts.
afterEach(() => {
  drawAudit.on = false;
});

describe("the deck average serves a card's copies its first copy's worth", () => {
  it('every copy priced again matches, on Standard decks of both sides', () => {
    const corp = STANDARD_POOL_DECKS.filter(d => d.side === 'corp');
    const runner = STANDARD_POOL_DECKS.filter(d => d.side === 'runner');
    drawAudit.on = true;
    drawAudit.copies = 0;
    drawAudit.copyMismatches = 0;
    for (const [seed, c, r] of [[7001, 0, 0], [7002, 5, 3]] as const) {
      const game = new GameRunner(createInitialGameState(deckGameSetup(seed, corp[c % corp.length], runner[r % runner.length])), {
        corp: createAgent('corp', 'normal'),
        runner: createAgent('runner', 'normal'),
      });
      for (let i = 0; i < 50 && game.step(); i++) for (const side of ['corp', 'runner'] as const) cardRate(game.state, side, 'now');
    }
    expect(drawAudit.copies).toBeGreaterThan(100);
    expect(drawAudit.copyMismatches).toBe(0);
  }, 300_000);

  // Up in Arms, Standard deals 701169/702249/702444: a Lobisomem back in the stack keeps its installedTurn, and with no
  // power counter on it breaks no barrier (evaluate.ts breakerTypesNow), so it is no copy of a fresh one (copyKey)
  it('a card back from play is not served a fresh copy\'s worth (Lobisomem keeps its installedTurn)', () => {
    const s = newGame();
    const fresh = createCardInstance(s, '34090');
    const again = createCardInstance(s, '34090');
    const back = { ...createCardInstance(s, '34090'), installedTurn: '3-runner' };
    s.runner.stack = [fresh, again, back];
    drawAudit.on = true;
    drawAudit.copies = 0;
    drawAudit.copyMismatches = 0;
    cardRate(s, 'runner', 'now');
    expect(drawAudit.copies).toBe(1);
    expect(drawAudit.copyMismatches).toBe(0);
  });
});
