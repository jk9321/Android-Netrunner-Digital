/**
 * Play-identity check (corp gameplan A0): plays base-run deals Normal v Normal and prints, per game, a hash of every
 * applied action, the winner and the turn count. Run on two trees and diff the outputs.
 *   DEALS=/tmp/gp/base.deals.json EVERY=6 SHARD=0/4 npx vite-node scripts/gameplan/same.ts
 */
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';

const ALL = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deck = (name: string) => ALL.find(d => d.name === name) ?? (() => { throw new Error('no deck ' + name); })();
const every = Number(process.env.EVERY ?? 6);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const deals = (JSON.parse(readFileSync(process.env.DEALS ?? '/tmp/gp/base.deals.json', 'utf8')) as { seed: number; corpDeck: string; runnerDeck: string }[])
  .filter((_, i) => i % every === 0).filter((_, i) => i % shards === shard);
for (const d of deals) {
  const gr = new GameRunner(createInitialGameState(deckGameSetup(d.seed, deck(d.corpDeck), deck(d.runnerDeck))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  const h = createHash('sha1');
  let n = 0;
  const t0 = Date.now();
  for (; n < 20000 && gr.step(); n++) h.update(JSON.stringify(gr.last));
  console.log(JSON.stringify({ seed: d.seed, n, hash: h.digest('hex').slice(0, 16), winner: gr.state.winner, turns: gr.state.turnNumber, secs: Math.round((Date.now() - t0) / 1000) }));
}
