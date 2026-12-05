/**
 * Learned round 1 part 1, proof 3 (part1-brief.md section 3): the four-table recompute-on-hit audit. Training games on
 * the pool (common.ts) with four tables of distinct ids and values (fourTables: x1.3, x0.8, x1.2, x0.9 log, signs mixed
 * per entry), every cache audit that holds a price on: valueModel memo (memoAudit), buildTarget (buildAudit), synergy
 * deckProfile (ownAudit), handValues drawWorth and clickWorth (drawAudit, clickAudit), effectValues damageThreat
 * (threatsAudit), rezMoney (rezMoneyAudit). Each served value is worked out again in the asking frame; a mismatch is a
 * hit the key let through. The hold walk's answers are keyed by the whole question and read no table
 * (tests/learnParams.test.ts); oracles are off in training (playedOut); the census (scripts/learn/census) rules the rest.
 * Half the deals have the Runner as the tuned side (its arm in active.runner), half the Corp; the four tables differ in
 * every role either way, so the side only names whose arm each table is.
 * PLAY=1 on the same deals in play mode (round-0 everywhere): a mismatch there is not a table's.
 *
 *   ai-script: script learn/proofs/audit, args "48", split 64 (deals 0, 15, 30, ... of the pool: spread over decks)
 *   Output: one JSON row a deal (stdout), summed by scripts/learn/proofs/sum.mjs audit.
 */
import { createInitialGameState } from '../../../src/core';
import { deckGameSetup } from '../../../src/data/decks';
import { createAgent } from '../../../src/ai';
import { playLogged } from '../../lossLog';
import { memoAudit, buildAudit, valueLoops } from '../../../src/ai/valueModel';
import { ownAudit } from '../../../src/ai/synergy';
import { clickAudit, drawAudit } from '../../../src/ai/handValues';
import { threatsAudit } from '../../../src/ai/effectValues';
import { rezMoneyAudit } from '../../../src/ai/corp/rezMoney';
import { setTables } from '../../../src/ai/pricing';
import { aiCacheClears } from '../../cache-clears';
import { argsOf, fourTables, out, poolDeals, shardOf } from './common';

const [shard, shards] = shardOf();
const n = Number(argsOf().find(a => /^\d+$/.test(a)) ?? 48);
const play = argsOf().includes('play') || process.env.PLAY === '1';
const pool = poolDeals();
const stride = Math.max(1, Math.floor(pool.length / n));
const audits = { memo: memoAudit, build: buildAudit, own: ownAudit, draw: drawAudit, click: clickAudit, threat: threatsAudit, rezMoney: rezMoneyAudit } as const;

for (let j = 0; j < n; j++) {
  if (j % shards !== shard) continue;
  const deal = pool[(j * stride) % pool.length];
  const tuned = j % 2 ? 'corp' : 'runner';
  const t0 = Date.now();
  for (const clear of Object.values(aiCacheClears)) clear();
  valueLoops.clear();
  setTables(play ? null : fourTables(deal.seed));
  for (const a of Object.values(audits)) {
    const x = a as { on: boolean; checked: number; mismatches: number; reset?: () => void; errors?: unknown[] };
    if (x.reset) x.reset();
    x.checked = x.mismatches = 0;
    if (x.errors) x.errors.length = 0;
    x.on = true;
  }
  try {
    const record = playLogged(createInitialGameState(deckGameSetup(deal.seed, deal.corp, deal.runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') }, { corp: deal.corp.name, runner: deal.runner.name });
    const row: Record<string, unknown> = { kind: 'deal', j, seed: deal.seed, tuned, play, winner: record.winner, turns: record.turns, secs: Math.round((Date.now() - t0) / 1000) };
    for (const [name, a] of Object.entries(audits)) row[name] = { checked: a.checked, wrong: a.mismatches };
    row.memoOtherFrame = { checked: memoAudit.otherFrame, wrong: memoAudit.otherFrameMismatches };
    row.memoWrongBy = Object.fromEntries([...memoAudit.byName].filter(([, r]) => r.mismatches > 0).map(([k, r]) => [k, r.mismatches]));
    out(row);
  } catch (e) {
    out({ kind: 'error', j, seed: deal.seed, error: String((e as Error)?.stack ?? e).slice(0, 600) });
  } finally {
    for (const a of Object.values(audits)) a.on = false;
    setTables(null);
  }
}
