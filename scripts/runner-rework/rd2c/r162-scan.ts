/**
 * R-D 2c due diligence (brief runner-rework/briefs/rd-2c-clicks-and-breaks.md): R-162 on this checkout. Plays self-play
 * deals (Normal vs Normal) and, at every Runner main-phase board, reads each rezzed ice's iceWorth (viewer runner and
 * corp) and iceCost at the board's clicks k and at k-1 (the board a run row's B1 reads, runnerAI.ts onBoard), plus the
 * same at k-1 on the Corp-turn footing (activePlayer corp: selfBreakPrice prices the Runner's next turn). Prints the
 * boards where a worth moves by more than LINE (default 5) with one click fewer, with the ice's kind.
 * Measurement only. npx vite-node scripts/runner-rework/rd2c/r162-scan.ts -- DEALS='<corp>/<runner>/<seed>;...' [LINE=5]
 */
import { GameState, cardDef, createInitialGameState } from '../../../src/core';
import { isBioroid } from '../../../src/core/engine/ice';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { asSide } from '../../../src/ai/pricing';
import { inDecision } from '../../../src/ai/handValues';
import { iceWorth } from '../../../src/ai/iceValues';
import { icePrice } from '../../../src/ai/iceCosts';
import { plannedSubroutines } from '../../../src/ai/subroutineCosts';
import { runnerDecisionView } from '../../../src/ai/turnPlanner';
import { deckGameSetup } from '../../../src/data/decks';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { readArgs } from '../../untangle/trees';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';

readArgs();
const POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const LINE = Number(process.env.LINE ?? 5);
const r2 = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) / 100 : x > 0 ? 'BLOCK' : '-inf');
const deals = (process.env.DEALS ?? '').split(';').filter(Boolean).map(d => d.split('/'));
const mainOf = (s: GameState) => !s.winner && s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && (!s.priority || s.priority.holder === 'runner');
let boards = 0, flagged = 0;
for (const [cn, rn, seed] of deals) {
  const c = POOL.find(x => x.side === 'corp' && x.name === cn)!;
  const r = POOL.find(x => x.side === 'runner' && x.name === rn)!;
  const g = new GameRunner(createInitialGameState(deckGameSetup(Number(seed), c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let i = 0; i < 8000 && !g.state.winner; i++) {
    const s = g.state;
    if (mainOf(s) && s.runner.clicks >= 1) {
      boards++;
      const k = s.runner.clicks;
      const at = (n: number, corpTurn = false): GameState => ({ ...s, runner: { ...s.runner, clicks: n }, ...(corpTurn ? { activePlayer: 'corp' as const } : {}) });
      const read = (b: GameState, x: (typeof ice)[number]['x'], viewer: 'runner' | 'corp') => {
        const view = viewer === 'runner' ? runnerDecisionView(b) : b;
        return asSide(viewer, () => inDecision(view, viewer, () => ({ w: iceWorth(view, x, viewer), p: icePrice(view, x) })));
      };
      const ice = Object.values(s.corp.servers).flatMap(v => v.ice.filter(x => x.isRezzed).map(x => ({ v: v.id, x })));
      for (const { v, x } of ice) {
        const a = read(at(k), x, 'runner'), b = read(at(k - 1), x, 'runner');
        const ca = read(at(k), x, 'corp'), cb = read(at(k - 1), x, 'corp');
        if (Math.abs(a.w - b.w) <= LINE && Math.abs(ca.w - cb.w) <= LINE) continue;
        flagged++;
        const st = read(at(k - 1, true), x, 'runner');
        const subs = plannedSubroutines(s, x).map(q => q.label.slice(0, 40)).join(' / ');
        console.log(`${cn} v ${rn} seed ${seed} T${s.turnNumber} k=${k} ${s.runner.credits}c grip ${s.runner.grip.length} tags ${s.runner.tags} | ${cardDef(x).title} on ${v} bioroid ${isBioroid(x)}`);
        console.log(`   runner worth k ${r2(a.w)} k-1 ${r2(b.w)} (price k ${r2(a.p.credits)}+${r2(a.p.value)}, k-1 ${r2(b.p.credits)}+${r2(b.p.value)}); corp worth k ${r2(ca.w)} k-1 ${r2(cb.w)}; k-1 on the Corp-turn footing: runner worth ${r2(st.w)} price ${r2(st.p.credits)}+${r2(st.p.value)}`);
        console.log(`   subs: ${subs}`);
      }
    }
    if (!g.step()) break;
  }
}
console.log(`boards ${boards} flagged ice-boards ${flagged}`);
