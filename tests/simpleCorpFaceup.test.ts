import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';

// No Docs Allowed (Standard pool deal 700207, T6): three Sacrifice Zone Expansions ("Install only faceup", rule 3.2.3a)
// wait in HQ; the scoring remote (two Maskirovka) locks for 3 of the Corp's 9 credits. The engine offers that card only
// faceup installs, and the rules take one (they used to look for a facedown install only, so the agenda never left HQ).
const board = (): GameState => {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/sacrifice-zone-faceup.json', import.meta.url), 'utf8'));
  s.log = [];
  return s;
};

describe('SimpleCorpAI installs an install-only-faceup agenda', () => {
  it('Sacrifice Zone Expansion goes faceup into the locked scoring remote', () => {
    const s = board();
    const a = new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s)) as Extract<GameAction, { type: 'INSTALL_CARD' }>;
    expect(a.type).toBe('INSTALL_CARD');
    expect(cardDef(s.corp.hq.find(c => c.instanceId === a.cardInstanceId)!).title).toBe('Sacrifice Zone Expansion');
    expect(a.faceUp).toBe(true);
    expect(a.targetServerId).toBe('remote-1');
  });
});
