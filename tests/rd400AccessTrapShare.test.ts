import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import '../src/ai';
import { serverValue } from '../src/ai/breachWorth';
import { trapHit } from '../src/ai/accessPrices';
import { accessTrap, advancedShares, isTrap, remoteAgendaOdds, rootTrapShare } from '../src/ai/serverOdds';
import { onePool } from '../src/ai/hiddenPool';

/**
 * R-400: a facedown root card's trap share counts only the traps that spring on access (accessTrap), the ones trapHit
 * prices. A hostile asset whose effect comes at another time (Clearinghouse and Reaper Function at the Corp's turn start,
 * Hostile Architecture as a card is trashed) is in the rest, an asset to trash; before, it sat in the trap share at a
 * hit of 0, so its chance counted neither as a hit nor as a trash. The bug-report-4 board (Corp's turn 13): remote-5 holds
 * a 2-counter Clearinghouse behind 1 ice; the Runner's pool still holds 3 Urtica Cipher and 2 Clearinghouse.
 */
const URTICA = '30045';
const CLEARINGHOUSE = '30061';
const board = (): GameState => {
  const raw = JSON.parse(readFileSync(new URL('./fixtures/bug-report-4-turn13.json', import.meta.url), 'utf8'));
  return raw.state ?? raw;
};

describe('R-400: the trap share is the access traps', () => {
  it('the class: Clearinghouse and Reaper Function are hostile assets, not access traps; Urtica is one', () => {
    for (const code of [CLEARINGHOUSE, '33107', '33122']) expect([isTrap(code), accessTrap(code)]).toEqual([true, false]);
    expect(accessTrap(URTICA)).toBe(true);
  });

  it('bug-report-4 remote-5: the trap share is the Urtica part of the non-agenda chance, and its hit is Urtica alone', () => {
    const s = board();
    const pool = onePool(structuredClone(s), 'runner').codes;
    expect(pool.filter(c => c === URTICA).length).toBe(3);
    expect(pool.filter(c => c === CLEARINGHOUSE).length).toBe(2);
    const card = s.corp.servers['remote-5'].root[0];
    const agenda = remoteAgendaOdds(structuredClone(s), s.corp.servers['remote-5'], card);
    // Advanceable root kinds: the agendas against the advanceable assets (3 Urtica, 2 Clearinghouse), so 3 of 5 of the rest
    expect(rootTrapShare(structuredClone(s), card, agenda, 'check')).toBeCloseTo((1 - agenda) * 0.6, 9);
    expect(advancedShares(structuredClone(s)).trap).toBeCloseTo((1 - agenda) * 0.6, 9);
    // Each access trap left is an Urtica: 2 counters make 4 net damage, a flatline of the 3-card grip
    expect(trapHit(structuredClone(s), 2, s.runner.grip.length)).toBeGreaterThan(0);
  });

  it('the expected Urtica hit is unchanged; the Clearinghouse share moves to the rest (a trash at 1)', () => {
    const s = board();
    const card = s.corp.servers['remote-5'].root[0];
    const agenda = remoteAgendaOdds(structuredClone(s), s.corp.servers['remote-5'], card);
    const share = rootTrapShare(structuredClone(s), card, agenda, 'check');
    const hit = trapHit(structuredClone(s), 2, s.runner.grip.length);
    // Before: share (1 - agenda) x 5/5 of traps at a hit averaged over 5 (Clearinghouse at 0): the same expected loss
    expect(share * hit).toBeCloseTo((1 - agenda) * 1 * ((hit * 3) / 5), 9);
    expect(serverValue(structuredClone(s), 'remote-5')).toBeGreaterThan(-9.6);
  });
});
