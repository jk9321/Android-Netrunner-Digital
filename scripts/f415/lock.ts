/**
 * Measurement only: whole games with each decision asked twice, run questions remembered (src/ai/boards.ts runOnce, as it
 * ships) and asked each time. Puts the switch and the cap counters in as the files load, then runs arms.ts. Runs on bun alone.
 *   on     false: runOnce asks every time
 *   caps   decisions' questions the work caps answered with "over": the planner's by side, the steal line's search
 */
import { readFileSync } from 'node:fs';
import { plugin } from 'bun';

const SW = '(globalThis as any).__f415';
const edits: [RegExp, string, string][] = [
  [/src\/ai\/boards\.ts$/, '  if (!anchor) return ask();\n', `  if (!anchor || !${SW}.on) return ask();\n`],
  [/src\/ai\/turnPlanner\.ts$/, ': boolean => work >= cap;\n', `: boolean => work >= cap && (${SW}.caps[side]++, true);\n`],
  [/src\/ai\/runner\/stealLine\.ts$/, '    if (e instanceof OverWork) return told(null, true);\n', `    if (e instanceof OverWork) return ${SW}.caps.steal++, told(null, true);\n`],
];
plugin({
  name: 'f415-arms',
  setup(build) {
    for (const [filter, from, to] of edits)
      build.onLoad({ filter }, ({ path }) => {
        const src = readFileSync(path, 'utf8');
        if (src.split(from).length !== 2) throw new Error(`${path} has moved: ${from}`);
        return { loader: 'ts', contents: src.replace(from, () => to) };
      });
  },
});
await import('./arms');
