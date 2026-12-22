/**
 * R-D 2c due diligence: R-190 / R-189 on this checkout. Self-play deals with Maintenance Access (35016) in the Runner's
 * deck; at each Runner main board where playing it is legal, the ranking's row as runnerAI.ts scoreMain builds it
 * (paidBoard, runRow on 'archives' with the card's run options, onBoard's B1) beside the same row asked on the real
 * clicks (the post-play board's clicks + 1, the run's own click convention) with the success rider removed.
 * Measurement only. DEALS='<corp>/<runner>/<seed>;...' npx vite-node scripts/runner-rework/rd2c/r190-replay.ts
 */
import { GameAction, GameState, createInitialGameState, getLegalActions } from '../../../src/core';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { asSide } from '../../../src/ai/pricing';
import { inDecision } from '../../../src/ai/handValues';
import { evaluate } from '../../../src/ai/evaluate';
import { runEventOptions } from '../../../src/ai/prompts';
import { simulate } from '../../../src/ai/promptOutcome';
import { paidBoard } from '../../../src/ai/runnerAI';
import { runRow } from '../../../src/ai/runner/read';
import { runnerDecisionView } from '../../../src/ai/turnPlanner';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';

const POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const CODE = process.env.CODE ?? '35016';
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x);
const deals = (process.env.DEALS ?? '').split(';').filter(Boolean).map(d => d.split('/'));
const mainOf = (s: GameState) => !s.winner && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && (!s.priority || s.priority.holder === 'runner');
let n = 0;
for (const [cn, rn, seed] of deals) {
  const c = POOL.find(x => x.side === 'corp' && x.name === cn)!;
  const r = POOL.find(x => x.side === 'runner' && x.name === rn)!;
  const g = new GameRunner(createInitialGameState(deckGameSetup(Number(seed), c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let i = 0; i < 8000 && !g.state.winner; i++) {
    const s = g.state;
    if (mainOf(s)) {
      const play = getLegalActions(s, 'runner').find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && s.runner.grip.find(x => x.instanceId === a.cardInstanceId)?.cardCode === CODE);
      if (play) {
        n++;
        const view = runnerDecisionView(s);
        asSide('runner', () =>
          inDecision(view, 'runner', () => {
            const after = simulate(view, play as GameAction)!;
            const paid = paidBoard(view, after);
            const before = evaluate(view, 'runner');
            const opts = runEventOptions(CODE, s);
            const row = runRow(paid, 'archives', opts);
            const b1 = evaluate({ ...paid, runner: { ...paid.runner, clicks: Math.max(0, paid.runner.clicks - row.n) } }, 'runner');
            const real: GameState = { ...paid, runner: { ...paid.runner, clicks: after.runner.clicks + 1 } };
            const noRider = { ...opts, successBonus: undefined };
            const row2 = runRow(real, 'archives', noRider);
            const b1r = evaluate({ ...real, runner: { ...real.runner, clicks: Math.max(0, real.runner.clicks - row2.n) } }, 'runner');
            const on = (w: { worth: number; clicks: number; n: number }, b: number) => (!Number.isFinite(w.worth) || w.n === 0 ? w.worth : w.worth + w.clicks + b - before);
            console.log(`${rn} v ${cn} seed ${seed} T${s.turnNumber} clicks ${s.runner.clicks} -> after play ${after.runner.clicks} (walk asked at ${paid.runner.clicks}) ${s.runner.credits}c | archives ice ${s.corp.servers.archives.ice.length} hq ice ${s.corp.servers.hq.ice.length}`);
            console.log(`   beta: worth ${r2(row.worth)} n ${row.n} clicks-part ${r2(row.clicks)} rider ${r2(opts.successBonus ?? 0)} B1-B0 ${r2(b1 - before)} => row ${r2(on(row, b1))}`);
            console.log(`   real clicks, no rider: worth ${r2(row2.worth)} n ${row2.n} clicks-part ${r2(row2.clicks)} B1-B0 ${r2(b1r - before)} => row ${r2(on(row2, b1r))}`);
          }),
        );
      }
    }
    if (!g.step()) break;
  }
}
console.log(`boards ${n}`);
