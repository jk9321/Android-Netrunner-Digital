/** R-D 2e build probe: n518-T15-k1, Sleipnir installed on remote-8; after the Runner's run there ends, its walk of remote-8 again. */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { type GameAction, type GameState, cardDef, getLegalActions } from '../../../../src/core';
import { createAgent } from '../../../../src/ai';
import { GameRunner } from '../../../../src/ai/playout';
import { inDecision } from '../../../../src/ai/handValues';
import { asSide } from '../../../../src/ai/pricing';
import { runLine } from '../../../../src/ai/runner/runLine';
import { serverValue } from '../../../../src/ai/runs';

const s0: GameState = JSON.parse(readFileSync('tests/fixtures/umirror/n518-T15-k1.json', 'utf8'));
const a = getLegalActions(s0, 'corp').find((x: GameAction) => x.type === 'INSTALL_CARD' && 'targetServerId' in x && x.targetServerId === 'remote-8' && cardDef(s0.corp.hq.find(c => c.instanceId === (x as any).cardInstanceId)!).title === 'Sleipnir')!;
const agents: any = { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') };
const g = new GameRunner(structuredClone(s0), agents);
g.apply(a);
for (let k = 0; k < 600 && !g.state.winner; k++) {
  g.step();
  const s = g.state;
  if (s.activePlayer === 'runner' && !s.activeRun && s.runsThisTurn.some(r => r.server === 'remote-8' && !r.successful)) {
    inDecision(s, 'runner', () =>
      asSide('runner', () => {
        const l = runLine(s, 'remote-8', { memory: agents.runner.memory });
        console.log(`after the failed run: clicks ${s.runner.clicks} credits ${s.runner.credits}; line worth ${l.worth.toFixed(2)} reaches ${l.reaches} end ${l.end?.kind}; serverValue ${serverValue(s, 'remote-8', 0, agents.runner.memory).toFixed(2)}`);
        console.log(`  steps ${l.line.map(x => JSON.stringify(x)).join(' ')}`);
        console.log(`  ice ${s.corp.servers['remote-8'].ice.map(c => `${cardDef(c).title}${c.isRezzed ? '(rezzed)' : ''}`).join(', ')}; rig ${[...s.runner.rig.programs, ...s.runner.rig.hardware].map(c => cardDef(c).title).join(', ')}`);
      }),
    );
    break;
  }
}
