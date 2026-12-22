/**
 * Judge check, part 2 (measurement only): plays each option of the recorded decisions (record.ts) to the end of the game
 * with the normal agents on both sides. For each deal the cards the Corp can't see and R&D's order are dealt again
 * (guessHidden), the same deal for every option. One JSON line a decision and deal: per option the winner, the points and
 * the look-ahead's own leaf at every later Corp turn start.
 *
 *   SHARD=0/256 ARGS="games=512 rate=0.125 deals=8" bun scripts/judge-check/run.ts          record and play
 *   SHARD=0/256 ARGS="file=scripts/judge-check/boards.jsonl.gz from=8 deals=24" bun scripts/judge-check/run.ts   play a file's decisions
 */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { GameAction, GameState, createInitialGameState, executeAction, isLegalAction } from '../../src/core';
import { createAgent } from '../../src/ai';
import { SimpleCorpAI } from '../../src/ai/simpleCorp';
import { GameRunner } from '../../src/ai/playout';
import { guessHidden } from '../../src/ai/runnerReply';
import { deckGameSetup } from '../../src/data/decks';
import { deckNamed, facts, leafParts } from './lib';
import { recordGame } from './record';

/** A decision with the game's moves up to it. `take`: the options to play (all when left out). */
interface Board { id: string; seed: number; corp: string; runner: string; hits: unknown; options: { a: GameAction }[]; moves: GameAction[]; take?: number[]; from?: number; deals?: number }

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const arg = (k: string, d: number) => Number(ARGS.match(new RegExp(`(?:^|\\s)${k}=(\\d+)`))?.[1] ?? d);
const FROM = arg('from', 0), DEALS = arg('deals', 8);
const file = ARGS.match(/file=(\S+)/)?.[1], games = arg('games', 0);
// With a file its decisions, shared out by decision and deal; else this shard's own games are played first and theirs
const boards: Board[] = file
  ? gunzipSync(readFileSync(file)).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as Board)
  : Array.from({ length: games }, (_, q) => q).filter(q => q % shards === shard).flatMap(q => recordGame(q) as unknown as Board[]);

function play(start: GameState, first: GameAction, hits: unknown) {
  const corp = new SimpleCorpAI();
  (corp as unknown as { hitLog: unknown }).hitLog = structuredClone(hits);
  const g = new GameRunner(executeAction(start, first), { corp, runner: createAgent('runner', 'normal') });
  const track: number[][][] = [];
  let was = g.state.activePlayer;
  for (let i = 0; i < 20000 && !g.state.winner; i++) {
    if (!g.step()) break;
    const s = g.state;
    // The point the look-ahead's reply stops at: the Runner's turn is over and the Corp is the active player
    if (s.activePlayer === 'corp' && was === 'runner' && !s.winner)
      track.push([leafParts(s), facts(s)]);
    was = s.activePlayer;
  }
  const e = g.state;
  return { w: e.winner === 'corp' ? 1 : 0, over: !!e.winner, cs: e.corp.score, rs: e.runner.score, end: e.turnNumber, track };
}

let job = 0;
for (let k = 0; k < Math.max(0, ...boards.map(b => b.deals ?? DEALS)); k++)
  for (const b of boards) {
    if (k >= (b.deals ?? DEALS)) continue;
    if (file && job++ % shards !== shard) continue;
    const deal = (b.from ?? FROM) + k;
    let s: GameState = { ...createInitialGameState(deckGameSetup(b.seed, deckNamed(b.corp), deckNamed(b.runner))), stops: { corp: 'ai', runner: 'ai' } };
    for (const m of b.moves) s = executeAction(s, m);
    const dealt = guessHidden(s, 1000 + deal);
    const t = performance.now();
    const res = b.options.map((o, i) => (b.take && !b.take.includes(i) ? null : !isLegalAction(dealt, o.a) ? 'illegal' : play(dealt, o.a, b.hits)));
    console.log(JSON.stringify({ kind: 'deal', id: b.id, k: deal, ms: Math.round(performance.now() - t), res }));
  }
