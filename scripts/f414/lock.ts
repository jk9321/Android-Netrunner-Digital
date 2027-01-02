/**
 * Measurement only: puts a switch and a counter where a later order question is met while an order is played out
 * (src/ai/prompts.ts laterOrder), as the file loads (the source stays as it ships), then runs arms.ts. Usage there. Runs on
 * bun alone.
 *   off, before its deadline: that question is answered as a question of its own, each choice played out again
 *   met: the order questions the priced side met there, the only place the two arms can part
 */
import { readFileSync } from 'node:fs';
import { plugin } from 'bun';

const LATER = '  return order ? engineOrder(order) : answerPrompt(board, activePrompt(board)!.side);\n';
const SW = '(globalThis as any).__f414';
plugin({
  name: 'f414-arms',
  setup(build) {
    build.onLoad({ filter: /src\/ai\/prompts\.ts$/ }, ({ path }) => {
      const src = readFileSync(path, 'utf8');
      if (src.split(LATER).length !== 2) throw new Error('laterOrder has moved: the arms would be the same');
      const own = `  if (order && ordersPriced(order.side)) {\n    ${SW}.met++;\n    if (!${SW}.on) {\n      if (performance.now() < ${SW}.until) return answerPrompt(board, order.side);\n      ${SW}.cut = true;\n    }\n  }\n`;
      return { loader: 'ts', contents: src.replace(LATER, () => own + LATER) };
    });
  },
});
await import('./arms');
