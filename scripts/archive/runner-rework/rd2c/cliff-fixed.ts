/**
 * R-D 2c rev 1 (red team S2): one Runner main board (DEAL, T, K), dealt ONCE (runnerDecisionView), then the Runner's
 * clicks varied 0..4 on that one view: evaluate, the Corp board's ice sum and the rest, and each server's stealOdds and
 * runSuccess. The game is played on beta, or with PLAY=1 on rev 0's prototype (the red team's PLAYC1 game); ARM chooses only what the reads use: ARM=0 beta, 1 iceWorth on
 * the later-turns board, 2 also stealOdds and runSuccess on it. Measurement only (the prototype lives in the working tree).
 */
import { GameState, cardDef, createInitialGameState } from '../../../../src/core';
import { createAgent } from '../../../../src/ai';
import { GameRunner } from '../../../../src/ai/playout';
import { asSide } from '../../../../src/ai/pricing';
import { inDecision } from '../../../../src/ai/handValues';
import { corpBoardValue, evaluate } from '../../../../src/ai/evaluate';
import { iceWorth } from '../../../../src/ai/iceValues';
import { runSuccess, stealOdds } from '../../../../src/ai/effectValues';
import { runnerDecisionView } from '../../../../src/ai/turnPlanner';
import { deckGameSetup } from '../../../../src/data/decks';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';

const G = globalThis as { __rd2cC1?: number };
const POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const [cn, rn, seed] = (process.env.DEAL ?? '').split('/');
const T = Number(process.env.T), K = Number(process.env.K ?? 4);
const r2 = (x: number) => Math.round(x * 100) / 100;
const c = POOL.find(x => x.side === 'corp' && x.name === cn)!;
const r = POOL.find(x => x.side === 'runner' && x.name === rn)!;
(globalThis as { __rd2cC1?: number | boolean }).__rd2cC1 = process.env.PLAY === '1'; // PLAY=1: the game played on rev 0's prototype (clicks only), the red team's PLAYC1 game
const g = new GameRunner(createInitialGameState(deckGameSetup(Number(seed), c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const mainOf = (s: GameState) => !s.winner && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && (!s.priority || s.priority.holder === 'runner');
for (let i = 0; i < 8000 && !g.state.winner; i++) {
  const s = g.state;
  if (s.turnNumber === T && mainOf(s) && s.runner.clicks === K) {
    const view = structuredClone(runnerDecisionView(s));
    // KNOW=<server>: its root cards marked known to the Runner (the red team's prototype game reached such a board)
    for (const id of (process.env.KNOW ?? '').split(';').filter(Boolean)) for (const x of view.corp.servers[id].root) x.runnerKnows = true;
    console.log(`T${T} k=${K} ${s.runner.credits}c grip ${s.runner.grip.length} | ${Object.values(view.corp.servers).map(v => `${v.id}[${v.ice.map(x => cardDef(x).title + (x.isRezzed ? '*' : '')).join(',')} / ${v.root.map(x => cardDef(x).title + (x.runnerKnows ? '(known)' : '')).join(',')}]`).join(' ')}`);
    for (const arm of [0, 1, 2]) {
      G.__rd2cC1 = arm;
      console.log(` ARM ${arm}`);
      for (let k = 0; k <= 4; k++) {
        // a fresh copy per read (no memo carried between arms), the same dealt cards
        const b: GameState = structuredClone({ ...view, runner: { ...view.runner, clicks: k } });
        asSide('runner', () =>
          inDecision(b, 'runner', () => {
            const ice = Object.values(b.corp.servers).reduce((n, v) => n + v.ice.reduce((m, x) => m + iceWorth(b, x, 'runner'), 0), 0);
            const board = corpBoardValue(b, 'runner');
            const odds = Object.values(b.corp.servers).filter(v => v.isRemote && v.root.length).map(v => `${v.id} steal ${r2(stealOdds(b, v.id))} success ${r2(runSuccess(b, v.id))}`);
            console.log(`  clicks ${k}: evaluate ${r2(evaluate(b, 'runner'))} | corp board ${r2(board)} = ice ${r2(ice)} + rest ${r2(board - ice)} | ${odds.join('; ')}`);
          }),
        );
      }
    }
    break;
  }
  if (!g.step()) break;
}
