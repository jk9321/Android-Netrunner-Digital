/**
 * Measurement only: F409's two arms on one build. Puts the reserve it replaced (simpleCorp.ts remoteMoney: all the unrezzed
 * ice of the agenda's remote where no rez the Corp can pay for holds it) back into holdMoney's two readers, the advance
 * and the rez on another server, behind f408/arms.ts's switch as simpleCorp.ts loads (the source stays as it ships), then
 * runs arms.ts: modes, lists and usage there. `met` counts asks where the two reserves differ. Runs on bun alone.
 *   SHARD=0/4 ARGS="mode=lock lists=open n=528 seeds=164000000" bun scripts/f409/pair.ts
 */
import { readFileSync } from 'node:fs';
import { plugin } from 'bun';

const HEAD = /function holdMoney\(s: GameState, server: ServerState\): number \{\n/;
plugin({
  name: 'f409-arms',
  setup(build) {
    build.onLoad({ filter: /src\/ai\/simpleCorp\.ts$/ }, ({ path }) => {
      const src = readFileSync(path, 'utf8');
      if (!HEAD.test(src)) throw new Error('holdMoney has moved: the arms would be the same');
      return {
        loader: 'ts',
        contents: src.replace(HEAD, h => `${h}  const sw = (globalThis as any).__f408;
  if (sw.off) {
    const old = remoteMoney(s, server), now = lockRezCost(s, server.id, Infinity);
    if (old !== (Number.isFinite(now) ? now : 0)) sw.met++;
    return old;
  }\n`),
      };
    });
  },
});
await import('../f408/arms');
