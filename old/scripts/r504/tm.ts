import { games } from './lib'; import { turns } from './search';
import { createAgent } from '../../src/ai'; import { GameRunner } from '../../src/ai/playout'; import { walkWork } from '../../src/ai/walk/traversal';
const [seed, turn] = process.env.AT!.split(':').map(Number); const g = games('/tmp/rt/games120.jsonl', (x: any) => x.seed === seed)[0];
const ag0: any = createAgent('runner', 'normal'); let upto = 0;
for (const { at, i, states } of turns(g) as any) { for (; upto <= i; upto++) if (states[upto].activePlayer === 'runner') ag0.runnerContext().remember(states[upto]); if (at.turnNumber !== turn) continue;
  for (const arm of (process.env.ARMS ?? '1,2').split(',').map(Number)) { (globalThis as any).noHand = arm < 1; (globalThis as any).noGrip = arm < 2; const w = { ...walkWork } as any;
    const R: any = createAgent('runner', 'normal'); for (const [x, y] of ag0.runnerContext().memory) R.runnerContext().memory.set(x, y); const G: any = new GameRunner(structuredClone(at), { corp: createAgent('corp', 'normal'), runner: R }); let n = 0; const t = performance.now();
    while (!G.state.winner && G.state.turnNumber === turn && G.state.activePlayer === 'runner' && n++ < 400) if (!G.step()) break;
    console.log(process.env.AT, 'arm', arm, Math.round(performance.now() - t), 'ms', Object.entries(walkWork).map(([k, v]: any) => k + ' ' + (v - w[k])).join(' '), 'pts', G.state.runner.score - at.runner.score, 'steps', n); } }
