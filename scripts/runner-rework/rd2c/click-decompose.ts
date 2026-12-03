/**
 * R-D 2c: at one Runner main board (DEAL='<corp>/<runner>/<seed>', T=<turn>, K=<clicks at the board>), evaluate (viewer
 * runner) and each rezzed ice's iceWorth at Runner clicks 0..4, so a click's price in evaluate can be split into the ice's
 * part and the rest. Measurement only.
 */
import { GameState, cardDef, createInitialGameState } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { asSide } from '../../../src/ai/pricing';
import { inDecision } from '../../../src/ai/handValues';
import { corpBoardValue, evaluate, handAndClicks, sideStrength, tagsWorth } from '../../../src/ai/evaluate';
import { iceWorth } from '../../../src/ai/iceValues';
import { runnerDecisionView } from '../../../src/ai/turnPlanner';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';

const POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const [cn, rn, seed] = (process.env.DEAL ?? '').split('/');
const T = Number(process.env.T), K = Number(process.env.K ?? 4);
const r2 = (x: number) => Math.round(x * 100) / 100;
const c = POOL.find(x => x.side === 'corp' && x.name === cn)!;
const r = POOL.find(x => x.side === 'runner' && x.name === rn)!;
const g = new GameRunner(createInitialGameState(deckGameSetup(Number(seed), c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const mainOf = (s: GameState) => !s.winner && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && (!s.priority || s.priority.holder === 'runner');
for (let i = 0; i < 8000 && !g.state.winner; i++) {
  const s = g.state;
  if (s.turnNumber === T && mainOf(s) && s.runner.clicks === K) {
    console.log(`T${T} k=${K} ${s.runner.credits}c grip ${s.runner.grip.length} tags ${s.runner.tags}`);
    for (let k = 0; k <= 4; k++) {
      const b = runnerDecisionView({ ...s, runner: { ...s.runner, clicks: k } });
      asSide('runner', () =>
        inDecision(b, 'runner', () => {
          const ice = Object.values(b.corp.servers).flatMap(v => v.ice.map(x => `${cardDef(x).title}${x.isRezzed ? '*' : ''}@${v.id}=${r2(iceWorth(b, x, 'runner'))}`));
          console.log(`  clicks ${k}: evaluate ${r2(evaluate(b, 'runner'))} runner ${r2(sideStrength(b, 'runner', 'runner'))} (hand+clicks ${r2(handAndClicks(b, 'runner', 'runner'))}, tags ${r2(tagsWorth(b, 'runner'))}) corp ${r2(sideStrength(b, 'corp', 'runner'))} (board ${r2(corpBoardValue(b, 'runner'))}) | ${ice.join(' ')}`);
        }),
      );
    }
    break;
  }
  if (!g.step()) break;
}
