import { GameAction, activePrompt, cardDef, createInitialGameState, getLegalActions } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { ALL_DECKS } from '../nsg-sample-decks';
import { corpCandidates, placesNothing } from '../../src/ai/corp/candidates';
import { keptActions } from '../../src/ai/corp/legal';
import { simulate, answerPrompt } from '../../src/ai/prompts';
import { evaluate } from '../../src/ai/evaluate';
const deckOf = (id: string) => [...STANDARD_POOL_DECKS, ...ALL_DECKS].find(x => x.id === id)!;
const [cd, rd, seed, turn, clicks] = process.argv.slice(2).filter(a => a !== '--');
const gr = new GameRunner(createInitialGameState(deckGameSetup(Number(seed), deckOf(cd), deckOf(rd))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
for (let n = 0; n < 8000; n++) {
  const s = gr.state;
  const main = s.activePlayer === 'corp' && !s.activeRun && !activePrompt(s) && !s.priority && s.turnStep?.kind !== 'corp_turn_start';
  if (main && s.turnNumber === Number(turn) && s.corp.clicks === Number(clicks)) {
    const legal = getLegalActions(s, 'corp');
    const kept = keptActions(s, legal);
    const t = (a: GameAction) => { const id = (a as { cardInstanceId?: string }).cardInstanceId; const c = id ? s.corp.hq.find(x => x.instanceId === id) : undefined; return c ? cardDef(c).title : ''; };
    for (const a of legal.filter(a => a.type === 'PLAY_OPERATION_OR_EVENT')) {
      console.log(t(a), 'kept', kept.includes(a), JSON.stringify(a));
      let after = simulate(s, a);
      console.log(' simulate', !!after, after && activePrompt(after)?.kind);
      for (let i = 0; after && i < 3 && activePrompt(after)?.side === 'corp'; i++) { const ans = answerPrompt(after, 'corp'); console.log('  answer', JSON.stringify(ans)); after = simulate(after, ans); console.log('  ->', !!after, after && activePrompt(after)?.kind); }
      if (after) console.log(' v', evaluate(after, 'corp') - evaluate(s, 'corp'), 'placesNothing', placesNothing(s, a, after));
    }
    const order = corpCandidates(s, kept, { held: null, freeExhausted: false });
    console.log(order.map(o => `${o.line}${o.behind ? 'b' : ''} ${o.action.type} ${t(o.action)}`).join('\n'));
    break;
  }
  if (!gr.step()) break;
}
