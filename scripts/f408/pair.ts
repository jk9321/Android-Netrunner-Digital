/**
 * Measurement only: puts a switch and a counter into simpleCorp.ts openHqDraws as it loads (the source stays as it ships),
 * then runs arms.ts. Usage there. Runs on bun alone.
 */
import { readFileSync } from 'node:fs';
import { plugin } from 'bun';

const HEAD = /function openHqDraws\(m: Main\): GameAction\[\] \{\n/;
const DRAWS = "  const draws = (id: string) => m.hq";
plugin({
  name: 'f408-arms',
  setup(build) {
    build.onLoad({ filter: /src\/ai\/simpleCorp\.ts$/ }, ({ path }) => {
      const src = readFileSync(path, 'utf8');
      if (!HEAD.test(src) || src.split(DRAWS).length !== 2) throw new Error('openHqDraws has moved: the arms would be the same');
      return {
        loader: 'ts',
        contents: src
          .replace(HEAD, h => `${h}  if ((globalThis as any).__f408.off) return [];\n`)
          .replace(DRAWS, d => `  (globalThis as any).__f408.met++;\n${d}`),
      };
    });
  },
});
await import('./arms');
