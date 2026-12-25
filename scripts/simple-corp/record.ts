/**
 * Plays fixed deals and writes every game as a replayable record (the bug-report shape: config, startStops, moves),
 * so counts and traces read recorded games instead of playing them again. Decks are named, not copied: look them up
 * in standardPool.ts or core-damage-decks.ts by `config.corp` / `config.runner`. Measurement only.
 *
 *   DEALS=scripts/simple-corp/std-deals.json SHARD=0/256 OUT_DIR=out bun scripts/simple-corp/record.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { GameAction, createInitialGameState, executeAction } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { CORE_DAMAGE_DECKS } from './core-damage-decks';

const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const ARGS = process.env.ARGS ?? '';
const deals = JSON.parse(readFileSync(process.env.DEALS ?? ARGS.match(/deals=(\S+)/)?.[1] ?? 'scripts/simple-corp/std-deals.json', 'utf8')) as [number, string, string][];
const out = process.env.OUT_DIR ?? 'out';
mkdirSync(out, { recursive: true });
const deck = (name: string) => {
  const d = [...STANDARD_POOL_DECKS, ...CORE_DAMAGE_DECKS].find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const startStops = { corp: 'ai', runner: 'ai' } as const;
const rows: string[] = [];
for (const [seed, corp, runner] of deals.slice(0, Number(process.env.N ?? deals.length)).filter((_, i) => i % shards === shard)) {
  const start = { ...createInitialGameState(deckGameSetup(seed, deck(corp) as never, deck(runner) as never)), stops: startStops };
  const game = new GameRunner(start, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const moves: GameAction[] = [];
  while (!game.state.winner && moves.length < 20000 && game.step()) moves.push(game.last!);
  const s = game.state;
  // The record must rebuild the game it came from
  const again = moves.reduce(executeAction, start as typeof s);
  if (again.winner !== s.winner || again.turnNumber !== s.turnNumber || again.corp.score !== s.corp.score) throw new Error(`seed ${seed}: the moves do not replay`);
  rows.push(JSON.stringify({ config: { seed, corp, runner }, winner: s.winner, turns: s.turnNumber, corpPts: s.corp.score, runnerPts: s.runner.score, startStops, moves }));
  writeFileSync(`${out}/games-${shard}.jsonl`, rows.join('\n') + '\n');
}
console.log(`${rows.length} games`);
