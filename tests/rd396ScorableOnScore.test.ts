import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { agendaScorable, damageThreat, flatlineOdds, threatDamage } from '../src/ai/damageClock';
import { scoreOdds } from '../src/ai/scoreChance';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';

/**
 * R-396 (split-valuation audit S4, after R-388's trace r-d/r388/trace.md): an agenda's own-turn damage (Orbital
 * Superiority's 4 meat when scored on a tagged Runner, Sting!'s net damage when scored) is a damage-clock threat only
 * when the Corp's turn the clock reads can score it (rule 7.1). Before, Orbital in R&D only, in HQ with nothing
 * installed, or in a 0-counter remote was priced as next turn's 4 meat.
 */
const ORBITAL = '30068'; // advancement requirement 4
const STING = '26041'; // advancement requirement 3
const HEDGE_FUND = '30075';

/** The Runner's turn, tagged, every Corp card in HQ and R&D a Hedge Fund but one copy of `code` on top of R&D. */
function board(code: string, credits = 5): GameState {
  const s = newGame(5);
  startRunnerTurn(s);
  s.runner.tags = 1;
  s.corp.credits = credits;
  s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: HEDGE_FUND }));
  s.corp.rd = s.corp.rd.map((c, i) => ({ ...c, cardCode: i === 0 ? code : HEDGE_FUND }));
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  return s;
}

/** `board` with a facedown card installed in a new remote holding `counters` advancement counters. */
function installed(code: string, counters: number, credits = 5): GameState {
  const s = board(code, credits);
  const id = installCorpForTest(s, HEDGE_FUND, 'remote-9');
  s.corp.servers['remote-9'].root.find(c => c.instanceId === id)!.advancementCounters = counters;
  return s;
}

describe('R-396: an agenda is a damage-clock threat only when the Corp can score it', () => {
  it('Orbital in R&D, nothing installed: no threat (install + 4 advances is more than 3 clicks)', () => {
    const s = board(ORBITAL);
    expect(agendaScorable(s, ORBITAL)).toBe(false);
    expect(threatDamage(s, ORBITAL, true)).toBe(0);
    expect(damageThreat(s, true).burst).toBe(0);
  });

  it('a 0-counter remote card does not make Orbital scorable either', () => {
    expect(threatDamage(installed(ORBITAL, 0), ORBITAL, true)).toBe(0);
  });

  it('a facedown remote card with 2 counters (2 advances to go, 3 clicks, 5 credits): Orbital counts its 4 meat, at the chance of the score', () => {
    const s = installed(ORBITAL, 2);
    expect(agendaScorable(s, ORBITAL)).toBe(true);
    const odds = scoreOdds(s, 3);
    expect(odds).toBeGreaterThan(0);
    expect(flatlineOdds(s, 3, true)).toBeCloseTo(odds);
    expect(flatlineOdds(s, 4, true)).toBe(0);
  });

  it('the Corp\'s money counts: 2 advances to go on 0 credits and 3 clicks is one advance (5.2.6a), not scorable', () => {
    expect(agendaScorable(installed(ORBITAL, 2, 0), ORBITAL)).toBe(false);
    expect(agendaScorable(installed(ORBITAL, 3, 0), ORBITAL)).toBe(true);
  });

  it('the class, not the card: Sting! (requirement 3) is a threat from a 1-counter remote card, not from R&D', () => {
    expect(flatlineOdds(board(STING), 0, true)).toBe(0);
    expect(flatlineOdds(installed(STING, 1), 0, true)).toBeGreaterThan(0);
  });

  it('the clock falls with it: a tagged 1-card grip faces no Orbital kill from R&D, and does once a card is advanced', () => {
    expect(flatlineOdds(board(ORBITAL), 1, true)).toBe(0);
    expect(flatlineOdds(installed(ORBITAL, 2), 1, true)).toBeGreaterThan(0);
  });

  it('the Runner-turn read (corpTurn false) is the card text, unchanged', () => {
    expect(threatDamage(board(ORBITAL), ORBITAL, false)).toBe(4);
  });
});
