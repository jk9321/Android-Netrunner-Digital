/**
 * R-488 forward test (measurement only, never merges): is trashing a Corp card into a rezzed Hostile Architecture's meat
 * damage worth its cards? scripts/r488/boards.json holds every such ask in the recorded Standard games (run 51717523382)
 * and Jeff's #140 (the trash answer, played, costs grip cards). Each unit is one board and one deal of its hidden cards,
 * dealt from the Runner's view (guessRunnerView under decisionSeed mix(seed, 100 + w), as runner/stealLine.ts deals its
 * boards); on it 'trash' and 'leave' are each played to the end of the game by beta's agents on both sides, with the same
 * dice. One JSON line a unit.
 *   ARGS="deals=12" SHARD=k/256 bun scripts/r488/play.ts
 */
import { readFileSync } from 'node:fs';
import { activePrompt, executeAction, type GameAction, type GameState } from '../../src/core';
import { createAgent } from '../../src/ai';
import { GameRunner } from '../../src/ai/playout';
import { withPricing } from '../../src/ai/pricing';
import { guessRunnerView } from '../../src/ai/runnerReply';
import { decisionSeedFor, HIDDEN_DRAW_SAMPLE } from '../../src/ai/turnPlanner';
import { aiCacheClears } from '../cache-clears';

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const arg = (k: string, d: string): string => (process.env.ARGS ?? '').match(new RegExp(`(?:^|\\s)${k}=(\\S+)`))?.[1] ?? d;
const [shard, shards] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const W = Number(arg('deals', '12'));
const { boards } = JSON.parse(readFileSync(new URL('./boards.json', import.meta.url), 'utf8')) as { boards: Any[] };
const mix = (seed: number, j: number) => (Math.imul(seed ^ (j * 0x9e3779b9), 0x85ebca6b) ^ (j * 0xc2b2ae35)) >>> 0;
const clear = () => { for (const [name, f] of Object.entries(aiCacheClears)) if (name !== 'known') f(); };

for (let u = shard; u < boards.length * W; u += shards) {
  const i = Math.floor(u / W), w = u % W, b = boards[i];
  const state = b.state as GameState;
  const memory = new Map<string, string>(b.memory);
  const seed0 = decisionSeedFor(state, 'runner');
  const world = withPricing({ decisionSeed: mix(seed0, 100 + w) }, () => guessRunnerView(state, HIDDEN_DRAW_SAMPLE, memory));
  const p = activePrompt(world) as Any;
  const out: Any = { i, w, src: b.src, held_back: b.held_back, T: b.T, grip: b.grip, credits: b.credits, card: b.held_back ? '' : b.card, chose: b.chose };
  for (const trash of [true, false]) {
    clear();
    let s: GameState = { ...structuredClone(world), stops: { corp: 'ai', runner: 'ai' } } as GameState;
    s.rng = { seed: mix(seed0, w), state: mix(seed0, w) } as Any;
    const t0 = performance.now();
    try {
      s = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'access_trash', trash } } as GameAction);
      const runner: Any = createAgent('runner');
      runner.memory = new Map(memory);
      const g = new GameRunner(s, { corp: createAgent('corp'), runner });
      for (let k = 0; k < 20000 && !g.state.winner && g.state.turnNumber <= 80 && g.step(); k++);
      const e = g.state as Any;
      out[trash ? 'trash' : 'leave'] = { won: e.winner === 'runner' ? 1 : 0, lost: e.winner === 'corp' ? 1 : 0, flatline: /flatline/i.test(e.winReason ?? '') ? 1 : 0, turns: e.turnNumber, rpts: e.runner.score, cpts: e.corp.score, ms: Math.round(performance.now() - t0) };
    } catch (e) {
      out[trash ? 'trash' : 'leave'] = { err: String(e).slice(0, 120) };
    }
  }
  console.log(JSON.stringify(out));
}
