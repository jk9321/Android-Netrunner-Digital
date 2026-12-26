/** Step 3 positions: the first turn of each recorded game with Urban Art Vernissage in the grip, payable, none installed and a trojan of its kind on ice. GAMES env, prints JSON. */
import { readFileSync } from 'node:fs';
import { getLegalActions } from '../../src/core';
import { T, TROJANS, turns } from './search';

/* eslint-disable @typescript-eslint/no-explicit-any */
const out: any[] = [];
for (const l of readFileSync(process.env.GAMES!, 'utf8').split('\n').filter(x => x.startsWith('{'))) {
  const g = JSON.parse(l);
  const hit = turns(g).find(({ at }) => at.runner.rig.programs.some(c => TROJANS.includes(T(at, c.instanceId))) && getLegalActions(at, 'runner').some((a: any) => a.type === 'INSTALL_CARD' && T(at, a.cardInstanceId) === 'Urban Art Vernissage') && !at.runner.rig.resources.some(c => T(at, c.instanceId) === 'Urban Art Vernissage'));
  if (hit) out.push({ id: `V-${g.seed}`, seed: g.seed, corp: g.corp, runner: g.runner, i: hit.i, turn: hit.at.turnNumber, credits: hit.at.runner.credits, kind: 'V', moves: g.moves.slice(0, hit.i) });
}
console.log(JSON.stringify(out));
