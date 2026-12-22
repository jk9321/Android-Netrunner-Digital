/**
 * Forward test of the forced trade turns (boards.jsonl): the forced line against the recorded turn, hidden cards dealt again for
 * each sample, the same deals for both, then both sides by their rules to the end. One JSON line a board. Measurement only.
 *
 *   SHARD=0/64 bun scripts/f336-forward/run.ts
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, executeAction } from '../../src/core';
import '../../src/ai';
import { boardAt, playOn } from './fwd';
import type { Rec } from './common';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const samples = Number((process.env.ARGS ?? '').match(/samples=(\d+)/)?.[1] ?? 8);
const lines = <T>(name: string) => readFileSync(`scripts/f336-forward/${name}.jsonl`, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as T);
const games = new Map(lines<Rec>('games').map(r => [r.config.seed, r]));
lines<{ seed: number; at: number }>('boards').forEach((board, i) => {
  if (i % shards !== shard) return;
  const game = games.get(board.seed)!;
  const start = boardAt(game, board.at);
  const recorded: GameAction[] = [];
  let state: GameState = start;
  for (let j = board.at; j < game.moves.length && !state.winner && state.turnNumber === start.turnNumber && state.activePlayer === 'corp'; j++) {
    recorded.push(game.moves[j]);
    state = executeAction(state, game.moves[j]);
  }
  const a: number[] = [];
  const b: number[] = [];
  let points = 0;
  for (let k = 0; k < samples; k++) {
    const forced = playOn(start, k, []);
    const today = playOn(start, k, recorded);
    a.push(forced.win);
    b.push(today.win);
    points += forced.diff - today.diff;
  }
  console.log(JSON.stringify({ ...board, a, b, points: points / samples }));
});
