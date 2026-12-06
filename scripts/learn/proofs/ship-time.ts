/**
 * Learned round 1 part 7, proof P3 (part7-ship-tables-brief.md): play mode's decision time with per-side tables against
 * play before part 7. One pool deal per process, played three times on the same runner, the order rotated by deal so no
 * arm always runs warm; the harness's clears between games:
 *   base     withParams(round-0): one table for every role, as play was before part 7
 *   null     withParams({ corp, runner }): per-side play tables, each a new table with round-0's values (new ids, so
 *            the composites are new tables and modelling makes its frames): the structure's whole cost on the SAME
 *            games (P3's bar, read against base; the keys must agree)
 *   shipped  withParams(PLAY_TABLES): the shipped tables (other games: seconds per decision, for the record)
 * Rows give each game's seconds, decisions (chooseAction calls), turn records, and per side the time of every decision
 * (ms, one decimal: the Runner's own time gates P3 rev 2, the Corp's is reported by deck).
 * ARMS (env, comma list) picks the arms; default base,shipped (the null arm's bar was met on run 47656265779).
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

const ALL_ARMS = ['base', 'null', 'shipped'] as const;
type Arm = (typeof ALL_ARMS)[number];
const ARMS = (process.env.ARMS ?? 'base,shipped').split(',').filter((a): a is Arm => (ALL_ARMS as readonly string[]).includes(a));
const [shard, shards] = shardOf();
const pool = poolDeals();
const deals = Number(process.env.DEALS ?? 128);

/** One side's decision times in a game. */
interface Times { n: number; ms: number; list: number[] }
const times = (): Times => ({ n: 0, ms: 0, list: [] });

/** An agent whose chooseAction calls are counted and timed. */
function counted(agent: Agent, n: { calls: number }, t: Times): Agent {
  const choose = agent.chooseAction.bind(agent);
  agent.chooseAction = state => {
    n.calls++;
    const t0 = performance.now();
    try {
      return choose(state);
    } finally {
      const ms = performance.now() - t0;
      t.n++;
      t.ms += ms;
      t.list.push(Math.round(ms * 10) / 10);
    }
  };
  return agent;
}

for (let j = 0; j < deals; j++) {
  if (j % shards !== shard) continue;
  const deal = pool[(j * 5) % pool.length];
  const order = ARMS.map((_, i) => ARMS[(i + j) % ARMS.length]);
  const row: Record<string, unknown> = { kind: 'ship-time', j, seed: deal.seed, corpDeck: deal.corp.id, runnerDeck: deal.runner.id, first: order[0] };
  for (const arm of order) {
    for (const clear of Object.values(aiCacheClears)) clear();
    valueLoops.clear();
    const tables = arm === 'base' ? ROUND_0_TABLE : arm === 'null' ? { corp: makeTable(), runner: makeTable() } : PLAY_TABLES;
    const n = { calls: 0 };
    const corp = times(), runner = times();
    const t0 = performance.now();
    const g = withParams(tables, () =>
      playLogged(
        createInitialGameState(deckGameSetup(deal.seed, deal.corp, deal.runner)),
        { corp: counted(createAgent('corp', 'normal'), n, corp), runner: counted(createAgent('runner', 'normal'), n, runner) },
        { corp: deal.corp.name, runner: deal.runner.name }
      )
    );
    row[arm] = { secs: Math.round(performance.now() - t0) / 1000, decisions: n.calls, key: JSON.stringify([g.winner, g.money.creditsAtTurnStart, g.money.scoreAtTurnStart]), corp, runner };
  }
  out(row);
}
