/**
 * Card gaps 12-17: per deal, the game's end: winner, turns, agenda points each side, agendas the Corp scored. For the C1
 * bar "agendas scored per game not down beyond 2 SE" (count.ts records no score).
 *   npx vite-node scripts/card-gaps/points.ts -- [DEALS=...] [PLAN_OFF=...] [SHARD=k/n]
 */
import { readFileSync } from 'node:fs';
import { cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { applyPlanOff } from '../../src/ai/synergy';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { ALL_DECKS } from '../nsg-sample-decks';
import { readArgs } from '../untangle/trees';

readArgs();
applyPlanOff(process.env.PLAN_OFF ?? '');
const deckOf = (id: string) => [...STANDARD_POOL_DECKS, ...ALL_DECKS].find(x => x.id === id)!;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = readFileSync(process.env.DEALS ?? 'scripts/support-gate/deals-142.txt', 'utf8').split('\n').filter(l => l.trim()).map(l => {
  const [corp, runner, seed] = l.trim().split(/\s+/);
  return { corp, runner, seed: Number(seed) };
});
for (let i = 0; i < deals.length; i++) {
  if (i % shards !== shard) continue;
  const deal = deals[i];
  const gr = new GameRunner(createInitialGameState(deckGameSetup(deal.seed, deckOf(deal.corp), deckOf(deal.runner))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let n = 0; n < 8000 && !gr.state.winner && gr.state.turnNumber <= 60; n++) if (!gr.step()) break;
  const s = gr.state;
  const scored = s.corp.scoreArea.filter(c => cardDef(c).type_code === 'agenda').length;
  console.log(JSON.stringify({ corp: deal.corp, runner: deal.runner, seed: deal.seed, winner: s.winner, turns: s.turnNumber, corpScore: s.corp.score, runnerScore: s.runner.score, corpAgendas: scored }));
}
