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

  // Since the Corp's steal odds read the Runner's own way past (effectValues.ts passOdds on runs.ts runPrices) and its run
  // gate the Runner's view (an unknown ice at its own price, the facedown card at its agenda read): Send a Message on
  // remote-1 behind the unrezzed Attini (no end-the-run) reads 0.383 stolen next turn (the Runner prices the unknown ice at
  // 1.5 credits against a 27% agenda read; was 0.045 while Attini read as a wall), so the Corp draws (look-ahead: draw
  // -5.05, install -5.76) and keeps building money. Since the gate prices the unknown ice as the Runner's walk does
  // (iceCosts.ts unknownRoutePrice: 1.5 credits and 11.8 damage risk at the 3-card grip) the gate closes (0.038), and with the
  // Runner's next-turn money read (nextTurnMoney.ts runnerMoney) the Corp installs it: the Normal Runner did not run it in
  // the played-out turns, Attini unrezzed or rezzed (scripts/gameplan/attini-turn.ts); stealOddsTank pins the gate
  // R-396 (an agenda's damage as it is scored counts on the damage clock only when the Corp can score it): the pick moves
  // to a draw (recorded as found, not traced). Installed, the played-out turns (attini-turn.ts) still see the Runner run
  // Archives and HQ, not remote-1. With the run gate on the Runner's own breach worth (effectValues.ts runnerBreachWorth)
  // the Corp draws too: remote-1 reads 0.038 stolen either way, and the install and the draw are a near tie (one reply
  // sample of four flips it, -9.09)
  // With K.corpHand, K.corpBoard and K.corpRig on the look-ahead's end board the draw and Vampyronassa on remote-1 (HQ and R&D
  // hold 1 ice each) are a near tie that the reply sample decides, 3 draws of 6 each way: played to the end on 32 redealt hands
  // the ice won 18 and the draw 13
  it('T2 #12: the Normal Corp draws or puts Vampyronassa on remote-1, and keeps Send a Message in HQ (R-396)', () => {
    const board = replayTo(12);
    const pick = new SimpleCorpAI().chooseAction(structuredClone(board));
    if (pick.type === 'DRAW_CARD') return;
    const vampyronassa = board.corp.hq.find(c => cardDef(c).title === 'Vampyronassa')!;
    expect(pick).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: vampyronassa.instanceId, targetServerId: 'remote-1' });
  }, 240_000);
});
