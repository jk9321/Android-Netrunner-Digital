/**
 * The agenda gate's HQ side (corp/candidates.ts hqAgendaRisk) counts the runs a turn the Runner makes on HQ, as the remote
 * side (stealOdds) counts its choice to run. Before, it read the take of one run as the take of the turn: counted over the
 * 663 g3 games of the plain-step arm (scripts/gameplan/gate-calib.ts, CI 50237408388), an HQ agenda read at 0.21 was taken
 * 0.09 of the time, at 0.36 0.17, at 0.73 0.34: about PACE.runs x hqShare (0.49) of the read. So the gate let agendas
 * into remotes at 0.3-0.5 steal odds as "safer than HQ".
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type GameState } from '../src/core';
import '../src/ai';
import { inDecision } from '../src/ai/handValues';
import { hqAgendaRisk } from '../src/ai/corp/candidates';
import { PACE, runShare, runSuccess } from '../src/ai/effectValues';
import { breachAccesses } from '../src/ai/runs';

// seed 2072 T11, the Corp's turn; its three HQ cards made Orbital Superiority (an agenda)
const board = (): GameState => {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/steal-odds/semak.json', import.meta.url), 'utf8'));
  for (const c of s.corp.hq) c.cardCode = '30068';
  return s;
};

describe("hqAgendaRisk: HQ's runs a turn, one run's take each", () => {
  it('the take of a turn: runs on HQ x runSuccess x accesses / |HQ|', () => {
    const s = board();
    inDecision(s, 'corp', () => {
      const size = s.corp.hq.length;
      const one = runSuccess(s, 'hq') * Math.min(1 + breachAccesses(s, 'hq').accesses, size) / size;
      expect(one).toBeGreaterThan(0);
      expect(hqAgendaRisk(s)).toBeCloseTo(Math.min(1, PACE.runs * runShare(s, 'hq') * one), 10);
      // About half a run on HQ a turn: below one run's take
      expect(hqAgendaRisk(s)).toBeLessThan(one);
    });
  });
});
