/**
 * The Corp's hold read with the Runner's deck list (corp/hold.ts listHold; RULE-HIDDEN-INFO: the Corp may know both deck
 * lists, never the grip). Boards: the Corp loss review of learned round 1's Corp keep (corp-1 step 15, plus arm), the
 * Runner's turn start before a steal from a server the rig-only read called held; the Runner then installed an icebreaker
 * the rig lacked and got in (netrunner-ai/fixes/pre-round2-corp/f227-boards/, index.json).
 * Rules (Comprehensive Rules v26.03): 5.2.7c (draw), 5.2.7d (install from the grip), 5.2.7f (run), 8.5.6c (a program
 * may be trashed to install another), 10.2.2a (the grip and the stack's order are hidden).
 *   - 1190 T3: Tree Line rezzed on remote-1, no breaker installed; 3 Principia and Rising Tide among 43 unseen cards:
 *     found in the grip or 2 draws more likely than not.
 *   - 3084 T1: unrezzed Ping on remote-1, no breaker installed; 3 Marjanah and Rising Tide among 45 unseen cards.
 *   - 2339 T1: Kessleroid on remote-1; 1 Curupira among 45: found less likely than not, so the server still holds.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, getCardDefinition } from '../src/core';
import '../src/ai';
import { serverHold } from '../src/ai/corp/hold';
import { inDecision } from '../src/ai/handValues';
import { revealInHand } from '../src/core/engine/helpers';

const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f227/board-${name}.json`, import.meta.url), 'utf8')) as GameState;
const hold = (s: GameState, rigOnly = false) => inDecision(s, 'corp', () => serverHold(s, 'remote-1', { when: 'runnerTurn', ...(rigOnly ? { rigOnly } : {}) }));
/** The board with every copy of these titles taken out of the Runner's grip and stack (a list without them). */
const without = (s: GameState, titles: string[]): GameState => {
  const t = structuredClone(s);
  const keep = (c: { cardCode: string }) => !titles.includes(getCardDefinition(c.cardCode)?.title ?? '');
  t.runner.grip = t.runner.grip.filter(keep);
  t.runner.stack = t.runner.stack.filter(keep);
  return t;
};

describe('the hold read knows the Runner\'s deck list', () => {
  for (const name of ['1190-T3', '3084-T1'])
    it(`${name}: the rig alone holds; with the list's barrier breakers the Runner more likely than not gets in`, { timeout: 60_000 }, () => {
      const s = board(name);
      expect(hold(s, true).holds).toBe(true);
      const h = hold(s);
      expect(h.holds).toBe(false);
      expect(h.need).toBeLessThanOrEqual(h.budget);
    });

  it('2339 T1: one Curupira in 45 unseen cards: the server still holds', { timeout: 60_000 }, () => {
    expect(hold(board('2339-T1')).holds).toBe(true);
  });

  it('1190 T3 with no barrier breaker in the list: the server holds', { timeout: 60_000 }, () => {
    expect(hold(without(board('1190-T3'), ['Principia', 'Rising Tide'])).holds).toBe(true);
  });

  it('2339 T1 with Curupira in the grip the Corp has seen: the server does not hold', { timeout: 60_000 }, () => {
    const s = structuredClone(board('2339-T1'));
    const card = s.runner.grip.find(c => getCardDefinition(c.cardCode)?.title === 'Curupira')!;
    expect(card).toBeTruthy();
    // Revealed in the grip (Mutual Favor, MuslihaT): the Corp surely knows it is there (10.2.2b)
    revealInHand(s, 'runner', [card]);
    expect(hold(s).holds).toBe(false);
  });
});
