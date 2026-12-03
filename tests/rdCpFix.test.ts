/**
 * The R-D checkpoint fix round, the Runner's fixes (brief netrunner-ai/runner-rework/briefs/rd-cp-fix.md rev 1; red team
 * adversarial/2026-12-03-rd-cp-fix/findings.md). Section A: R-239. Sections B and E add their pins below.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { type GameAction, type GameState, getCardDefinition } from '../src/core';
import { asSide } from '../src/ai/pricing';

type Ranked = { action: GameAction; score: number }[];
const load = <T>(name: string): T => JSON.parse(readFileSync(new URL(`./fixtures/rd-cp/${name}.json`, import.meta.url), 'utf8'));
const rank = (s: GameState): Ranked => asSide('runner', () => (createAgent('runner', 'normal') as unknown as { rankMainActions(s: GameState): Ranked }).rankMainActions(s));
const same = (a: GameAction, b: GameAction) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A, R-239 (tracker R-239; the A7 ruling, R-C1 CP2 O rev 1 S3): NRDB g3 deal 1183 (Totes Undefeated Leo v Trick Shot
 * Zahya) at 0176074, T6, 1 click, 8 credits. remote-2 is iceless, its root a rezzed Regolith Mining License with 3 credits.
 * Hannah "Wheels" Pilintra's "[click]: Gain [click]. Run a remote server" spends no net click, and the breach nets 0 (the
 * trash's 2.75 against its 3), so its row scored exactly 0 and topped a board where every click action is below 0.
 * No rules change: AI scoring only (a card's "run a server", 6.1.4).
 */
describe('R-239: a free card-begun run that buys nothing is not offered', () => {
  const board = load<{ action: GameAction; state: GameState }>('r239-1183-t6');
  const hannah = board.action;
  const withRegolith = (credits: number): GameState => {
    const s = structuredClone(board.state);
    for (const c of s.corp.servers['remote-2'].root) if (c.tokens?.credit !== undefined) c.tokens.credit = credits;
    return s;
  };

  it('1183 T6: Hannah\'s run is -Infinity, and the pick is a click action', () => {
    const ranked = rank(structuredClone(board.state));
    expect(ranked.find(r => same(r.action, hannah))?.score).toBe(-Infinity);
    expect(ranked[0].action.type).toBe('GAIN_CREDIT');
    expect(ranked[0].score).toBeLessThan(0);
  });

  it('the twin with a breach worth something keeps the run: Regolith at 12 credits, and at 6 (just above 0)', () => {
    for (const credits of [12, 6]) {
      const ranked = rank(withRegolith(credits));
      expect(same(ranked[0].action, hannah), `Regolith ${credits}`).toBe(true);
      expect(ranked[0].score).toBeGreaterThan(0);
    }
  });

  it('the control: a card-begun run that spends a click keeps its negative score (the cut reads spendsClick)', () => {
    const ranked = rank(structuredClone(board.state));
    const s = board.state;
    const bahia = ranked.find(r => 'cardInstanceId' in r.action && s.runner.grip.some(c => c.instanceId === (r.action as { cardInstanceId: string }).cardInstanceId && getCardDefinition(c.cardCode).title === 'Bahia Bands'));
    expect(bahia, 'Bahia Bands in the grip').toBeDefined();
    expect(bahia!.score).toBeLessThan(0);
    expect(Number.isFinite(bahia!.score)).toBe(true);
  });
});
