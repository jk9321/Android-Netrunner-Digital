/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Part 2 hand-off side read: a stop deal played by one tree's src alone (the lockstep's play tree, the parent), printing
 * at each listed step the Runner's agenda points then, at the end of that turn, and the winner: what the played game's
 * Runner got in the rest of the turn of a stop window (lockstep row `step`; the lockstep counts one step per g.step()).
 *   ARGS="TREE=node_modules/.cache/p2-lockstep/0/play POOL=extra SEED=9078 STEPS=222" npx vite-node scripts/learn-part2/outcome.ts
 */
import { join, resolve } from 'node:path';
import { stopDeals } from './decks';

for (const kv of (process.env.ARGS ?? '').split(/\s+/).filter(x => x.includes('='))) {
  const i = kv.indexOf('=');
  process.env[kv.slice(0, i)] = kv.slice(i + 1);
}
const tree = resolve(process.env.TREE ?? '.');
const m = (p: string) => import(/* @vite-ignore */ join(tree, 'src', p));
const d = stopDeals().find(x => x.pool === (process.env.POOL ?? 'extra') && String(x.seed) === process.env.SEED);
if (!d) throw new Error('no such deal');
const steps = (process.env.STEPS ?? '').split(',').filter(Boolean).map(Number);
const core = await m('core/index.ts');
const fx = await m('core/engine/cardEffects.ts');
const { createAgent } = await m('ai/index.ts');
const { GameRunner } = await m('ai/playout.ts');
const { deckGameSetup } = await m('data/decks.ts');
const g = new GameRunner(core.createInitialGameState(deckGameSetup(d.seed, d.corp, d.runner)), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
const pts = (s: any): number => s.runner.scoreArea.reduce((n: number, c: any) => n + fx.agendaPoints(c), 0);
const key = (s: any) => s.turnNumber * 2 + (s.activePlayer === 'corp' ? 0 : 1);
const open: { step: number; key: number; pts: number; run: string }[] = [];
const last = Math.max(...steps);
for (let n = 0; n < 4000 && !g.state.winner; n++) {
  const s = g.state;
  if (steps.includes(n)) open.push({ step: n, key: key(s), pts: pts(s), run: s.activeRun ? `${s.activeRun.server}/${s.activeRun.phase}` : 'none' });
  const more = g.step();
  for (const x of open.splice(0)) {
    if (key(g.state) === x.key && !g.state.winner) open.push(x);
    else console.log(JSON.stringify({ pool: d.pool, seed: d.seed, step: x.step, run: x.run, stolenThisTurn: pts(g.state) - x.pts, runnerPoints: pts(g.state), corpPoints: g.state.corp.scoreArea.reduce((k: number, c: any) => k + fx.agendaPoints(c), 0) }));
  }
  if (!more || (n > last && !open.length)) break;
}
console.log(JSON.stringify({ pool: d.pool, seed: d.seed, winner: g.state.winner ?? null, T: g.state.turnNumber }));
process.exit(0);
