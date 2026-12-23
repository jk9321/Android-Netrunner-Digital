/**
 * Top-Down Solutions line, step 1 (short-list/f372-wide-lists/top-down-line.md): records new games on today's beta and
 * marks the boards by the plan's rule: a Corp main-phase decision on turns 2 to 10 where today's Corp clicks for a
 * credit while a Top-Down Solutions in HQ can be played, on a Corp turn with no score. One JSON line a game (the deal,
 * every move, the boards' move indices, and the one picked by the seed). Measurement only; resumable (OUT is appended).
 *
 *   DEALS=scripts/simple-corp/top-down-record-deals.json SHARD=0/4 OUT=out/td-0.jsonl bun scripts/simple-corp/top-down-boards.ts
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { GameAction, GameState, actingSide, activePrompt, cardDef, createInitialGameState, executeAction, getLegalActions } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { WIDE_LIST_DECKS } from './wide-lists-decks';

export const TOP_DOWN = 'Top-Down Solutions';
const DECKS = [...STANDARD_POOL_DECKS, ...WIDE_LIST_DECKS];
export const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
/** A main-phase Corp decision: its turn, no prompt, no run, no turn-start step. */
export const corpMain = (s: GameState) => actingSide(s) === 'corp' && s.activePlayer === 'corp' && s.phase === 'corp_turn' && !s.activeRun && !activePrompt(s) && !s.turnStep && s.corp.clicks > 0;
/** A legal play of a Top-Down Solutions from HQ. */
export const topDownPlay = (s: GameState): GameAction | undefined =>
  getLegalActions(s, 'corp').find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && s.corp.hq.some(c => c.instanceId === a.cardInstanceId && cardDef(c).title === TOP_DOWN));
/** Rebuild the board before move `at` of a recorded game. */
export function boardAt(g: { seed: number; corp: string; runner: string; moves: GameAction[] }, at: number): GameState {
  let s: GameState = { ...createInitialGameState(deckGameSetup(g.seed, deckNamed(g.corp) as never, deckNamed(g.runner) as never)), stops: { corp: 'ai', runner: 'ai' } };
  for (let i = 0; i < at; i++) s = executeAction(s, g.moves[i]);
  return s;
}

if (import.meta.main) {
  const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
  const deals = JSON.parse(readFileSync(process.env.DEALS!, 'utf8')) as [number, string, string][];
  const out = process.env.OUT!;
  const done = new Set(existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l).seed) : []);
  for (const [seed, corp, runner] of deals.filter((_, i) => i % shards === shard)) {
    if (done.has(seed)) continue;
    const t0 = Date.now();
    const start = { ...createInitialGameState(deckGameSetup(seed, deckNamed(corp) as never, deckNamed(runner) as never)), stops: { corp: 'ai', runner: 'ai' } } as GameState;
    const game = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const moves: GameAction[] = [];
    const marks: { at: number; turn: number }[] = [];
    const scoredTurns = new Set<number>();
    while (!game.state.winner && moves.length < 20000) {
      const s = game.state;
      const mark = corpMain(s) && s.turnNumber >= 2 && s.turnNumber <= 10 && !!topDownPlay(s);
      const before = s.corp.score;
      if (!game.step()) break;
      const a = game.last!;
      if (s.activePlayer === 'corp' && game.state.corp.score > before) scoredTurns.add(s.turnNumber);
      if (mark && a.type === 'GAIN_CREDIT' && a.player === 'corp') marks.push({ at: moves.length, turn: s.turnNumber });
      moves.push(a);
    }
    const boards = marks.filter(m => !scoredTurns.has(m.turn));
    const pick = boards.length ? boards[seed % boards.length].at : null;
    appendFileSync(out, JSON.stringify({ seed, corp, runner, winner: game.state.winner, turns: game.state.turnNumber, boards: boards.map(b => b.at), pick, moves, secs: (Date.now() - t0) / 1000 }) + '\n');
  }
}
