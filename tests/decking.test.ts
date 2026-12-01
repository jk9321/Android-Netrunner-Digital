import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cardDef, GameState } from '../src/core';
import { agendaOdds } from '../src/ai/effectValues';
import { sideCards } from '../src/ai/valueModel';

/**
 * Thread "Find why self-play games end decked" (2026-11-06), from Gemini's analysis. Position: self-play deal 2172
 * (Peculiarity vs The Catalyst), the Runner's turn 23, late game with 7 rezzed cards on the board.
 * Untangle U5 V1-5 (arm Ab, brief u5-v1-one-pool.md rev 1): plan.unseenOdds's shape is the one hidden-card pool's own
 * count (hiddenPool.ts centralOdds), and its switch is deleted: installed ice and open root cards are out of the count.
 */
const position = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/empty-grip-runner.json', import.meta.url), 'utf8'));

describe('agenda odds leave out cards seen not to be agendas (the one pool, V1-5)', () => {
  it('installed ice and rezzed root cards leave the pool', () => {
    const s = position();
    const deck = sideCards(s, 'corp');
    const agendas = deck.filter(c => cardDef(c).type_code === 'agenda').length;
    const scored = [...s.corp.scoreArea, ...s.runner.scoreArea].filter(c => cardDef(c).side_code === 'corp');
    // The decklist count the switch left on when off: every card not scored, stolen or faceup in Archives
    const decklist = (agendas - scored.length) / (deck.length - scored.length - s.corp.archives.faceUp.length);
    const { odds, unseen } = agendaOdds(s);
    expect(odds).toBeGreaterThan(decklist * 1.3);
    const open = Object.values(s.corp.servers).flatMap(sv => [...sv.ice, ...sv.root.filter(c => c.isRezzed)]).length;
    expect(unseen).toBeLessThanOrEqual(deck.length - scored.length - s.corp.archives.faceUp.length - open);
  });
});
// The tankNoEtr describe (protectionCost) went with the ranking's hold count (Step 4 Stage C7): the hold owner
// (corp/hold.ts) counts only run-ending subroutines (iceCreditNeed), so no tank price reaches it
