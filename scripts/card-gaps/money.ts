/**
 * Card gaps 12-17: (1) spend-then-stuck Corp turns (an econ operation castable at the turn's first main decision, not
 * castable at its end, credits spent on other plays in between): each spend with the pipeline step that took the click
 * (diagnostics onDecided), its action and credits, and moneyPick's own pick on that board; (2) every Corp score with
 * Neurospike in HQ: clicks and credits left after it (Neurospike's chance needs a click and 3 credits).
 *   npx vite-node scripts/card-gaps/money.ts -- [DEALS=...] [PLAN_OFF=...] [SHARD=k/n]
 */
import { readFileSync } from 'node:fs';
import { CardInstance, GameAction, GameState, activePrompt, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { installDiagnostics } from '../../src/ai/diagnostics';
import { applyPlanOff } from '../../src/ai/synergy';
import { cardSynergy } from '../../src/ai/synergyTags';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { ALL_DECKS } from '../nsg-sample-decks';
import { readArgs } from '../untangle/trees';
import { moneyPick } from '../../src/ai/incomeLine';
import { inDecision } from '../../src/ai/handValues';

readArgs();
applyPlanOff(process.env.PLAN_OFF ?? '');
const deckOf = (id: string) => [...STANDARD_POOL_DECKS, ...ALL_DECKS].find(x => x.id === id)!;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = readFileSync(process.env.DEALS ?? 'scripts/support-gate/deals-142.txt', 'utf8').split('\n').filter(l => l.trim()).map(l => {
  const [corp, runner, seed] = l.trim().split(/\s+/);
  return { corp, runner, seed: Number(seed) };
});
const typeOf = (c: CardInstance) => cardDef(c).type_code;
const econOps = (s: GameState) => s.corp.hq.filter(c => typeOf(c) === 'operation' && (cardSynergy(cardDef(c)).gives?.econ ?? 0) > 0);
const installed = (s: GameState) => Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root]);
const titleOf = (s: GameState, a: GameAction | null | undefined) => {
  const id = a && 'cardInstanceId' in a ? (a.cardInstanceId as string | undefined) : undefined;
  const c = id ? [...s.corp.hq, ...installed(s), ...s.corp.scoreArea].find(x => x.instanceId === id) : undefined;
  return c ? cardDef(c).title : '';
};
const show = (s: GameState, a: GameAction | null | undefined) => (a ? `${a.type} ${titleOf(s, a)}`.trim() : '-');

for (let i = 0; i < deals.length; i++) {
  if (i % shards !== shard) continue;
  const deal = deals[i];
  const diag = installDiagnostics();
  let step: string | null | undefined;
  diag.onDecided = by => (step = by);
  const gr = new GameRunner(createInitialGameState(deckGameSetup(deal.seed, deckOf(deal.corp), deckOf(deal.runner))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let turn: { n: number; start: number; castable: Map<string, string>; spends: unknown[]; spentOther: boolean } | null = null;
  const close = (s: GameState) => {
    if (!turn) return;
    const still = new Set(econOps(s).filter(c => (cardDef(c).cost ?? 0) <= s.corp.credits).map(c => c.instanceId));
    const stranded = [...turn.castable].filter(([id]) => s.corp.hq.some(c => c.instanceId === id) && !still.has(id)).map(([, t]) => t);
    if (turn.spentOther && stranded.length) console.log(JSON.stringify({ kind: 'stuck', deal: `${deal.corp} ${deal.runner} ${deal.seed}`, t: turn.n, start: turn.start, end: s.corp.credits, stranded, spends: turn.spends }));
    turn = null;
  };
  for (let n = 0; n < 8000 && !gr.state.winner && gr.state.turnNumber <= 60; n++) {
    const s = gr.state;
    const main = s.activePlayer === 'corp' && !s.activeRun && !activePrompt(s) && !s.priority && s.corp.clicks > 0 && s.turnStep?.kind !== 'corp_turn_start';
    if (turn && s.activePlayer !== 'corp') close(s);
    if (main && (!turn || turn.n !== s.turnNumber)) {
      close(s);
      turn = { n: s.turnNumber, start: s.corp.credits, castable: new Map(econOps(s).filter(c => (cardDef(c).cost ?? 0) <= s.corp.credits).map(c => [c.instanceId, cardDef(c).title])), spends: [], spentOther: false };
    }
    step = null;
    const money = main && turn?.castable.size ? inDecision(s, 'corp', () => moneyPick(s)) : null;
    if (!gr.step()) break;
    const after = gr.state;
    const pick = gr.last;
    if (turn && s.activePlayer === 'corp' && after.corp.credits < s.corp.credits) {
      const econPlay = pick?.type === 'PLAY_OPERATION_OR_EVENT' && econOps(s).some(c => c.instanceId === (pick as { cardInstanceId: string }).cardInstanceId);
      if (!econPlay) turn.spentOther = true;
      turn.spends.push({ step: main ? step : 'offMain', act: show(s, pick), cr: s.corp.credits - after.corp.credits, clicks: s.corp.clicks, moneyPick: money ? show(s, money) : null, econPlay });
    }
    if (pick?.type === 'SCORE_AGENDA' && s.corp.hq.some(c => cardDef(c).title === 'Neurospike')) {
      console.log(JSON.stringify({ kind: 'score', deal: `${deal.corp} ${deal.runner} ${deal.seed}`, t: s.turnNumber, clicksLeft: after.corp.clicks, credits: after.corp.credits, step }));
    }
  }
  close(gr.state);
  console.log(JSON.stringify({ kind: 'deal', deal: `${deal.corp} ${deal.runner} ${deal.seed}`, winner: gr.state.winner, turns: gr.state.turnNumber }));
}
