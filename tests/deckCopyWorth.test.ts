import { afterEach, describe, expect, it } from 'vitest';
import { createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { drawAudit } from '../src/ai/handValues';

// The deck's average card (handValues.ts drawWorth's per-board sum, deckSum) prices each card once per board and serves
// its copies the first copy's worth. With the audit on, every copy is priced again for itself: none may differ, on
// either side's deck, through both AIs' decisions.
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
      for (let i = 0; i < 40 && game.step(); i++);
    }
    expect(drawAudit.copies).toBeGreaterThan(100);
    expect(drawAudit.copyMismatches).toBe(0);
  }, 300_000);
});
