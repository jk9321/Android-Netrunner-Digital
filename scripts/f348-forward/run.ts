/**
 * Forward test of the hidden draw operations (tracker F348; boards.jsonl.gz): the draw operation the engine step's one card hid,
 * against the recorded play, both sides then played to the end by the normal agents. For each deal the cards the Corp can't
 * see and R&D's order are dealt again (guessHidden), the same deal for both answers. One JSON line a board and deal.
 * Measurement only; the boards' rule is in netrunner-ai/redesign/bars/f348-draw-ops.md (project files).
 *
 *   ARGS="deals=8" SHARD=0/256 bun scripts/f348-forward/run.ts
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { GameAction, GameState, createInitialGameState, executeAction, isLegalAction } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { guessHidden } from '../../src/ai/runnerReply';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

interface Board {
  id: string;
  /** A: the look-ahead takes the operation when offered. C: the recorded play is a click for a credit. */
  set: 'A' | 'C';
  config: { seed: number; corp: string; runner: string };
  startStops: GameState['stops'];
  /** The recorded moves up to the board. */
  moves: GameAction[];
  op: GameAction;
  recorded: GameAction;
}

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = Number((process.env.ARGS ?? '').match(/deals=(\d+)/)?.[1] ?? 8);
const boards = gunzipSync(readFileSync('scripts/f348-forward/boards.jsonl.gz')).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Board);
const deckNamed = (name: string) => {
  const deck = STANDARD_POOL_DECKS.find(d => d.name === name);
  if (!deck) throw new Error('no deck ' + name);
  return deck;
};

/** `first` played on the board, then both sides to the end. */
function playOn(board: GameState, first: GameAction) {
  const game = new GameRunner(executeAction(board, first), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let i = 0; i < 20000 && !game.state.winner; i++) if (!game.step()) break;
  const end = game.state;
  return { win: end.winner === 'corp' ? 1 : 0, over: !!end.winner, corp: end.corp.score, runner: end.runner.score, turn: end.turnNumber };
}

for (let k = 0, job = 0; k < deals; k++)
  for (const b of boards) {
    if (job++ % shards !== shard) continue;
    let state: GameState = { ...createInitialGameState(deckGameSetup(b.config.seed, deckNamed(b.config.corp), deckNamed(b.config.runner))), stops: b.startStops };
    for (const move of b.moves) state = executeAction(state, move);
    const dealt = guessHidden(state, k);
    if (!isLegalAction(dealt, b.op) || !isLegalAction(dealt, b.recorded)) {
      console.log(JSON.stringify({ id: b.id, set: b.set, k, illegal: true }));
      continue;
    }
    console.log(JSON.stringify({ id: b.id, set: b.set, k, op: playOn(dealt, b.op), rec: playOn(dealt, b.recorded) }));
  }
