/**
 * Card gaps 12-17, candidate C1 fire count: Corp main decisions where a score-this-turn line holds (winNow.ts
 * scoreNowPlan) and the money step (incomeLine.ts moneyPick, asked with no own pick) has an econ play that keeps the score
 * (keepsScore), against what the Corp played. Read on the real state (not the deciding Corp's view): a fire count only.
 *   npx vite-node scripts/card-gaps/score-money.ts -- [DEALS=...] [SHARD=k/n]
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { applyPlanOff } from '../../src/ai/synergy';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { ALL_DECKS } from '../nsg-sample-decks';
import { readArgs } from '../untangle/trees';
import { moneyPick } from '../../src/ai/incomeLine';
import { inDecision } from '../../src/ai/handValues';
import { keepsScore, scoreNowPlan, winNowAction } from '../../src/ai/winNow';

readArgs();
applyPlanOff(process.env.PLAN_OFF ?? '');
const deckOf = (id: string) => [...STANDARD_POOL_DECKS, ...ALL_DECKS].find(x => x.id === id)!;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = readFileSync(process.env.DEALS ?? 'scripts/support-gate/deals-142.txt', 'utf8').split('\n').filter(l => l.trim()).map(l => {
  const [corp, runner, seed] = l.trim().split(/\s+/);
  return { corp, runner, seed: Number(seed) };
});
const titleOf = (s: GameState, a: GameAction | null | undefined) => {
  const id = a && 'cardInstanceId' in a ? (a.cardInstanceId as string | undefined) : undefined;
  const c = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(x => x.instanceId === id) : undefined;
  return c ? cardDef(c).title : '';
};
const show = (s: GameState, a: GameAction | null | undefined) => (a ? `${a.type} ${titleOf(s, a)}`.trim() : '-');
for (let i = 0; i < deals.length; i++) {
  if (i % shards !== shard) continue;
  const deal = deals[i];
  const gr = new GameRunner(createInitialGameState(deckGameSetup(deal.seed, deckOf(deal.corp), deckOf(deal.runner))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let scoreTurns = 0, fires = 0;
  for (let n = 0; n < 8000 && !gr.state.winner && gr.state.turnNumber <= 60; n++) {
    const s = gr.state;
    const main = s.activePlayer === 'corp' && !s.activeRun && !activePrompt(s) && !s.priority && s.corp.clicks > 0 && s.turnStep?.kind !== 'corp_turn_start';
    const probe = main ? inDecision(s, 'corp', () => {
      if (winNowAction(s)) return null;
      const score = scoreNowPlan(s);
      if (!score) return null;
      const money = moneyPick(s, null);
      return { money, keeps: !!money && keepsScore(s, money, score) };
    }) : null;
    if (!gr.step()) break;
    if (!probe) continue;
    scoreTurns++;
    const differs = probe.keeps && JSON.stringify(gr.last) !== JSON.stringify(probe.money);
    if (differs) fires++;
    if (probe.money) console.log(JSON.stringify({ kind: 'd', deal: `${deal.corp} ${deal.runner} ${deal.seed}`, t: s.turnNumber, clicks: s.corp.clicks, cr: s.corp.credits, money: show(s, probe.money), keeps: probe.keeps, picked: show(s, gr.last), fires: differs }));
  }
  console.log(JSON.stringify({ kind: 'deal', deal: `${deal.corp} ${deal.runner} ${deal.seed}`, winner: gr.state.winner, scoreDecisions: scoreTurns, fires }));
}
