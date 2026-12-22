/**
 * Arruaceiras Crew forward plays (count-only, never merges): 42 recorded boards, each played to the end of the game by both
 * sides' AI from 12 redeals of everything the Runner can't see, with the Crew change on and off (the globalThis.R418 toggle).
 *   ai-script script=r418/forward split=256 (SHARD k/n, OUT_DIR)
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { type GameState, cardDef, findCardAnywhere } from '../../src/core';
import { GameRunner, createAgent } from '../../src/ai';
import * as tp from '../../src/ai/turnPlanner';
import { guessRunnerView } from '../../src/ai/runnerReply';
import { withPricing } from '../../src/ai/pricing';
import { aiCacheClears } from '../cache-clears';

type Board = { grp: string; id: string; state: GameState; mem: [string, string][] };
const boards = JSON.parse(gunzipSync(readFileSync(new URL('./boards.json.gz', import.meta.url))).toString()) as Board[];
const DEALS = 12;
const [shard, of] = (process.env.SHARD ?? '0/1').split('/').map(Number);
const mix = (s: number, j: number) => (Math.imul(s ^ (j * 0x9e3779b9), 0x85ebca6b) ^ (j * 0xc2b2ae35)) >>> 0;
const set = (on: boolean) => {
  (globalThis as { R418?: boolean }).R418 = on;
  for (const c of Object.values(aiCacheClears)) (c as () => void)();
};
boards.forEach((b, q) => {
  for (let w = 0; w < DEALS; w++) {
    if ((q * DEALS + w) % of !== shard) continue;
    set(false);
    const seed0 = tp.decisionSeedFor(b.state, 'runner');
    const world = withPricing({ decisionSeed: mix(seed0, 100 + w) } as never, () => guessRunnerView(b.state, tp.HIDDEN_DRAW_SAMPLE, new Map(b.mem))) as GameState;
    const row: Record<string, unknown> = { q, w, grp: b.grp, id: b.id };
    for (const arm of ['ai', 'crew']) {
      set(arm === 'crew');
      const s = structuredClone(world) as GameState & { rng: unknown; stops: unknown };
      s.rng = { seed: mix(seed0, w), state: mix(seed0, w) };
      s.stops = { corp: 'ai', runner: 'ai' };
      const runner = createAgent('runner') as unknown as { memory: Map<string, string>; chooseAction: (x: GameState, ...z: unknown[]) => { type: string; cardInstanceId?: string } };
      runner.memory = new Map(b.mem);
      let trashes = 0;
      const own = runner.chooseAction.bind(runner);
      runner.chooseAction = (x, ...z) => {
        const a = own(x, ...z);
        const c = a.type === 'USE_ABILITY' && a.cardInstanceId ? findCardAnywhere(x, a.cardInstanceId) : undefined;
        if (c && cardDef(c).title === 'Arruaceiras Crew') trashes++;
        return a;
      };
      try {
        const g = new GameRunner(s as never, { corp: createAgent('corp'), runner } as never);
        let z = 0;
        while (z++ < 12000 && !g.state.winner) if (!g.step()) break;
        const e = g.state;
        row[arm] = { pts: e.runner.score - e.corp.score, win: e.winner ?? null, why: e.winner ? (e.winReason ?? '') : '', T: e.turnNumber, tags: e.runner.tags, rs: e.runner.score, cs: e.corp.score, uses: trashes, steps: z };
      } catch (err) {
        row[arm] = { err: String(err).slice(0, 200) };
      }
    }
    appendFileSync(join(process.env.OUT_DIR!, 'rows.jsonl'), JSON.stringify(row) + '\n');
  }
});
