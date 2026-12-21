import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameState, cardDef, executeAction } from '../src/core';
import { tuning } from '../src/ai/synergy';

/**
 * Jeff (2026-11-05): the Corp should build econ before it sets up ice and scores. A held money operation was counted
 * twice: as a card in HQ and, through moneyReach, as half its net gain on the credit slide. Playing it gave up both
 * for credits the slide had partly counted already, so Hedge Fund at 5 credits scored below a click for a credit.
 * plan.heldMoney leaves the card moneyReach counts out of HQ's worth.
 *
 * Position: the Petty Cash fixture (deal 906, the Corp's turn 4: 3 credits, HQ Seamless Launch, Petty Cash,
 * Nanomanagement, Bumi 1.0, Spin Doctor), without a special case for Petty Cash (plan.pettyCashFirst, deleted in Stage C7): the
 * general fix alone plays Petty Cash rather than clicking for a credit.
 */
function play(): GameState {
  let s: GameState = JSON.parse(readFileSync(new URL('./fixtures/petty-cash-first.json', import.meta.url), 'utf8'));
  s.log = [];
  const corp = new SimpleCorpAI();
  for (let i = 0; i < 12 && s.activePlayer === 'corp'; i++) s = executeAction(s, corp.chooseAction(s));
  return s;
}
const inHq = (s: GameState) => s.corp.hq.map(c => cardDef(c).title);

describe('a held money operation is counted once (plan.heldMoney)', () => {
  it('plays Petty Cash without the Petty Cash special case', { timeout: 30_000 }, () => {
    // On STEAL.run's steal odds (the Corp's threat model, deleted 2026-11-16, made this turn a near tie: Petty Cash's line
    // 0.03 behind a credit click, flagged in the item 3 hand-off)
    // plan.hiddenDraws (S6) off: on one guess of R&D the turn ends on a click for a credit (pettyCashFirst.test.ts)
    tuning.plan.hiddenDraws = false;
    try {
      const s = play();
      expect(inHq(s)).not.toContain('Petty Cash');
    } finally {
      tuning.plan.hiddenDraws = true;
    }
  });
});
