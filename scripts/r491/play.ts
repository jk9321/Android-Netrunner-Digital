/**
 * R-491: with search=1 each game's Runner turns are searched for missed steals too (search.ts), one more line a turn.
 * R-491: games of one Runner list against every open Corp of the Standard pool, one JSON line a game with its moves. Measurement only.
 *   ARGS="from=48340000 per=10" SHARD=0/64 bun scripts/r491/play.ts
 */
import type { GameAction } from '../../src/core';
import { createInitialGameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { analyse } from './search';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const from = Number(arg('from', '48340000'));
const per = Number(arg('per', '10'));
// Lists held back from all reading are not played
const HELD = ['std-a-perfect-flag', 'std-nobody-has-to-drown', 'std-twink-by-the-pool'];
const pool = STANDARD_POOL_DECKS;
if (HELD.some(id => !pool.some(d => d.id === id))) throw new Error('held-back list missing');
const runner = pool.find(d => d.id === arg('runner', 'std-umbrella-supremacy'))!;
const corps = pool.filter(d => d.side === 'corp' && !HELD.includes(d.id));
// Deal i goes to Corp i % corps.length; the step of 7 spreads each Corp's deals over the machines
for (let i = 0; i < corps.length * per; i++) {
  if ((i * 7) % (corps.length * per) % shards !== shard) continue;
  const corp = corps[i % corps.length];
  const g = new GameRunner({ ...createInitialGameState(deckGameSetup(from + i, corp, runner)), stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const moves: GameAction[] = [];
  for (let k = 0; k < 20000 && !g.state.winner && g.step(); k++) moves.push(g.last!);
  const s = g.state;
  const row = { seed: from + i, corp: corp.id, runner: runner.id, win: s.winner, why: s.winReason, rp: s.runner.score, cp: s.corp.score, turns: s.turnNumber, moves };
  console.log(JSON.stringify(row));
  if (arg('search', '')) analyse(row, 600, x => console.log(JSON.stringify(x)));
}
