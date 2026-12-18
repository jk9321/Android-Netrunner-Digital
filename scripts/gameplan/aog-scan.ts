/**
 * Re-picks tests/abilityOrderGames.test.ts's seed: for each seed in SEEDS (comma list), Fashion Lab v Dashing Mad played
 * with and without the order question; prints whether it is asked and whether the game is the same move for move.
 */
import { createInitialGameState, type GameAction, type GameState } from '../../src/core';
import { ABILITY_ORDER_STEP, abilityOrderHook } from '../../src/core/engine/triggers';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';

const strip = (a: GameAction) => JSON.stringify(a).replace(/"promptId":"prompt-\d+",?/, '');
const isOrder = (s: GameState) => {
  const p = s.pendingPrompts[0];
  return !!p && 'source' in p && p.source.step === ABILITY_ORDER_STEP;
};
function play(seed: number, off: boolean) {
  const deck = (id: string) => ALL_DECKS.find(d => d.id === id)!;
  abilityOrderHook.off = off;
  try {
    const runner = new GameRunner(createInitialGameState(deckGameSetup(seed, deck('core-fashion-lab'), deck('core-dashing-mad'))), {
      corp: createAgent('corp', 'normal'),
      runner: createAgent('runner', 'normal'),
    });
    const moves: string[] = [];
    let asked = 0;
    for (let n = 0; n < 4000; n++) {
      const order = isOrder(runner.state);
      if (!runner.step()) break;
      if (order) asked++;
      else moves.push(strip(runner.last!));
    }
    return { moves, asked, winner: runner.state.winner };
  } finally {
    abilityOrderHook.off = false;
  }
}
for (const seed of (process.env.SEEDS ?? '').split(',').map(Number)) {
  const t = Date.now();
  const before = play(seed, true);
  const after = play(seed, false);
  const same = before.asked === 0 && JSON.stringify(after.moves) === JSON.stringify(before.moves) && after.winner === before.winner;
  console.log(JSON.stringify({ seed, asked: after.asked, same, moves: before.moves.length, secs: Math.round((Date.now() - t) / 1000) }));
}
