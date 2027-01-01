import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

/**
 * Jeff's playtest #107 (netrunner-ai/playtests/report-107-review.md finding 1; tracker F279): the Corp stacked 5 ice on
 * its scoring remote while HQ and R&D kept 1 each, and the Runner won off R&D. The ice redirect sent every remote ice
 * to the scoring remote while it did not hold, as the card's only candidate. Since the corp gameplan fold an ice install
 * is offered at every server and the order's sections rank them (the scoring remote's ice first while it does not hold,
 * the 2-a-line cap letting HQ's in); the look-ahead weighs them. Rules: ice costs 1 credit per ice already protecting the
 * server (8.5.11a).
 * Move numbers index the fixture's moves (the board before that move).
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

describe('F279 (#107): ice is offered at every server, the scoring remote first while it does not hold', () => {

  // The Corp keeps no credits for the empty scoring remote where no rez it can pay for holds it (simpleCorp.ts remoteMoney), so it
  // ices remote-1 a second time and installs Send a Message behind it. Played on to turn 6 over 46 reshuffled deals, that
  // turn is 1.37 ± 1.23 agenda points better than the draw and the credit
  it('T2 #12: the Normal Corp ices the scoring remote a second time', () => {
    const board = replayTo(12);
    const pick = new SimpleCorpAI().chooseAction(structuredClone(board));
    expect(pick).toMatchObject({ type: 'INSTALL_CARD', targetServerId: 'remote-1' });
    const card = board.corp.hq.find(c => 'cardInstanceId' in pick && c.instanceId === pick.cardInstanceId);
    expect(card && cardDef(card).title).toBe('Vampyronassa');
  }, 240_000);
});
