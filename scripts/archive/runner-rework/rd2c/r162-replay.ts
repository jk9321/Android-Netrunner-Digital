/**
 * Untangle U9 step 0a (brief netrunner-ai/untangle/briefs/u9-step0-can-get-in.md): replay the two named cliff boards on
 * this checkout and read each cliff again. Local, single deals, measurement only (no file under src/ changes).
 *   R-162: batch 2871 (Brick Stack vs Dashing Mad) T13: a rezzed Pharos' iceWorth (viewer runner) at 0..4 Runner clicks.
 *   F139:  batch 1001 (Syndicate vs Catalyst) T12: remote-3's ice worth (viewer corp) with its asset in the root and
 *          with the root emptied (the Runner trashing it), and serverStake both ways.
 * If the game no longer reaches the named board, the first board of the same shape is read instead (said so).
 *
 *   npx vite-node scripts/untangle/u9-replay.ts -- CASE=r162|f139 [T=13]
 */
import { GameState, cardDef, createInitialGameState } from '../../../../src/core';
import { createAgent } from '../../../../src/ai';
import { GameRunner } from '../../../../src/ai/playout';
import { asSide } from '../../../../src/ai/pricing';
import { inDecision } from '../../../../src/ai/handValues';
import { iceWorth, serverStake } from '../../../../src/ai/iceValues';
import { iceCost } from '../../../../src/ai/runs';
import { corpDecisionView, runnerDecisionView } from '../../../../src/ai/turnPlanner';
import { mainRemote } from '../../../../src/ai/board';
import { deckGameSetup } from '../../../../src/data/decks';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
import { readArgs } from '../../../untangle/trees';

readArgs();
const CASE = process.env.CASE ?? 'r162';
const POOL = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const r2 = (x: number) => Math.round(x * 100) / 100;
const deal = CASE === 'r162' ? { seed: 2871, c: 'Brick Stack', r: 'Dashing Mad', T: 13 } : { seed: 1001, c: 'The Syndicate (starter)', r: 'The Catalyst (starter)', T: 12 };
const T = Number(process.env.T ?? deal.T);
const SCAN = process.env.SCAN === '1';
const c = POOL.find(x => x.side === 'corp' && x.name === deal.c)!;
const r = POOL.find(x => x.side === 'runner' && x.name === deal.r)!;
const g = new GameRunner(createInitialGameState(deckGameSetup(deal.seed, c, r)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const brief = (s: GameState) =>
  Object.values(s.corp.servers)
    .map(v => `${v.id}[${v.ice.map(i => cardDef(i).title + (i.isRezzed ? '*' : '')).join(',')} / ${v.root.map(i => cardDef(i).title + (i.isRezzed ? '*' : '')).join(',')}]`)
    .join(' ');
const mainOf = (s: GameState, side: 'corp' | 'runner') => !s.winner && s.activePlayer === side && !s.activeRun && !s.pendingPrompts.length && (!s.priority || s.priority.holder === side);

let done = false;
for (let i = 0; i < 6000 && !g.state.winner && !done; i++) {
  const s = g.state;
  if (CASE === 'r162' && s.turnNumber >= T && mainOf(s, 'runner')) {
    const pharos = Object.values(s.corp.servers).flatMap(v => v.ice.filter(x => x.isRezzed && (SCAN || cardDef(x).title === 'Pharos')).map(x => ({ v: v.id, x })));
    if (pharos.length && (!SCAN || s.runner.clicks === s.runner.maxClicks)) {
      console.log(`T${s.turnNumber} runner ${s.runner.clicks} clicks ${s.runner.credits}c grip ${s.runner.grip.length} | ${brief(s)}`);
      for (const { v, x } of pharos) {
        const row = [0, 1, 2, 3, 4].map(k => {
          const b: GameState = { ...s, runner: { ...s.runner, clicks: k } };
          const view = runnerDecisionView(b);
          return asSide('runner', () => inDecision(view, 'runner', () => `${k}: worth ${r2(iceWorth(view, x, 'runner'))} cost ${r2(iceCost(view, x))}`));
        });
        console.log(`  ${cardDef(x).title} on ${v}: ${row.join(' | ')}`);
      }
      done = !SCAN;
    }
  }
  if (CASE === 'f139' && s.turnNumber >= T && mainOf(s, 'corp')) {
    const remotes = Object.values(s.corp.servers).filter(v => v.isRemote && v.ice.length && v.root.some(x => cardDef(x).type_code === 'asset'));
    if (remotes.length && (!SCAN || s.corp.clicks === 3)) {
      console.log(`T${s.turnNumber} corp ${s.corp.clicks} clicks ${s.corp.credits}c | mainRemote ${mainRemote(s)?.id ?? '-'} | ${brief(s)}`);
      for (const v of remotes) {
        const emptied: GameState = { ...s, corp: { ...s.corp, servers: { ...s.corp.servers, [v.id]: { ...v, root: [] } } } };
        const read = (b: GameState) => {
          const view = corpDecisionView(b);
          return asSide('corp', () =>
            inDecision(view, 'corp', () => ({ stake: r2(serverStake(view, view.corp.servers[v.id])), main: mainRemote(view)?.id ?? '-', ice: view.corp.servers[v.id].ice.map(x => `${cardDef(x).title}=${r2(iceWorth(view, x, 'corp'))}`), sum: r2(view.corp.servers[v.id].ice.reduce((n, x) => n + iceWorth(view, x, 'corp'), 0)) })),
          );
        };
        console.log(`  ${v.id} as is:    ${JSON.stringify(read(s))}`);
        console.log(`  ${v.id} emptied:  ${JSON.stringify(read(emptied))}`);
      }
      done = !SCAN;
    }
  }
  if (!g.step()) break;
}
if (!done) console.log('no such board reached; game ended', g.state.turnNumber, g.state.winner);
