/**
 * X-05 S7: self-play games are move for move the same, apart from prompt ids, with and without the order question
 * (part b, rules 9.2.8d) when the AI answers it with option 0. Prints one line per game: actions, order questions
 * asked, the two times, and SAME or DIFF (with the first differing move).
 *
 *   npx vite-node scripts/x05/identical-games.ts -- [games=12] [from=0]
 *
 * SHARD=i/n plays every n-th game. Decks: the starters, NSG samples and NRDB test decks (round 1's pool).
 */
import { createInitialGameState, type GameAction, type GameState } from '../../src/core';
import { ABILITY_ORDER_STEP, abilityOrderHook } from '../../src/core/engine/triggers';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';

const [gamesArg, fromArg] = process.argv.slice(2).filter(a => a !== '--');
const games = Number(gamesArg ?? 12);
const from = Number(fromArg ?? 0);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const pool = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const corps = pool.filter(d => d.side === 'corp');
const runners = pool.filter(d => d.side === 'runner');

const strip = (a: GameAction) => JSON.stringify(a).replace(/"promptId":"prompt-\d+",?/, '');
const isOrder = (s: GameState) => {
  const p = s.pendingPrompts[0];
  return !!p && 'source' in p && p.source.step === ABILITY_ORDER_STEP;
};

function play(seed: number, c: (typeof pool)[number], r: (typeof pool)[number], off: boolean) {
  abilityOrderHook.off = off;
  const runner = new GameRunner(createInitialGameState(deckGameSetup(seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const moves: string[] = [];
  let asked = 0;
  const t = performance.now();
  let error = '';
  try {
    for (let n = 0; n < 4000; n++) {
      const order = isOrder(runner.state);
      if (!runner.step()) break;
      if (order) asked++;
      else moves.push(strip(runner.last!));
    }
  } catch (e) {
    error = `${e}`.slice(0, 80);
  }
  abilityOrderHook.off = false;
  return { moves, asked, ms: performance.now() - t, winner: runner.state.winner ?? '-', error };
}

for (let g = from; g < from + games; g++) {
  if (g % shards !== shard) continue;
  const c = corps[(g * 7) % corps.length];
  const r = runners[(g * 5 + 3) % runners.length];
  const seed = 8100 + g;
  const before = play(seed, c, r, true);
  const after = play(seed, c, r, false);
  const at = before.moves.findIndex((m, i) => m !== after.moves[i]);
  const same = at < 0 && before.moves.length === after.moves.length && before.error === after.error;
  console.log(
    `${seed} ${c.id} v ${r.id}: ${before.moves.length} moves, ${after.asked} asked, ${(before.ms / 1000).toFixed(1)}s -> ${(after.ms / 1000).toFixed(1)}s ${
      same ? 'SAME' : `DIFF at ${at}: ${before.moves[at]?.slice(0, 100)} | ${after.moves[at]?.slice(0, 100)}`
    }${before.error ? ` CRASH ${before.error}` : ''}`
  );
}
