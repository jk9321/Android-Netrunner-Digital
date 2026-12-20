/**
 * R-399 Standard-pool pair (count-only, never merges): today's Normal Corp v today's Normal Runner on the Standard pool
 * deal list (scripts/r399/std-deals.json = scripts/simple-corp/std-deals.json on ai-corp-simple-std: 2,700 deals, 15 v 15
 * std decks). One JSON line a game: winner, scores, turns, per-side agent ms, value loops. Base and arm run this same
 * script on their own trees.
 *   ai-script script=r399/std-pair split=256 (SHARD k/n, OUT_DIR)
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInitialGameState } from '../../src/core';
import { deckGameSetup } from '../../src/data/decks';
import { GameRunner } from '../../src/ai/playout';
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { IDENTITY_TEST_DECKS } from '../../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';
import { createAgent } from '../../src/ai';
import { valueLoops } from '../../src/ai/valueModel';
import { aiCacheClears } from '../cache-clears';

const DECKS = [...SHIPPED_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
const deckNamed = (name: string) => {
  const d = DECKS.find(x => x.name === name);
  if (!d) throw new Error('no deck ' + name);
  return d;
};
const deals = JSON.parse(readFileSync(new URL('./std-deals.json', import.meta.url), 'utf8')) as [number, string, string][];
type Agent = ReturnType<typeof createAgent>;
/** Every choose* call of `agent` timed (outermost only). */
function timed(agent: Agent): { agent: Agent; clock: { ms: number } } {
  const clock = { ms: 0, depth: 0 };
  for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(agent))) {
    const f = (agent as unknown as Record<string, unknown>)[key];
    if (key === 'constructor' || typeof f !== 'function' || !/^choose/.test(key)) continue;
    (agent as unknown as Record<string, unknown>)[key] = (...a: unknown[]) => {
      if (clock.depth > 0) return (f as (...x: unknown[]) => unknown).apply(agent, a);
      const t = performance.now();
      clock.depth++;
      try {
        return (f as (...x: unknown[]) => unknown).apply(agent, a);
      } finally {
        clock.depth--;
        clock.ms += performance.now() - t;
      }
    };
  }
  return { agent, clock };
}
function game(seed: number, corpName: string, runnerName: string, out: string) {
  const s0 = createInitialGameState(deckGameSetup(seed, deckNamed(corpName) as never, deckNamed(runnerName) as never));
  const corp = timed(createAgent('corp', 'normal'));
  const runner = timed(createAgent('runner', 'normal'));
  const gr = new GameRunner({ ...s0, stops: { corp: 'ai', runner: 'ai' } }, { corp: corp.agent, runner: runner.agent });
  const loops0 = [...valueLoops.values()].reduce((n, v) => n + v, 0);
  const t0 = Date.now();
  let n = 0;
  while (n++ < 20000 && !gr.state.winner && Date.now() - t0 < 40 * 60 * 1000) if (!gr.step()) break;
  const s = gr.state;
  const loops = [...valueLoops.values()].reduce((m, v) => m + v, 0) - loops0;
  appendFileSync(out, JSON.stringify({ seed, corp: corpName, runner: runnerName, winner: s.winner ?? null, cs: s.corp.score, rs: s.runner.score, turns: s.turnNumber, corpMs: Math.round(corp.clock.ms), runnerMs: Math.round(runner.clock.ms), loops }) + '\n');
}
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const outFile = join(process.env.OUT_DIR ?? '.', 'rows.jsonl');
const from = Number(process.env.FROM ?? 0), n = Number(process.env.N ?? deals.length);
deals.slice(from, from + n).forEach((d, j) => {
  if (j % shards !== shard) return;
  for (const clear of Object.values(aiCacheClears)) clear();
  game(d[0], d[1], d[2], outFile);
});
