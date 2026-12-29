/**
 * X-05 red team S7: the order question (rules 9.2.8d) changes nothing by being asked. A self-play game is move for
 * move the same, apart from prompt ids, with and without the question when the AI answers it with option 0, the
 * engine's order. The Runner always does; the Corp prices the orders (src/ai/prompts.ts pricedOrder, a tie keeps option 0), so
 * a game where it finds another order better goes on differently, and is no example. The wider check, 16 games of round 1's pool, is
 * scripts/x05/identical-games.ts (all the same on the X-05 branch, hand-off). Slow: one whole game twice.
 */
import { describe, expect, it } from 'vitest';
import { createInitialGameState, type GameAction, type GameState } from '../src/core';
import { ABILITY_ORDER_STEP, abilityOrderHook } from '../src/core/engine/triggers';
import { deckGameSetup } from '../src/data/decks';
import { ALL_DECKS } from '../scripts/nsg-sample-decks';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';

const strip = (a: GameAction) => JSON.stringify(a).replace(/"promptId":"prompt-\d+",?/, '');
const isOrder = (s: GameState) => {
  const p = s.pendingPrompts[0];
  return !!p && 'source' in p && p.source.step === ABILITY_ORDER_STEP;
};

function play(seed: number, corpId: string, runnerId: string, off: boolean) {
  const deck = (id: string) => ALL_DECKS.find(d => d.id === id)!;
  abilityOrderHook.off = off;
  try {
    const runner = new GameRunner(createInitialGameState(deckGameSetup(seed, deck(corpId), deck(runnerId))), {
      corp: createAgent('corp'),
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

describe('X-05: the order question does not change self-play (red team S7)', () => {
  // Learned round 1 part 7: under the Runner's shipped round 1 table seed 8105's game no longer asks the question, so the
  // seed is re-picked (8100-8117 scanned: 8103, 8108 and 8115 ask it; 8115 the shortest game). Zone odds (hiddenPool.ts
  // zoneAgendas): 8115 no longer asks; 8100-8116 scanned again: 8111 and 8114 ask it, 8114 the shorter game (134 moves).
  // The bare-remote belief (hiddenPool.ts rootAgendaBelief): 8114 no longer asks; 8100-8109 scanned: 8100 and 8106 ask it,
  // 8100 the shorter game (238 moves). Support build 1 (RD1, the support slot): 8100 no longer asks; 8100-8111 scanned:
  // 8103, 8106 and 8109 ask it, 8103 the shortest game (322 moves). The Corp's price of agendas held in HQ (evaluate.ts
  // hqAgendasExposure): 8103 no longer asks; 8100-8112 scanned: 8105 and 8109 ask it, 8105 the shorter game (185 moves). Merged with support build 2 and F268: 8100-8117
  // scanned again, 8105 and 8109 still ask it, 8105 the shorter game (136 moves). The Runner reading ice in front of an
  // asset (evaluate.ts rootPlace, plan.rezPlacement.runnerPlace): 8105 no longer asks; 8100-8117 scanned: 8101, 8103,
  // 8109, 8115 and 8116 ask it (each the same game without it), 8103 the shortest game (247 moves). No ice bump (R-325) with
  // R-328/R-329, on that merge: 8103 no longer asks; 8100-8117 scanned (8109 not finished): 8105, 8108 and 8115 ask it, 8115
  // the shortest game (117 moves). The played cards weighing in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT): 8115 no
  // longer asks; 8100-8117 scanned: 8100, 8102, 8104, 8105, 8108 and 8111 ask it (each the same game without it), 8102 the
  // shortest game (160 moves). Merged with F160: 8102 no longer asks; 8100-8116 scanned (8105, 8108, 8111 not finished):
  // 8100 and 8104 ask it (each the same game without it), 8104 the shorter game (301 moves). Switch cleanup (five Corp
  // plan.rezPlacement parts gone): 8104's game moves once the question is asked; 8100-8117 scanned: 8104, 8105, 8106, 8108 and
  // 8112 ask it, 8105, 8106 and 8108 the same game without it, 8105 the shortest (132 moves). Corp gameplan order: 8105's
  // game moves once the question is asked; 8100-8117 scanned (scripts/gameplan/aog-scan.ts): 8100, 8105, 8106, 8107 and
  // 8109 ask it, 8100, 8106, 8107 and 8109 the same game without it, 8107 the shortest (201 moves). Corp gameplan lot (steal
  // odds to the Corp's next-turn money reads): 8107 no longer asks; 8100-8102, 8106-8108 and 8112-8115 scanned: 8100 and 8106 ask
  // it (each the same game without it), 8100 the shorter (298 moves). Goal-driven Corp gameplan (placement.ts gameplanGoal,
  // the asset line deleted): 8100's game moves once the question is asked; 8100-8117 scanned: 8100, 8103 and 8108 ask it,
  // 8103 alone the same game without it (326 moves)
  // R-388 (b) (a tag priced as if given reads the damage clock's step): the two games take 300 to 318 s alone in a
  // container (282 s on beta before), over the 300 s limit; 420 s, the shared game limit (aiGames.ts)
  // The rez budget on the rez payments owner (iceValues countRezBudget, Mahkota's hosted credits): 8103 no longer asks;
  // 8100-8116 scanned: 8100, 8105, 8108, 8110 and 8111 ask it, 8110 and 8111 the same game without it, 8111 the shorter
  // (255 moves). The old Corp's deletion (SimpleCorpAI plays the Corp): 8111 no longer asks; 8100-8102, 8104 and 8105 scanned: 8100 and 8105 ask it
  // (each the same game without it), 8105 the shorter (68 moves). R-476 (HQ and R&D at the pool's odds, hiddenPool.ts
  // zoneAgendaOdds): 8105 no longer asks; 8100-8108 and 8110 scanned: 8106 and 8108 ask it (each the same game without it),
  // 8108 the shorter (191 moves). Botulus priced once, by its host's ice (iceValues.ts standingCost, trojanRelief): 8108's game
  // runs 475 moves; 8100-8108 and 8110-8117 scanned: 8101, 8105, 8108, 8113 and 8115 ask it, 8105, 8108 and 8113 the same game
  // without it, 8113 the shortest (292 moves). The Runner's own run averages (effectValues.ts RUNNER_PACE): 8113 no longer
  // asks; 8100-8112 and 8114-8117 scanned: 8105, 8109 and 8115 ask it, each the same game without it. 8109 (366 moves):
  // in 8105 and 8115 a Mycoweb rez question answers by the short install chain where the full one stops at its depth cap
  // (promptChain.ts SETTLE_DEPTH), which tests/setup.ts reads as a difference. The Corp's board pays the breakers once with the
  // ice they open (iceValues.ts paidOnIce): 8109 no longer asks; 8100, 8101, 8103, 8105, 8106, 8108, 8110 and 8111 scanned:
  // 8100, 8105, 8110 and 8111 ask it, 8105 and 8110 the same game without it, 8110 the quicker (430 moves, 148 s v 200 s). In
  // 8100 and 8111 the Corp puts Send a Message's rez before Poétrï's install: its own pick (pricedOrder). The unseen ice's odds
  // in the Runner's runs (unseenIce.ts): 8110's game moves once the question is asked; 8100-8102 and 8105-8114 scanned: 8101,
  // 8110 and 8111 ask it, 8101 and 8111 the same game without it, 8111 the shorter (274 moves)
  it('seed 8111, Fashion Lab v Dashing Mad: the same game with and without the question, which is asked', { timeout: 420_000 }, () => {
    const before = play(8111, 'core-fashion-lab', 'core-dashing-mad', true);
    const after = play(8111, 'core-fashion-lab', 'core-dashing-mad', false);
    expect(before.asked).toBe(0);
    expect(after.asked).toBeGreaterThan(0);
    expect(after.moves).toEqual(before.moves);
    expect(after.winner).toBe(before.winner);
  });
});
