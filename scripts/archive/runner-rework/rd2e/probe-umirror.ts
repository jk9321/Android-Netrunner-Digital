/**
 * R-D 2e build probe (the umirror E1 pin, n518-T15-k1): each Corp candidate played, then the Runner's turn (Normal), its
 * runs logged; run with OLD_S2=1 on a tree that keeps the old failed-run zero to compare.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { type GameAction, type GameState, cardDef, getLegalActions } from '../../../../src/core';
import { createAgent } from '../../../../src/ai';
import { GameRunner } from '../../../../src/ai/playout';

const s0: GameState = JSON.parse(readFileSync('tests/fixtures/umirror/n518-T15-k1.json', 'utf8'));
const title = (s: GameState, a: GameAction) => {
  const id = 'cardInstanceId' in a ? a.cardInstanceId : undefined;
  const c = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(x => x.instanceId === id) : undefined;
  return `${a.type}:${c ? cardDef(c).title : ''}:${'targetServerId' in a ? (a.targetServerId ?? '') : ''}`;
};
const want = ['INSTALL_CARD:Sleipnir:remote-8', 'PLAY_OPERATION_OR_EVENT:Caveat Emptor:'];
for (const a of getLegalActions(s0, 'corp')) {
  const t = title(s0, a);
  if (!want.includes(t)) continue;
  {
    const agents: any = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
    const g = new GameRunner(structuredClone(s0), agents);
    g.apply(a);
    const start = g.state.log.length;
    for (let k = 0; k < 600 && g.state.turnNumber <= s0.turnNumber + 1 && !g.state.winner; k++) g.step();
    const log = g.state.log.slice(start).map(l => l.message).filter(m => /run|stole|score|Accessing|ended/i.test(m));
    console.log(`${t}: winner ${g.state.winner ?? '-'} R ${g.state.runner.score} C ${g.state.corp.score}`);
    for (const m of log.slice(0, 14)) console.log(`   ${m}`);
  }
}
