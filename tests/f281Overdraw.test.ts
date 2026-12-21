import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameAction, GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * Tracker F281 (Jeff's playtest #107 T4; netrunner-ai/playtests/report-107-review.md finding 3, trace
 * netrunner-ai/fixes/corp-1215/laneA/trace.md): with 10 credits the Corp drew three times from 4 cards, then discarded
 * Boto and La Costa Grid at its hand size (rule 5.6.3a). The discard was priced (turnPlanner.ts discardStep); the second
 * draw won because Boto was offered only behind, at remote-1, and the third on one of four reply samples. Fixed by F279
 * (Boto offered at HQ, R&D and a new remote; a switch then, part of the gameplan order now): on beta 8885f25 #31 installs Boto in 23 of 24 deals and #32
 * La Costa Grid in 24 of 24. Move numbers index the fixture's moves (the board before that move).
 */
interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}
const saved: Saved = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-107.json', import.meta.url), 'utf8'));
function replayTo(at: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (let i = 0; i < at; i++) s = executeAction(s, saved.moves[i]);
  return s;
}

describe('F281 (#107 T4): the Corp does not draw past its hand size', () => {
  for (const [at, cards] of [[31, 5], [32, 6]] as const) {
    it(`#${at}: ${cards} cards in HQ, 10 credits: no draw`, { timeout: 300_000 }, () => {
      const s = replayTo(at);
      expect(s.corp.hq).toHaveLength(cards);
      expect(new SimpleCorpAI().chooseAction(structuredClone(s)).type).not.toBe('DRAW_CARD');
    });
  }
});
