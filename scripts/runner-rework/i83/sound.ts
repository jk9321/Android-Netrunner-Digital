/**
 * I83 soundness gate over the lockstep's deals (Corp coordinator condition 1, 11-30): the batch and nrdb pools of
 * core-lockstep.ts (221 + 110 deals), played by this checkout's Normal AI on both sides, with sureSoundness
 * (scripts/engine-fuzz-check.ts: the sure counts per code and over any set of codes never above the seen cards truly in
 * the hand) asserted after every top-level step, and the R-105 checked walk on. One JSON line per deal; any line with
 * `bad` blocks.
 *   SHARD=0/256 npx vite-node scripts/runner-rework/i83/sound.ts
 *   ARGS="DEALS=2931" npx vite-node scripts/runner-rework/i83/sound.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { createInitialGameState } from '../../../src/core';
import { handUpkeepCheck } from '../../../src/core/engine/helpers';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent } from '../../../src/ai';
import { GameRunner } from '../../../src/ai/playout';
import { valueLoops } from '../../../src/ai/valueModel';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';
import { sureSoundness } from '../../engine-fuzz-check';

const env: Record<string, string> = {};
for (const kv of `${process.env.ARGS ?? ''} ${process.argv.slice(2).join(' ')}`.split(/\s+/).filter(x => x.includes('='))) {
  const [k, v] = kv.split('=');
  env[k] = v;
}
const DEALS = (env.DEALS ?? '').split(',').filter(Boolean);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const decks = [...ALL_DECKS, ...NRDB_TEST_DECKS];
const all = [
  ...JSON.parse(readFileSync('scripts/runner-rework/facts-deals-45444888753.json', 'utf8')).map((d: any) => ({ pool: 'batch', d })),
  ...JSON.parse(readFileSync('scripts/runner-rework/facts-deals-45458221138.json', 'utf8')).map((d: any) => ({ pool: 'nrdb', d })),
].filter(x => !DEALS.length || DEALS.includes(String(x.d.seed)));
handUpkeepCheck.on = true;
for (const [i, { pool, d }] of all.entries()) {
  if (i % shards !== shard) continue;
  const corp = decks.find(x => x.side === 'corp' && x.name === d.corpDeck)!;
  const runner = decks.find(x => x.side === 'runner' && x.name === d.runnerDeck)!;
  valueLoops.clear();
  const g = new GameRunner(createInitialGameState(deckGameSetup(d.seed, corp, runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  let steps = 0;
  let bad: string[] = [];
  let error: string | undefined;
  try {
    for (; steps < 4000 && !bad.length; steps++) {
      if (!g.step()) break;
      bad = sureSoundness(g.state).map(f => `step ${steps + 1} T${g.state.turnNumber}: ${f}`);
    }
  } catch (e) {
    error = (e as Error).stack?.slice(0, 300);
  }
  console.log(JSON.stringify({ kind: 'deal', pool, seed: d.seed, steps, T: g.state.turnNumber, winner: g.state.winner ?? null, ...(bad.length ? { bad } : {}), ...(error ? { error } : {}) }));
}
