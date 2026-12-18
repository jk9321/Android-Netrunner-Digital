/**
 * An agenda held in HQ is charged for the Runner turns it waits there (evaluate.ts hqWaits, hqAgendasExposure): through
 * one scoring remote, the cheapest first, an agenda leaves HQ once the Corp has installed it and installed and advanced
 * each one ahead of it (rule 5.2.6). Before, one click each: every agenda left by the next Corp turn's clicks, so a queue
 * of agendas in HQ was charged at most one Runner turn (rules 7.3.4a, 7.3.5a: each access a random card of HQ).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type GameState, cardDef } from '../src/core';
import { advancementRequirement } from '../src/core/engine/cardEffects';
import '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { hqAgendasExposure, hqTake, hqWaits } from '../src/ai/evaluate';
import { runSuccess } from '../src/ai/effectValues';
import { hqRunStake } from '../src/ai/iceValues';
import { breachAccesses } from '../src/ai/runs';

// seed 2072 T11, the Corp's turn, its three HQ cards made Orbital Superiority (an agenda) for the queue
const board = (): GameState => {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/steal-odds/semak.json', import.meta.url), 'utf8'));
  for (const c of s.corp.hq) c.cardCode = '30068';
  return s;
};
const agendas = (s: GameState) => s.corp.hq.filter(c => cardDef(c).type_code === 'agenda');

describe('hqWaits: the Runner turns each HQ agenda waits', () => {
  it('the board: three agendas the Corp knows in HQ', () => {
    expect(agendas(board()).length).toBe(3);
  });

  it('the first leaves with its install; the rest wait for the installs and advances ahead (cheapest first)', () => {
    const s = board();
    s.corp.clicks = 3;
    s.corp.credits = 20;
    const needs = agendas(s).map(c => advancementRequirement(s, c)).sort((a, b) => a - b);
    const turns = (clicks: number) => Math.ceil(Math.max(0, clicks - 3) / 3);
    inDecision(s, 'corp', () => expect(hqWaits(s)).toEqual([0, turns(2 + needs[0]), turns(3 + needs[0] + needs[1])]));
  });

  it('on the Runner turn every agenda waits it out first', () => {
    const s = board();
    Object.assign(s, { activePlayer: 'runner' });
    inDecision(s, 'corp', () => expect(Math.min(...hqWaits(s))).toBeGreaterThanOrEqual(1));
  });
});

describe('hqAgendasExposure over the wait', () => {
  // The planner's leaf is the start of the Corp's next turn, after the sampled reply: the reply's HQ runs are on the board,
  // so the horizon starts at the next Runner turn; one agenda the Corp can install with its clicks waits none of it
  it("the planner's leaf (the Corp's turn start, 3 clicks, one agenda): no Runner turn charged", () => {
    const s = board();
    const keep = agendas(s)[0];
    s.corp.hq = s.corp.hq.filter(c => cardDef(c).type_code !== 'agenda' || c === keep);
    s.corp.clicks = 3;
    inDecision(s, 'corp', () => {
      expect(hqWaits(s)).toEqual([0]);
      expect(hqAgendasExposure(s, 'corp')).toBe(0);
    });
  });

  it('one agenda waiting one Runner turn: the one-turn charge (stake x runSuccess x accesses)', () => {
    const s = board();
    const keep = agendas(s)[0];
    s.corp.hq = s.corp.hq.filter(c => cardDef(c).type_code !== 'agenda' || c === keep);
    s.corp.clicks = 0;
    inDecision(s, 'corp', () => {
      expect(hqWaits(s)).toEqual([1]);
      const accesses = Math.min(1 + breachAccesses(s, 'hq').accesses, s.corp.hq.length);
      expect(hqAgendasExposure(s, 'corp')).toBeCloseTo(hqRunStake(s, 'swing') * runSuccess(s, 'hq') * accesses, 10);
    });
  });

  it('a queue costs more than one turn: each later turn at the chance the agenda was not taken yet', () => {
    const s = board();
    s.corp.clicks = 3;
    s.corp.credits = 20;
    inDecision(s, 'corp', () => {
      const waits = hqWaits(s);
      expect(Math.max(...waits)).toBeGreaterThan(1);
      const take = hqTake(s);
      const turns = (w: number) => Array.from({ length: w }, (_, t) => (1 - take) ** t).reduce((a, b) => a + b, 0);
      const held = waits.reduce((n, w) => n + turns(w), 0) / waits.length;
      const accesses = Math.min(1 + breachAccesses(s, 'hq').accesses, s.corp.hq.length);
      expect(hqAgendasExposure(s, 'corp')).toBeCloseTo(hqRunStake(s, 'swing') * runSuccess(s, 'hq') * accesses * held, 10);
      // one click each (before): no agenda waited past the Corp's three clicks, so nothing was charged
      expect(held).toBeGreaterThan(1 / 3);
    });
  });
});
