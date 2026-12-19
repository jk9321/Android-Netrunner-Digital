/**
 * An installed agenda's advances are paid as the Corp's clicks come (evaluate.ts agendaWorth, paidShare): an advance a
 * later turn pays is paid only if the agenda stood through the Runner turns before it, so an agenda the Runner steals
 * first costs the advances it was given, not all of them.
 * Rules (Comprehensive Rules v26.03): 5.2.6 (advance: a click and a credit), 1.18 (advancement), 7.3.4 (steal on access).
 */
import { describe, expect, it } from 'vitest';
import { cardDef } from '../src/core';
import { advanceTempo, agendaWorth } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import type { GameState } from '../src/core';
import { installForTest, installIceForTest, newGame } from './helpers';

function board(active: 'corp' | 'runner'): { s: GameState; cost: number; points: number } {
  const s = structuredClone(newGame(1));
  installIceForTest(s, '30072', 'remote-1', true);
  const id = installForTest(s, 'agenda', 'remote-1');
  const card = s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!;
  s.activePlayer = active;
  s.corp.credits = 10;
  return { s, cost: cardDef(card).advancement_cost ?? 3, points: cardDef(card).agenda_points ?? 1 };
}

const worth = (s: GameState, cost: number, points: number, steal: number) =>
  inDecision(s, 'corp', () => agendaWorth(s, 0, cost, points, 'remote-1', undefined, false, s.corp, steal));

describe('an agenda pays only the advances it stands to be given', () => {
  it("on the Runner's turn, an agenda surely stolen before the Corp's next turn costs no advance", () => {
    const { s, cost, points } = board('runner');
    expect(worth(s, cost, points, 1)).toBeCloseTo(0, 9);
  });

  it('worth falls as the steal chance rises, and stays above minus the price', () => {
    const { s, cost, points } = board('corp');
    s.corp.clicks = 1;
    const price = inDecision(s, 'corp', () => advanceTempo(s, cost).price);
    let last = Infinity;
    for (const steal of [0, 0.2, 0.4, 0.6, 0.8, 1]) {
      const w = worth(s, cost, points, steal);
      expect(w).toBeLessThanOrEqual(last + 1e-9);
      expect(w).toBeGreaterThan(-price);
      last = w;
    }
  });
});
