/**
 * F204 (brief netrunner-ai/fixes/parhelion-corp/brief.md, rev 1 item 1): one owner for a side's clicks at its next turn
 * start. Rules 1.11.2 ("As the first step of a player's turn, they gain an allotted number of clicks"), 5.6.1a and
 * 5.7.1a (the Corp, the Runner gains allotted clicks). The engine's formula (turn.ts turnStartClicks: maxClicks plus
 * active cards' allotted clicks, Basilar Synthgland 2KVJ, and the next turn's bonus, Hypoxia, Caveat Emptor, Aggressive
 * Trendsetting) is read by the AI's owner (nextTurnMoney.ts nextTurnClicks); in the 5.7.1b window (`runner_turn_start`)
 * the bonus is already in the Runner's clicks, so they are read as they stand.
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createCardInstance, GameState } from '../src/core';
import { turnStartClicks } from '../src/core/engine/actions/turn';
import { turnReach } from '../src/ai/corp/hold';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { allottedClicks, nextClicks, nextTurn, nextTurnClicks } from '../src/ai/nextTurnMoney';
import { laterTurns } from '../src/ai/iceValues';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, passTurn } from './helpers';

const PALISADE = '30072', AGENDA = '30044', TREMOLO = '33080', BASILAR = '33086';
type Case = 'none' | 'basilar' | 'hypoxia' | 'caveat+1' | 'caveat-1';
const CASES: { k: Case; clicks: number }[] = [
  { k: 'none', clicks: 4 },
  { k: 'basilar', clicks: 5 }, // +1 allotted every turn (1.11.2)
  { k: 'hypoxia', clicks: 3 }, // -1 allotted for the next turn
  { k: 'caveat+1', clicks: 5 }, // Caveat Emptor's +1 mode
  { k: 'caveat-1', clicks: 3 }, // Caveat Emptor's -1 mode (threat 6)
];

/** The 12-04 red team's probe board (probe 4): a Palisade remote with an agenda, the Runner with Tremolo and 0 credits, the Corp's turn. */
function board(k: Case): GameState {
  const s = newGame(3);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.stack.push(...s.runner.grip.splice(0));
  s.runner.credits = 0;
  installIceForTest(s, PALISADE, 'remote1', true);
  installCorpForTest(s, AGENDA, 'remote1');
  installProgramForTest(s, TREMOLO);
  if (k === 'basilar') {
    const b = createCardInstance(s, BASILAR);
    b.isRezzed = true;
    s.runner.rig.hardware.push(b);
  }
  if (k === 'hypoxia' || k === 'caveat-1') s.runner.bonusClicksNextTurn = -1;
  if (k === 'caveat+1') s.runner.bonusClicksNextTurn = 1;
  return s;
}

describe('F204: the engine export is the turn start formula', () => {
  it.each(CASES)('$k: the Runner starts its turn with max(0, allotted + bonus) = $clicks', ({ k, clicks }) => {
    const s = board(k);
    const { allotted, bonus } = turnStartClicks(s, 'runner');
    expect(Math.max(0, allotted + bonus)).toBe(clicks);
    expect(allotted).toBe(k === 'basilar' ? 5 : 4);
    expect(passTurn(structuredClone(s)).runner.clicks).toBe(clicks);
  });

  it('the Corp: Aggressive Trendsetting +1 for its next turn is the bonus part', () => {
    const s = newGame(3);
    s.corp.bonusClicksNextTurn = 1;
    expect(turnStartClicks(s, 'corp')).toEqual({ allotted: 3, bonus: 1 });
    expect(nextClicks(s)).toBe(4); // as before the owner: maxClicks + bonusClicksNextTurn
    expect(allottedClicks(s, 'corp')).toBe(3); // a reader over several turns leaves the one-turn bonus out
    const corpTurn = passTurn(passTurn(structuredClone(s)));
    expect(corpTurn.corp.clicks).toBe(4);
  });
});

describe("F204: the AI's owner reads it", () => {
  it.each(CASES)("$k, the Corp's turn: nextTurn has the Runner's real $clicks clicks", ({ k, clicks }) => {
    const s = board(k);
    expect(nextTurn(s).clicks).toBe(clicks);
    expect(nextTurnClicks(s, 'runner')).toBe(clicks);
  });

  it.each(CASES)('$k, the 5.7.1b window: the clicks as they stand ($clicks), the bonus already in them', ({ k, clicks }) => {
    const s = passTurn(board(k));
    expect(s.runner.bonusClicksNextTurn ?? 0).toBe(0);
    s.turnStep = { kind: 'runner_turn_start' }; // the window before the Runner's turn formally begins
    expect(nextTurnClicks(s, 'runner')).toBe(clicks);
    // Once the turn has begun (5.7.1d), the next turn is the one after it: no one-turn bonus
    s.turnStep = null;
    expect(nextTurnClicks(s, 'runner')).toBe(k === 'basilar' ? 5 : 4);
  });

  it.each(CASES)("$k: the Corp-turn hold walk's budget is the real turn's clicks but the run's ($clicks - 1 credits)", ({ k, clicks }) => {
    const s = board(k);
    const reach = asSide('corp', () => inDecision(s, 'corp', () => turnReach(structuredClone(s), ['remote1'], [[]])));
    expect(reach.budget).toBe(clicks - 1);
    // Palisade on a remote is strength 4: Tremolo (strength 2, +1 for 1) breaks it for 4 credits (probe 4: need 4 or 5)
    if (k === 'basilar') expect(reach.reaches).toBe(true);
    if (k === 'none' || k === 'hypoxia' || k === 'caveat-1') expect(reach.reaches).toBe(false);
  });

  it("laterTurns: a fresh Basilar turn is already the later turns' board; after Hypoxia's turn they have 4 clicks", () => {
    const basilar = passTurn(board('basilar'));
    expect(basilar.runner.clicks).toBe(5);
    expect(laterTurns(basilar)).toBe(basilar);
    const hypoxia = passTurn(board('hypoxia'));
    expect(hypoxia.runner.clicks).toBe(3);
    expect(laterTurns(hypoxia).runner.clicks).toBe(4);
  });
});
