// Card gaps 12-17: ice advances, one game: at each Corp main decision where an ice advance is legal, the ice's state and
// what the counter owner (iceValues.ts iceCounterStep) and the order (play value v, credit bar) say.
import { GameAction, activePrompt, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { ALL_DECKS } from '../nsg-sample-decks';
import { corpCandidates } from '../../src/ai/corp/candidates';
import { keptActions } from '../../src/ai/corp/legal';
import { iceCounterStep, iceWorth, rezBudget } from '../../src/ai/iceValues';
import { inDecision } from '../../src/ai/handValues';
const deckOf = (id: string) => [...STANDARD_POOL_DECKS, ...ALL_DECKS].find(x => x.id === id)!;
const [cd, rd, seed, maxTurn] = process.argv.slice(2).filter(a => a !== '--');
const gr = new GameRunner(createInitialGameState(deckGameSetup(Number(seed), deckOf(cd), deckOf(rd))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
for (let n = 0; n < 8000 && !gr.state.winner && gr.state.turnNumber <= Number(maxTurn ?? 30); n++) {
  const s = gr.state;
  const main = s.activePlayer === 'corp' && !s.activeRun && !activePrompt(s) && !s.priority && s.corp.clicks > 0 && s.turnStep?.kind !== 'corp_turn_start';
  if (main) {
    const legal = getLegalActions(s, 'corp');
    const ice = Object.values(s.corp.servers).flatMap(v => v.ice.map(c => ({ c, v })));
    const adv = legal.filter((a): a is GameAction & { cardInstanceId: string } => a.type === 'ADVANCE_CARD' && ice.some(x => x.c.instanceId === (a as { cardInstanceId: string }).cardInstanceId));
    if (adv.length) inDecision(s, 'corp', () => {
      const order = corpCandidates(s, keptActions(s, legal), { held: null, freeExhausted: false });
      const credit = order.find(o => o.action.type === 'GAIN_CREDIT');
      const budget = rezBudget(s);
      console.log(`T${s.turnNumber} ck${s.corp.clicks} cr${s.corp.credits} order: ${order.slice(0, 3).map(o => `${o.action.type}`).join(',')}`);
      for (const a of adv) {
        const x = ice.find(i => i.c.instanceId === a.cardInstanceId)!;
        const o = order.find(q => JSON.stringify(q.action) === JSON.stringify(a));
        console.log(`  ${cardDef(x.c).title}@${x.v.id} pos${x.v.ice.indexOf(x.c)} ${x.c.isRezzed ? 'rez' : 'UNREZ'} adv${x.c.advancementCounters} share ${(budget.get(x.c.instanceId) ?? 0).toFixed(2)} root[${x.v.root.map(r => cardDef(r).title).join(',')}] worth ${iceWorth(s, x.c, 'corp').toFixed(2)} step+1 ${iceCounterStep(s, x.c, 1).toFixed(2)} step+3 ${iceCounterStep(s, x.c, 3).toFixed(2)} | v ${o ? (-o.keys[0]).toFixed(2) : 'NOT IN ORDER'} ${o?.behind ? 'behind' : ''} creditKey ${credit ? 'yes' : ''}`);
      }
    });
  }
  if (!gr.step()) break;
}
