/**
 * An advanced unseen root card (R-328): only agendas and cards whose text says they can be advanced carry advancement
 * counters (Comprehensive Rules 1.18.3), so its agenda chance is the pool's agendas over the agendas and the advanceable
 * non-agenda root codes (assets and upgrades; the engine's isAdvanceable), and its trap share is the advanceable traps
 * over the same. Byte! (an ambush that cannot be advanced) and Regolith Mining License never count.
 */
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState } from '../src/core';
import { advancedShares, remoteAgendaOdds, rootTrapShare, trapOdds } from '../src/ai/serverOdds';
import { newGame, startRunnerTurn } from './helpers';

const OFFWORLD = '30067', BYTE = '35050', REGOLITH = '30071', HEDGE_FUND = '30075', URTICA = '30045', DRAGO = '33051';

/** HQ and R&D rewritten to `codes` (the rest Hedge Fund), and one more Offworld Office advanced twice alone in remote-1. */
function poolOf(codes: string[]): GameState {
  const s = newGame(1);
  const cards = [...s.corp.hq, ...s.corp.rd];
  cards.forEach((c, i) => void (c.cardCode = codes[i] ?? HEDGE_FUND));
  const root = s.corp.rd.pop()!;
  root.cardCode = OFFWORLD;
  root.advancementCounters = 2;
  s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [], root: [root] };
  startRunnerTurn(s);
  return s;
}
const advanced = (s: GameState) => remoteAgendaOdds(s, s.corp.servers['remote-1'], s.corp.servers['remote-1'].root[0]);

describe('R-328: an advanced root card is one of the cards that can be advanced (1.18.3)', () => {
  it('a pool whose traps and assets cannot be advanced: the advanced card is an agenda (1), no trap share', () => {
    const s = poolOf([OFFWORLD, OFFWORLD, BYTE, BYTE, REGOLITH]);
    expect(trapOdds(s)).toBeGreaterThan(0);
    expect(advanced(s)).toBe(1);
    expect(rootTrapShare(s, s.corp.servers['remote-1'].root[0], advanced(s), 'check')).toBe(0);
  });

  it('a mixed pool: agendas over agendas plus the advanceable assets (Urtica Cipher, a trap; Drago Ivanov, not one)', () => {
    const s = poolOf([OFFWORLD, OFFWORLD, BYTE, BYTE, REGOLITH, URTICA, DRAGO]);
    // 3 Offworld Office (2 in HQ and R&D, 1 the root card) against Urtica and Drago: Byte! and Regolith never count
    expect(advancedShares(s).agenda).toBe(3 / 5);
    expect(advancedShares(s).trap).toBeCloseTo(1 / 5, 12);
    expect(advanced(s)).toBe(3 / 5);
    expect(rootTrapShare(s, s.corp.servers['remote-1'].root[0], advanced(s), 'check')).toBeCloseTo(1 / 5, 12);
  });

  // Agenda-chance owner b1b (M5): agenda, trap and the rest from one denominator. An unadvanced card that is not an
  // agenda is any of the pool's assets and upgrades: Byte! and Urtica are traps among Byte! x2, Regolith, Urtica (assets)
  // and Drago (upgrade), so 3/5 of the rest; trapOdds (traps over traps and agendas) is the centrals' read, not the root's
  it('an unadvanced card splits its non-agenda chance over the pool\'s assets and upgrades', () => {
    const s = poolOf([OFFWORLD, OFFWORLD, BYTE, BYTE, REGOLITH, URTICA, DRAGO]);
    const root = s.corp.servers['remote-1'].root[0];
    root.advancementCounters = 0;
    const agenda = remoteAgendaOdds(s, s.corp.servers['remote-1'], root);
    expect(rootTrapShare(s, root, agenda, 'check')).toBeCloseTo((1 - agenda) * (3 / 5), 12);
    expect(trapOdds(s)).toBeGreaterThan(0);
  });
});
