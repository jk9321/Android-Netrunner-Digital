/**
 * Steal-odds calibration probe (trace-rd-remote-steals.md): replays g3 deals (DEALS file, FROM/COUNT) and at each remote agenda
 * install the Corp prices under 5% while the Runner's credits cover the break-in, prints each ice: rezzed, the Runner's whole
 * price (iceCost) against the credits it needs (iceCreditNeed, read as rezzed), and the Runner's credits; then whether it was stolen.
 */
import { readFileSync } from 'node:fs';
import { GameState, cardDef, createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { stealOdds } from '../../src/ai/effectValues';
import { inDecision } from '../../src/ai/handValues';
import { iceCost, iceCreditNeed } from '../../src/ai/iceCosts';
import { asRezzed } from '../../src/ai/subroutineCosts';
import { breakIn } from './cells';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deals = JSON.parse(readFileSync(process.env.DEALS ?? 'scripts/gameplan/g3-deals.json', 'utf8')) as [number, string, string][];
const from = Number(process.env.FROM ?? 0);
const count = Number(process.env.COUNT ?? 10);
const isAgenda = (c: { cardCode: string }) => cardDef(c as never).type_code === 'agenda';
const r = (x: number) => (Number.isFinite(x) ? String(Math.round(x * 10) / 10) : 'inf');
for (const [seed, corp, runner] of deals.slice(from, from + count)) {
  const s0 = createInitialGameState(deckGameSetup(seed, DECKS.find(d => d.name === corp) as never, DECKS.find(d => d.name === runner) as never));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const seen = new Set<string>();
  const watch = new Map<string, string>();
  for (let n = 0; n < 20000 && !gr.state.winner; n++) {
    if (!gr.step()) break;
    const a: GameState = gr.state;
    for (const id of [...watch.keys()]) {
      if (a.runner.scoreArea.some(x => x.instanceId === id)) {
        console.log('   -> STOLEN turn ' + a.turnNumber + ' ' + watch.get(id));
        watch.delete(id);
      }
    }
    for (const v of Object.values(a.corp.servers)) {
      for (const x of v.root) {
        if (!v.isRemote || !isAgenda(x) || seen.has(x.instanceId)) continue;
        seen.add(x.instanceId);
        const c = structuredClone(a);
        const pred = inDecision(c, 'corp', () => stealOdds(c, v.id));
        const b = breakIn(a, v.id);
        if (pred >= 0.05 || !(b < a.runner.credits)) continue;
        const rows = inDecision(c, 'corp', () => c.corp.servers[v.id].ice.map(i => {
          const z = i.isRezzed ? i : asRezzed(c, i);
          return cardDef(i).title + (i.isRezzed ? '*' : '') + ' cost ' + r(iceCost(c, z)) + ' need ' + r(iceCreditNeed(c, z));
        }));
        console.log('seed ' + seed + ' T' + a.turnNumber + ' ' + cardDef(x).title + ' -> ' + v.id + ' pred ' + pred.toFixed(3) + ' breakIn ' + r(b) + ' runner $' + a.runner.credits + ' corp $' + a.corp.credits + ' | ' + rows.join(' ; '));
        watch.set(x.instanceId, 'seed ' + seed + ' ' + cardDef(x).title);
      }
    }
  }
}
