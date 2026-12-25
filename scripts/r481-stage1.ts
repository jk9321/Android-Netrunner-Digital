/**
 * R-481 stage 1: the frozen AU Co. script (12bacbb9, scripts/au-co-plan) on fresh deals against this tree's Runner, one
 * JSON line a game with its moves, so every count is made afterwards from the same games. Run once on beta, once on the build.
 *   ARGS="from=49100000 n=1080" SHARD=0/256 bun scripts/r481-stage1.ts        (corp=own: today's Corp instead of the script)
 */
import { createInitialGameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { Plan, corps, runners } from './au-co-plan/lib';

const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [k, n] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const BASE = +arg('from', '49100000');
for (let i = 0; i < +arg('n', '1080'); i++) {
  if (i % n !== k) continue;
  const corp = corps[i % 3] as any;
  const runner = runners[Math.floor(i / 3) % runners.length] as any;
  const s0 = createInitialGameState(deckGameSetup(BASE + i, corp, runner));
  const t0 = performance.now();
  const g = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } } as any, { corp: arg('corp', 'plan') === 'plan' ? new Plan() : new SimpleCorpAI(), runner: createAgent('runner', 'normal') });
  const moves: unknown[] = [];
  for (let j = 0; j < 20000 && !g.state.winner && g.step(); j++) moves.push(g.last);
  const s = g.state;
  console.log(JSON.stringify({ i, seed: BASE + i, corp: corp.id, runner: runner.id, winner: s.winner, why: s.winReason, turns: s.turnNumber, rp: s.runner.score, cp: s.corp.score, ms: Math.round(performance.now() - t0), moves }));
}
