/** The Runner's asks of one recorded turn, played by this tree, dumped: every board it was asked on. */
import { writeFileSync, readFileSync } from 'node:fs'; import { gunzipSync } from 'node:zlib'; import { games } from './lib'; import { turns } from './search';
import { createAgent } from '../../src/ai'; import { GameRunner } from '../../src/ai/playout';
const [seed, turn, q] = process.env.AT!.split(':').map(Number); const f = `/tmp/bd-${process.pid}.jsonl`; writeFileSync(f, gunzipSync(readFileSync('scripts/r504/games.jsonl.gz')));
const g = games(f, (x: any) => x.seed === seed)[0]; const ag: any = createAgent('runner', 'normal'); let upto = 0;
for (const { at, i, states } of turns(g) as any) { for (; upto <= i; upto++) if (states[upto].activePlayer === 'runner') ag.runnerContext().remember(states[upto]); if (at.turnNumber !== turn) continue;
  const s0 = structuredClone(at); if (q) s0.id += '-v' + q; const mem = [...ag.runnerContext().memory]; const R: any = createAgent('runner', 'normal'); for (const [x, y] of mem) R.runnerContext().memory.set(x, y);
  const G: any = new GameRunner(s0, { corp: createAgent('corp', 'normal'), runner: R }), B: any[] = []; let n = 0; const o = R.chooseAction.bind(R); R.chooseAction = (s: any) => { B.push(structuredClone(s)); return o(s); };
  while (!G.state.winner && G.state.turnNumber === turn && G.state.activePlayer === 'runner' && n++ < 400) if (!G.step()) break;
  writeFileSync(process.env.OUT!, JSON.stringify({ mem, B })); }
