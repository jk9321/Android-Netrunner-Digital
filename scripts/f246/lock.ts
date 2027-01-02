/**
 * Measurement only: puts a switch and a counter at the two places the held-money build changes, as the files load (the
 * source stays as it ships), then runs arms.ts. Usage there. Runs on bun alone.
 *   a  rezTiming.ts opensAgendaRemote: off, no rez is passed for another remote's agenda
 *   b  turnPlanner.ts planTurn: off, the Corp's list is cut at PLANNER.candidates
 */
import { readFileSync } from 'node:fs';
import { plugin } from 'bun';

const SW = '(globalThis as any).__f246';
const REZ_HEAD = 'export function opensAgendaRemote(state: GameState, card: CardInstance): boolean {\n';
const LIST = "const first = side === 'corp' ? open : open.slice(0, PLANNER.candidates);";
function put(path: string, find: string, by: string) {
  const src = readFileSync(path, 'utf8');
  if (src.split(find).length !== 2) throw new Error(`${path} has moved: the arms would be the same`);
  return { loader: 'ts' as const, contents: src.replace(find, () => by) };
}
plugin({
  name: 'f246-arms',
  setup(build) {
    build.onLoad({ filter: /src\/ai\/rezTiming\.ts$/ }, ({ path }) => put(path, REZ_HEAD, `${REZ_HEAD}  if (!${SW}.a) return false;\n`));
    build.onLoad({ filter: /src\/ai\/turnPlanner\.ts$/ }, ({ path }) =>
      put(path, LIST, `if (side === 'corp') ${SW}.list = Math.max(${SW}.list, open.length);\n  const first = side === 'corp' && ${SW}.b ? open : open.slice(0, PLANNER.candidates);`));
  },
});
await import('./arms');
