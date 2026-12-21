// scratch probe (count branch): values behind each reader on a replayed board. AT=seed:turn (first Class Act prompt).
import { readFileSync } from 'node:fs';
import { activePrompt, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { cardRate } from '../../src/ai/valueModel';
import { clickWorth, drawnWorth, heldWorth, inDecision, ownHandValue, playedWorth } from '../../src/ai/handValues';
import { withPricing, P, asSide, pricing } from '../../src/ai/pricing';
import { K } from '../../src/ai/params';
import { runnerCardValue } from '../../src/ai/cardValues';
import { aiCacheClears } from '../cache-clears';
const deckNamed = (name: string) => STANDARD_POOL_DECKS.find(x => x.name === name)!;
const all = JSON.parse(readFileSync(new URL('../r399/std-deals.json', import.meta.url), 'utf8')) as [number, string, string][];
const [seed, turn] = (process.env.AT ?? '').split(':').map(Number);
const d = all.find(x => x[0] === seed)!;
for (const c of Object.values(aiCacheClears)) c();
const s0 = createInitialGameState(deckGameSetup(d[0], deckNamed(d[1]) as never, deckNamed(d[2]) as never));
const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
let n = 0;
while (n++ < 20000 && !gr.state.winner) {
  const s = gr.state; const p = activePrompt(s) as any;
  if (s.turnNumber >= turn && p && p.side === 'runner' && p.source?.cardCode === '26018') {
    asSide('runner', () => inDecision(s, 'runner', () => {
      const t = (c: any) => cardDef(c).title;
      console.log('averaging-at-root', pricing().averaging, 'turn', s.turnNumber, 'credits', s.runner.credits, 'stack', s.runner.stack.length, 'grip', s.runner.grip.length);
      console.log('floor', P(K.handFloor), 'drawnCard (flat)', P(K.drawnCard), 'soonNow', P(K.soonNow), 'soonLater', P(K.soonLater));
      console.log('cardRate now', cardRate(s, 'runner', 'now').toFixed(3), 'later', cardRate(s, 'runner', 'later').toFixed(3), 'clickWorth', clickWorth(s, 'runner').toFixed(3));
      const ca = [...s.runner.rig.resources].find(c => c.cardCode === '26018');
      if (ca) console.log('Class Act rig value', runnerCardValue('26018', s, ca).toFixed(3));
      console.log('ownHandValue', ownHandValue(s, 'runner').toFixed(3));
      for (const c of s.runner.grip) console.log('  grip', t(c), 'held', heldWorth(s, c, 'runner').toFixed(3), 'played', playedWorth(s, c).toFixed(3), '| as a deck card', drawnWorth(s, c, s.runner.credits).toFixed(3), 'averaging', withPricing({ averaging: true }, () => drawnWorth(s, c, s.runner.credits)).toFixed(3));
      const seen = new Set<string>();
      for (const c of s.runner.stack) { if (seen.has(c.cardCode)) continue; seen.add(c.cardCode); console.log('  deck', t(c), 'averaging', withPricing({ averaging: true }, () => drawnWorth(s, c, s.runner.credits)).toFixed(3), 'held-if-in-grip', heldWorth(s, c, 'runner').toFixed(3)); }
    }));
    break;
  }
  if (!gr.step()) break;
}
