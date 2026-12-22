/**
 * Forward test of the waiting turns (tracker F332; boards.jsonl): the agenda installed into the iced open remote against the
 * recorded play, both sides then played to the end by the normal agents. For each deal the cards the Corp can't see and R&D's
 * order are dealt again (guessHidden), the same deal for both answers. One JSON line a board and deal. Measurement only.
 *
 *   ARGS="deals=12" SHARD=0/256 bun scripts/f332-forward/run.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, createInitialGameState, executeAction } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { guessHidden } from '../../src/ai/runnerReply';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

interface Board {
  id: string;
  config: { seed: number; corp: string; runner: string };
  startStops: GameState['stops'];
  /** The recorded moves up to the board. */
  moves: GameAction[];
  install: GameAction;
  recorded: GameAction;
}

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = Number((process.env.ARGS ?? '').match(/deals=(\d+)/)?.[1] ?? 12);
const boards = readFileSync('scripts/f332-forward/boards.jsonl', 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Board);
const deckNamed = (name: string) => {
  const deck = STANDARD_POOL_DECKS.find(d => d.name === name);
  if (!deck) throw new Error('no deck ' + name);
  return deck;
};

/** `first` played on the board, then both sides to the end; the Runner's points gained by the Corp's next turn beside the result. */
function playOn(board: GameState, first: GameAction) {
  const game = new GameRunner(executeAction(board, first), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let lost: number | undefined;
  for (let i = 0; i < 20000 && !game.state.winner; i++) {
    if (!game.step()) break;
    if (lost === undefined && game.state.turnNumber > board.turnNumber) lost = game.state.runner.score - board.runner.score;
  }
  const end = game.state;
  return { win: end.winner === 'corp' ? 1 : 0, over: !!end.winner, corp: end.corp.score, runner: end.runner.score, lost: lost ?? end.runner.score - board.runner.score, turn: end.turnNumber };
}

for (let k = 0, job = 0; k < deals; k++)
  for (const b of boards) {
    if (job++ % shards !== shard) continue;
    let state: GameState = { ...createInitialGameState(deckGameSetup(b.config.seed, deckNamed(b.config.corp), deckNamed(b.config.runner))), stops: b.startStops };
    for (const move of b.moves) state = executeAction(state, move);
    const dealt = guessHidden(state, k);
    console.log(JSON.stringify({ id: b.id, k, install: playOn(dealt, b.install), wait: playOn(dealt, b.recorded) }));
  }
