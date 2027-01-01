/**
 * Measurement only: F409's two arms on one build. Puts the reserve it replaced (all the unrezzed ice of the agenda's
 * remote where no rez the Corp can pay for holds it) back behind f408/arms.ts's switch as simpleCorp.ts loads (the source
 * stays as it ships), then runs arms.ts: modes, lists and usage there. `met` counts asks of that reserve. Runs on bun alone.
 *   SHARD=0/4 ARGS="mode=lock lists=open n=528 seeds=164000000" bun scripts/f409/pair.ts
 */
import { readFileSync } from 'node:fs';
import { plugin } from 'bun';

const HEAD = /function remoteMoney\(s: GameState, server: ServerState \| undefined\): number \{\n/;
const IMPORT = "import { iceFitsRig, iceNeedNow, lockRezCost, remoteLocked } from './iceFit';";
plugin({
  name: 'f409-arms',
  setup(build) {
    build.onLoad({ filter: /src\/ai\/simpleCorp\.ts$/ }, ({ path }) => {
      const src = readFileSync(path, 'utf8');
      if (!HEAD.test(src) || !src.includes(IMPORT)) throw new Error('remoteMoney has moved: the arms would be the same');
      return {
        loader: 'ts',
        contents: src
          .replace(IMPORT, i => `${i.replace('iceFitsRig', 'runnerTurnHold, iceFitsRig')}`)
          .replace(HEAD, h => `${h}  if ((globalThis as any).__f408.off) {
    if (!server) return 0;
    const now = server.ice.length ? runnerTurnHold(s, server.id).rezCost : Infinity;
    if (Number.isFinite(now)) return now;
    (globalThis as any).__f408.met++;
    return server.ice.filter(c => !c.isRezzed).reduce((n, c) => n + safeRezCost(s, c), 0);
  }\n`),
      };
    });
  },
});
await import('../f408/arms');
