/**
 * Corp gameplan probe: the FULL 1x planner Corp plays its turn from a saved state file (STATE=<path>), each action printed.
 */
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, cardDef, executeAction, getLegalActions } from '../../src/core';
import { createAgent } from '../../src/ai';

let s = JSON.parse(readFileSync(process.env.STATE as string, 'utf8')) as GameState;
const corp = createAgent('corp', 'normal');
const name = (id?: string) => {
  const c = [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(k => k.instanceId === id);
  return c ? cardDef(c).title : id ?? '';
};
const turn = s.turnNumber;
for (let i = 0; i < 40 && s.activePlayer === 'corp' && s.turnNumber === turn && !s.winner; i++) {
  const side = activePrompt(s)?.player ?? 'corp';
  if (side !== 'corp' || !getLegalActions(s, 'corp').length) break;
  const a = corp.chooseAction(structuredClone(s)) as GameAction & { cardInstanceId?: string; targetServerId?: string; asNewRemote?: boolean };
  console.log('c' + s.corp.clicks + ' $' + s.corp.credits + '  ' + a.type + ' ' + name(a.cardInstanceId) + (a.targetServerId ? ' ->' + a.targetServerId : a.asNewRemote ? ' ->new' : ''));
  s = executeAction(s, a);
}
