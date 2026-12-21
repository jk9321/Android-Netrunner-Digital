import { describe, expect, it } from 'vitest';
import { GameAction, GameState, executeAction } from '../src/core';
import { SimpleCorpAI, triggerRez } from '../src/ai/simpleCorp';
import { installCorpForTest, installIceForTest, newGame, putInHand } from './helpers';

// Jeff 12-20: an upgrade that protects a server in a run (Anoetic Void, Manegarm Skunkworks) waits for the run; one whose
// effect works outside runs is rezzed when the Corp wants the effect, just before it fires (rezTiming.ts ownTurnTrigger,
// from the card's script triggers, no card list): Malapert Data Vault before the score from its server (rule 9.1.4: a
// paid ability window before the score action's effects), Tranquility Home Grid before an install in its root.
const board = (): GameState => {
  const s = newGame();
  s.activePlayer = 'corp';
  s.corp.clicks = 3;
  s.corp.credits = 10;
  return s;
};
const decide = (s: GameState): GameAction => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));

describe('SimpleCorpAI rezzes an off-run upgrade just before its trigger fires (triggerRez)', () => {
  it('Malapert Data Vault is rezzed right before the agenda in its root is scored; with the rez money short, the score goes first', () => {
    const s = board();
    installIceForTest(s, '33043', 'remote-9', false);
    const vault = installCorpForTest(s, '30066', 'remote-9');
    const agenda = installCorpForTest(s, '30067', 'remote-9');
    s.corp.servers['remote-9'].root.find(c => c.instanceId === agenda)!.advancementCounters = 4;
    expect(decide(s)).toMatchObject({ type: 'REZ_CARD', cardInstanceId: vault });
    // The rez keeps the money the agenda remote's ice needs (rezKeepsMoney, as the turn-start rezzes): at 2 credits it waits
    const poor = structuredClone(s);
    poor.corp.credits = 2;
    expect(decide(poor)).toMatchObject({ type: 'SCORE_AGENDA', cardInstanceId: agenda });
  });

  it('a score or install elsewhere, and a run-time upgrade (Manegarm Skunkworks), get no rez', () => {
    const s = board();
    installCorpForTest(s, '30066', 'remote-8');
    installCorpForTest(s, '30042', 'remote-9');
    const agenda = installCorpForTest(s, '30067', 'remote-9');
    expect(triggerRez(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: agenda } as GameAction)).toBeUndefined();
  });

  it('Tranquility Home Grid is rezzed before a card is installed in its root, not before an ice install', () => {
    const s = board();
    const grid = installCorpForTest(s, '26105', 'remote-9');
    const asset = putInHand(s, 'corp', 'asset');
    const ice = putInHand(s, 'corp', 'ice');
    const install = (id: string) => ({ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: id, targetServerId: 'remote-9' }) as GameAction;
    expect(triggerRez(s, install(asset))).toMatchObject({ type: 'REZ_CARD', cardInstanceId: grid });
    expect(triggerRez(s, install(ice))).toBeUndefined();
  });

  it('The Holo Man is rezzed on the line that scores with its counters, and stays unrezzed with no such line', () => {
    const s = board();
    installIceForTest(s, '33043', 'remote-9', false);
    const holo = installCorpForTest(s, '34120', 'remote-9');
    const agenda = installCorpForTest(s, '30067', 'remote-9');
    s.corp.servers['remote-9'].root.find(c => c.instanceId === agenda)!.advancementCounters = 0;
    s.corp.hq = []; // no other line (an econ operation first) to the same score
    // The turn as played (3 advances reach 3 of 4): the rez, click + 4 for 3 counters (no card installed from HQ this turn), an advance, the score
    let t = structuredClone(s);
    const ai = new SimpleCorpAI({ search: false });
    for (let i = 0; i < 8 && t.corp.clicks > 0 && !t.corp.scoreArea.some(c => c.instanceId === agenda); i++) t = executeAction(t, ai.chooseAction(t));
    expect(t.corp.scoreArea.some(c => c.instanceId === agenda)).toBe(true);
    expect(t.corp.servers['remote-9'].root.find(c => c.instanceId === holo)?.isRezzed).toBe(true);
    const bare = structuredClone(s);
    bare.corp.servers['remote-9'].root = bare.corp.servers['remote-9'].root.filter(c => c.instanceId !== agenda);
    expect(decide(bare)).not.toMatchObject({ type: 'REZ_CARD', cardInstanceId: holo });
  });
});
