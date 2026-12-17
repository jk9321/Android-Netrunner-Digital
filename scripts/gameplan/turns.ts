import { readFileSync } from 'node:fs';
import { GameAction, GameState, createInitialGameState, executeAction } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
const saved = JSON.parse(readFileSync(process.env.GAME!, 'utf8')) as { config: { seed: number; corpDeck: never; runnerDeck: never }; startStops?: GameState['stops']; moves: GameAction[] };
let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
if (saved.startStops) s = { ...s, stops: saved.startStops };
let last = -1;
for (let i = 0; i < saved.moves.length; i++) {
  if (s.activePlayer === 'corp' && s.phase === 'corp_turn' && s.corp.clicks > 0 && !s.activeRun && s.turnNumber !== last && saved.moves[i].type !== 'START_TURN') { console.log(i, 'T' + s.turnNumber, 'corp', s.corp.clicks, 'cl', s.corp.credits, 'cr', 'fdArch', s.corp.archives.faceDown.length); last = s.turnNumber; }
  s = executeAction(s, saved.moves[i]);
}
