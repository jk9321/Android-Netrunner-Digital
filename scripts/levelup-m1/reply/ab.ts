/**
 * Local A/B of a play-identical speedup: plays the listed deals on the tree at TREE (default this checkout) and prints,
 * per deal, the steps, winner, a hash of every action played and the game's ms. Run once per tree, alternating, then
 * compare with ab-sum.mjs (same hashes = same games).
 *   TREE=/path/to/other/checkout POOL=std SEEDS=1171,1501 npx vite-node scripts/levelup-m1/reply/ab.ts
 */
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

const tree = resolve(process.env.TREE ?? '.');
const seeds = (process.env.SEEDS ?? '1501').split(',').map(Number);
const POOL = process.env.POOL ?? 'std';
const ai = await import(/* @vite-ignore */ `${tree}/src/ai/index.ts`);
const po = await import(/* @vite-ignore */ `${tree}/src/ai/playout.ts`);
const core = await import(/* @vite-ignore */ `${tree}/src/core/index.ts`);
const decks = await import(/* @vite-ignore */ `${tree}/src/data/decks.ts`);
const pool = POOL === 'std' ? (await import(/* @vite-ignore */ `${tree}/src/data/testDecks/standardPool.ts`)).STANDARD_POOL_DECKS : (await import(/* @vite-ignore */ `${tree}/scripts/nsg-sample-decks.ts`)).ALL_DECKS;
const corps = pool.filter((d: { side: string }) => d.side === 'corp');
const runners = pool.filter((d: { side: string }) => d.side === 'runner');
for (const seed of seeds) {
  const p = Math.floor((seed - 1001) / 10);
  const c = corps[Math.floor(p / runners.length)], r = runners[p % runners.length];
  const g = new po.GameRunner(core.createInitialGameState(decks.deckGameSetup(seed, c, r)), { corp: ai.createAgent('corp', 'normal'), runner: ai.createAgent('runner', 'normal') });
  const h = createHash('sha1');
  const t0 = performance.now();
  let n = 0;
  let last = g.state;
  while (n < 6000 && g.step()) {
    n++;
    h.update(JSON.stringify(g.state.log.at(-1) ?? null));
    last = g.state;
  }
  h.update(JSON.stringify({ ...last, log: last.log.length, signals: undefined }));
  console.log(JSON.stringify({ tree, seed, corp: c.id, runner: r.id, steps: n, T: g.state.turnNumber, winner: g.state.winner, hash: h.digest('hex').slice(0, 16), ms: Math.round(performance.now() - t0) }));
}
