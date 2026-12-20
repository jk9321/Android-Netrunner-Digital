import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, getLegalActions } from '../src/core';
import { weakensServer } from '../src/ai/simpleCorp';

// Scatter Field (35042) gets +4 strength only while it is the only ice protecting its server: a second ice in front of it
// leaves the server weaker (Jeff 12-20: the old Corp stacked ice on it). keepStrength reads that on the board after the install.
const board = (): GameState => {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/sacrifice-zone-faceup.json', import.meta.url), 'utf8'));
  s.log = [];
  const proto = s.corp.servers['remote-1'].ice[0];
  const scatter: CardInstance = { ...structuredClone(proto), instanceId: 'test-scatter', cardCode: '35042', isRezzed: true };
  const second: CardInstance = { ...structuredClone(proto), instanceId: 'test-ice', cardCode: proto.cardCode, isRezzed: false, advancementCounters: 0 };
  s.corp.servers['remote-2'] = { id: 'remote-2', name: 'Server 2', isRemote: true, ice: [scatter], root: [] };
  s.corp.hq.push(second);
  return s;
};

const installOn = (s: GameState, server: string) =>
  getLegalActions(s, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === 'test-ice' && a.targetServerId === server) as GameAction;

describe('SimpleCorpAI keepStrength', () => {
  it('an ice in front of a lone Scatter Field weakens the server; one on another server does not', () => {
    const s = board();
    const ice = s.corp.hq.find(c => c.instanceId === 'test-ice')!;
    const onScatter = installOn(s, 'remote-2');
    const elsewhere = installOn(s, 'remote-1');
    expect(onScatter).toBeDefined();
    expect(elsewhere).toBeDefined();
    expect(weakensServer(s, onScatter, ice)).toBe(true);
    expect(weakensServer(s, elsewhere, ice)).toBe(false);
  });
});
