/**
 * Learned round 1 part 7, proof P3 (part7-ship-tables-brief.md): play mode's decision time with per-side tables against
 * play before part 7. One pool deal per process, played three times on the same runner, the order rotated by deal so no
 * arm always runs warm; the harness's clears between games:
 *   base     withParams(round-0): one table for every role, as play was before part 7
 *   null     withParams({ corp, runner }): per-side play tables, each a new table with round-0's values (new ids, so
 *            the composites are new tables and modelling makes its frames): the structure's whole cost on the SAME
 *            games (P3's bar, read against base; the keys must agree)
 *   shipped  withParams(PLAY_TABLES): the shipped tables (other games: seconds per decision, for the record)
 * Rows give each game's seconds, decisions (chooseAction calls) and turn records.
 *
 *   ai-script: script learn/proofs/ship-time, split 64 (deal (j * 5) % pool of 128 deals, j by SHARD)
 *   Output: one JSON row a deal, summed by sum.mjs ship-time.
 */
import { createInitialGameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent } from '../../../src/ai';
import type { Agent } from '../../../src/ai/agent';
import { playLogged } from '../../lossLog';
import { valueLoops } from '../../../src/ai/valueModel';
import { withParams } from '../../../src/ai/pricing';
import { makeTable, PLAY_TABLES, ROUND_0_TABLE } from '../../../src/ai/params';
import { aiCacheClears } from '../../cache-clears';
import { out, poolDeals, shardOf } from './common';

const ARMS = ['base', 'null', 'shipped'] as const;
const [shard, shards] = shardOf();
const pool = poolDeals();
const deals = Number(process.env.DEALS ?? 128);

/** An agent whose chooseAction calls are counted. */
function counted(agent: Agent, n: { calls: number }): Agent {
  const choose = agent.chooseAction.bind(agent);
  agent.chooseAction = state => {
    n.calls++;
    return choose(state);
  };
  return agent;
}

for (let j = 0; j < deals; j++) {
  if (j % shards !== shard) continue;
  const deal = pool[(j * 5) % pool.length];
  const order = ARMS.map((_, i) => ARMS[(i + j) % ARMS.length]);
  const row: Record<string, unknown> = { kind: 'ship-time', j, seed: deal.seed, first: order[0] };
  for (const arm of order) {
    for (const clear of Object.values(aiCacheClears)) clear();
    valueLoops.clear();
    const tables = arm === 'base' ? ROUND_0_TABLE : arm === 'null' ? { corp: makeTable(), runner: makeTable() } : PLAY_TABLES;
    const n = { calls: 0 };
    const t0 = performance.now();
    const g = withParams(tables, () =>
      playLogged(
        createInitialGameState(deckGameSetup(deal.seed, deal.corp, deal.runner)),
        { corp: counted(createAgent('corp', 'normal'), n), runner: counted(createAgent('runner', 'normal'), n) },
        { corp: deal.corp.name, runner: deal.runner.name }
      )
    );
    row[arm] = { secs: Math.round(performance.now() - t0) / 1000, decisions: n.calls, key: JSON.stringify([g.winner, g.money.creditsAtTurnStart, g.money.scoreAtTurnStart]) };
  }
  out(row);
}
