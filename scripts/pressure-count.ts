/**
 * Runner pressure count, AI side: replays the deals of Jeff's saved Runner games (same seed family, same Corp and
 * Runner decks) with the beta Corp and an AI Runner: RUNNER=beta (createAgent normal) or RUNNER=noplan
 * (HeuristicRunnerAI({ planner: false }), the reply's imagined Runner). Rows as scripts/pressure-count/observe.ts.
 *   SHARD=k/n RUNNER=beta npx vite-node scripts/pressure-count.ts -- <seeds per deal>
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInitialGameState } from '../src/core';
import type { Agent } from '../src/ai/agent';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { PressureObserver } from './pressure-count/observe';

const per = Number((process.env.ARGS ?? process.argv.slice(2).filter(a => a !== '--').join(' ')).split(/\s+/).filter(Boolean)[0] ?? 1);
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const variants = (process.env.RUNNER ?? 'beta,noplan').split(',');
const dir = 'tests/fixtures/human-games';
const deals = readdirSync(dir).filter(x => x.endsWith('.json')).sort()
  .map(f => ({ file: f, r: JSON.parse(readFileSync(join(dir, f), 'utf8')) }))
  .filter(({ r }) => r.moves?.length && r.config?.ai === 'corp');
const runner = (v: string): Agent => (v === 'noplan' ? new HeuristicRunnerAI({ planner: false }) : createAgent('runner', 'normal'));
const games: unknown[] = [];
let job = 0;
for (const v of variants) for (const { file, r } of deals) for (let k = 0; k < per; k++) {
  if (job++ % shards !== shard) continue;
  const seed = r.config.seed + 7919 * (k + 1);
  const gr = new GameRunner(createInitialGameState(deckGameSetup(seed, r.config.corpDeck, r.config.runnerDeck)), { corp: createAgent('corp', 'normal'), runner: runner(v) });
  const obs = new PressureObserver();
  try {
    for (let steps = 0; steps < 6000 && gr.state.turnNumber <= 80; steps++) {
      const before = gr.state;
      if (!gr.step()) break;
      obs.step(before, gr.last ?? undefined, gr.state);
    }
    obs.finish(gr.state);
    games.push({ who: v, file, seed, finished: gr.state.winner != null, turns: obs.turns, game: obs.game });
  } catch (err) {
    console.error(`${v} ${file} ${seed}: ${String(err).slice(0, 200)}`);
  }
  if (process.env.OUT_DIR) {
    mkdirSync(process.env.OUT_DIR, { recursive: true });
    writeFileSync(join(process.env.OUT_DIR, `pressure-${shard}.json`), JSON.stringify(games));
  }
}
console.log(JSON.stringify({ games }));
