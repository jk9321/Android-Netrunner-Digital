/**
 * The R-D checkpoint fix round, the Runner's fixes (brief netrunner-ai/runner-rework/briefs/rd-cp-fix.md rev 1; red team
 * adversarial/2026-12-03-rd-cp-fix/findings.md). Section A: R-239. Sections B and E add their pins below.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { type GameAction, type GameState, createCardInstance, getCardDefinition } from '../src/core';
import { type BreachPurse, serverValueWin } from '../src/ai/runs';
import { stealWinWorth } from '../src/ai/valueModel';
import { newGame } from './helpers';
import { inDecision } from './helpers/pricing';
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

/**
 * B (audit AI-RD2B-ARCHIVES-WIN-SET; red team R5): the Archives set through the steal set's owner (stealSet). Each step reads
 * the purse and the grip the steps before it left (1.16.10, 10.4.4), only the steal that reaches 7 wins (10.3.1c) before its
 * damage (10.3.1a), and the Runner picks the order (7.3.2) and may decline a payable cost (1.16.10a).
 * Méliès City Luxury Line (36026, 3 points, "spend [click]" to steal); Fujii Asset Retrieval (34040, 3 points, 2 net damage
 * when stolen).
 */
describe('B: the Archives steal set', () => {
  const MELIES = '36026';
  const FUJII = '34040';
  const archives = (score: number, codes: string[], grip: number, clicks: number) => {
    const s = newGame(7);
    s.runner.score = score;
    s.corp.score = 0;
    s.runner.grip = s.runner.grip.slice(0, grip);
    const cards = codes.map(c => Object.assign(createCardInstance(s, c), { faceUp: true }));
    s.corp.archives.faceUp = cards;
    s.corp.archives.faceDown = [];
    s.corp.servers.archives.root = [];
    const purse: BreachPurse = { pool: 3, runOnly: 0, fund: 0, clicks, keptRates: [] };
    return inDecision(s, 'runner', () => ({ s, ...serverValueWin(s, 'archives', 0, undefined, false, { purse }, grip), win7: stealWinWorth(s, 'runner') }));
  };

  it('two Méliès with 1 click: one steal, no win; with 2 clicks the win, less the first steal\'s click', () => {
    const one = archives(3, [MELIES, MELIES], 5, 1);
    expect(one.win).toBe(0);
    expect(one.value).toBeGreaterThan(0);
    expect(one.value).toBeCloseTo(archives(3, [MELIES], 5, 1).value, 9); // one steal's worth, the second unpaid
    const two = archives(3, [MELIES, MELIES], 5, 2);
    expect(two.win).toBe(1);
    expect(two.value).toBeLessThan(two.win7);
    expect(two.value).toBeGreaterThan(two.win7 - 3);
  });

  it('two Fujii from 1 point: grip 1 flatlines on the first steal (no win); grip 3 wins, less the first steal\'s damage', () => {
    const one = archives(1, [FUJII, FUJII], 1, 1);
    expect(one.win).toBe(0);
    expect(one.value).toBeLessThan(0); // the forced first steal's flatline, priced by the steal's owner (damageWorth)
    const three = archives(1, [FUJII, FUJII], 3, 1);
    expect(three.win).toBe(1);
    expect(three.value).toBeLessThan(three.win7);
  });

  it('Fujii + Méliès from 1 point, grip 1: Méliès first (its click paid), then Fujii wins (R5); with no click, Fujii alone flatlines', () => {
    expect(archives(1, [FUJII, MELIES], 1, 1).win).toBe(1);
    expect(archives(1, [FUJII, MELIES], 1, 0).win).toBe(0);
  });

  it('a one-agenda set at match point is the win (control)', () => {
    const one = archives(4, [FUJII], 1, 1);
    expect(one.win).toBe(1);
    expect(one.value).toBeCloseTo(one.win7, 9);
  });
});
