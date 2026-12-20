import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai'; // the AI entry: registers the reply agents and the oracle's play-out
import { GameAction, GameState, executeAction, getCardDefinition, getLegalActions } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';

// tests/purgeLine.test.ts' board (deal 1041 T21): 14 Botulus virus counters (R&D's Tithe, remote-1's Whitespace), the
// Corp with 3 clicks and 27 credits. Rule 5.2.6h: the purge is three clicks, so it must be offered at the first click.
const t21 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/purge-botulus-1041-t21.json', import.meta.url), 'utf8'));

describe('SimpleCorpAI purge', () => {
  it('the rules purge 14 virus counters at the first click', () => {
    const s = t21();
    const a = new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));
    expect(a.type).toBe('PURGE_VIRUS');
  });

  it('with the look-ahead the turn purges or installs its winning agenda (as purgeLine.test.ts)', () => {
    let s = t21();
    const corp = new SimpleCorpAI();
    const agenda = s.corp.hq.find(c => getCardDefinition(c.cardCode).type_code === 'agenda')!;
    const turn = s.turnNumber;
    const played: GameAction[] = [];
    while (s.activePlayer === 'corp' && s.turnNumber === turn && !s.winner && played.length < 12) {
      if (!getLegalActions(s, 'corp').length) break;
      const a = corp.chooseAction(structuredClone(s));
      played.push(a);
      s = executeAction(s, a);
    }
    expect(played.some(a => a.type === 'PURGE_VIRUS' || (a.type === 'INSTALL_CARD' && a.cardInstanceId === agenda.instanceId))).toBe(true);
  }, 240000);
});
