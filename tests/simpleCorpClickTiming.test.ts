import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { SIMPLE, SimpleCorpAI, timedPlays } from '../src/ai/simpleCorp';

// SIMPLE.useItOrLoseIt: a play legal now and not after one more action goes ahead of the steps. The test is the engine's
// own legality (Petty Cash: "Play only if you have not finished an action yet this turn"; a double operation's extra
// click; Synchrocyclotron: "The first double operation you play each turn costs [click] less to play").
const fixture = (): GameState => {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/petty-cash-first.json', import.meta.url), 'utf8'));
  s.log = [];
  return s;
};
const title = (s: GameState, a: GameAction | undefined) => (a && 'cardInstanceId' in a ? cardDef([...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => v.root)].find(c => c.instanceId === a.cardInstanceId)!).title : a?.type);
const timedTitles = (s: GameState) => timedPlays(s, getLegalActions(s, 'corp')).map(a => title(s, a));
const saved = SIMPLE.useItOrLoseIt;
afterEach(() => {
  SIMPLE.useItOrLoseIt = saved;
});

describe('use it or lose it (SIMPLE.useItOrLoseIt)', () => {
  it('Petty Cash at the first click is timed, and the rules play it first (deal 906 T4: 3 credits, 3 clicks)', () => {
    const s = fixture();
    expect(timedTitles(s)).toEqual(['Petty Cash']);
    SIMPLE.useItOrLoseIt = true;
    const a = new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));
    expect(title(s, a)).toBe('Petty Cash');
  });

  it('nothing is timed with one click left', () => {
    const s = fixture();
    s.corp.clicks = 1;
    expect(timedTitles(s)).toEqual([]);
  });

  it('a double at 2 clicks is timed, and not with a rezzed Synchrocyclotron (its discount is in the engine)', () => {
    let s = fixture();
    s.corp.hq = s.corp.hq.filter(c => cardDef(c).title !== 'Petty Cash');
    s.corp.credits = 20;
    s.corp.hq.push(createCardInstance(s, '34103')); // Corporate Hospitality
    const clicks = s.corp.clicks;
    const sync = createCardInstance(s, '36027'); // Synchrocyclotron
    s.corp.hq.push(sync);
    const without = structuredClone(s);
    without.corp.hq = without.corp.hq.filter(c => c.instanceId !== sync.instanceId);
    without.corp.clicks = 2;
    expect(timedTitles(without)).toContain('Corporate Hospitality');
    const install = getLegalActions(s, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === sync.instanceId && a.asNewRemote)!;
    s = executeAction(s, install);
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: sync.instanceId });
    const withSync = structuredClone(s);
    withSync.corp.clicks = 2;
    expect(clicks).toBeGreaterThanOrEqual(2);
    expect(timedTitles(withSync)).not.toContain('Corporate Hospitality');
  });
});
