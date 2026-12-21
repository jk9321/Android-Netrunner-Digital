import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

// Old Corp untangle step 4a: the Simple Corp rezzes a root card in the card's own window (rezTiming.ts rezAllowed, the one
// shared owner): a click-only asset right before its use (rule 5.6.2a), La Costa Grid in the window before the turn
// begins (5.6.1b-d) where an agenda waits for its counter; other upgrades wait for a run (LEOgards Standard pair +17 of
// 180).
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const decide = (s: GameState): GameAction => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));

describe('SimpleCorpAI rezzes root cards in their window ', () => {
  it("HSR T15: Humanoid Resources (click-only) is rezzed with the 3 clicks its use takes", () => {
    const s = read('b2-hsr-303-t15-hr.json');
    expect(decide(s)).toMatchObject({ type: 'REZ_CARD', cardInstanceId: 'inst-29' });
  });

  it('La Costa Grid with an agenda in its root is rezzed as the turn begins', () => {
    const s = newGame();
    const grid = installCorpForTest(s, '26112', 'remote-9');
    installIceForTest(s, '33043', 'remote-9', false);
    installCorpForTest(s, '30067', 'remote-9');
    s.corp.credits = 10;
    s.activePlayer = 'corp';
    s.turnStep = { kind: 'corp_turn_start' } as GameState['turnStep'];
    expect(decide(s)).toMatchObject({ type: 'REZ_CARD', cardInstanceId: grid });
  });

  it('Tranquility Home Grid waits for a run: no turn-start rez of an upgrade that places nothing as the turn begins', () => {
    const s = newGame();
    const grid = installCorpForTest(s, '26105', 'remote-9');
    installIceForTest(s, '33043', 'remote-9', false);
    installCorpForTest(s, '30067', 'remote-9');
    s.corp.credits = 10;
    s.activePlayer = 'corp';
    s.turnStep = { kind: 'corp_turn_start' } as GameState['turnStep'];
    expect(decide(s)).not.toMatchObject({ type: 'REZ_CARD', cardInstanceId: grid });
  });
});
