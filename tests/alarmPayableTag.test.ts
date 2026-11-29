import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AlarmTracker } from '../scripts/alarms';
import { GameState, createCardInstance } from '../src/core';
import { resourceTrashHqCost } from '../src/core/engine/actions/basic';

/**
 * 'payable tag not used' (F127 ruling (iv), netrunner-ai/f127-tag-carry/ruling-phase-a.md): 'tag not used' with the
 * trash's full cost payable, the click, 2 credits (rule 4.4.1) and Sebastião Souza Pessoa's card from HQ for a
 * connection (`resourceTrashHqCost`). 'tag not used' stays as it was. Position: bug report #13's game (Sebastião),
 * tagged, with Manuel Lattes de Moura (a connection) as the only resource; the Corp has 8 credits.
 */
function position(hqCards: number): GameState {
  const s: GameState = JSON.parse(readFileSync(new URL('./fixtures/bug-report-13-synapse.json', import.meta.url), 'utf8'));
  s.pendingPrompts = [];
  s.activeRun = null;
  s.turnStep = undefined;
  s.runner.tags = 1;
  s.corp.credits = 8;
  s.corp.hq = Array.from({ length: hqCards }, () => createCardInstance(s, '30055')); // Pings
  const manuel = createCardInstance(s, '34075'); // Manuel Lattes de Moura
  manuel.isRezzed = true;
  manuel.faceUp = true;
  s.runner.rig.resources = [manuel];
  return s;
}

/** One Corp turn: it starts, clicks for a credit, then (if `useTag`) the tag count drops, and the turn passes. */
function corpTurn(s: GameState, useTag = false): AlarmTracker {
  const tracker = new AlarmTracker(() => 0);
  const runnerBefore: GameState = { ...structuredClone(s), activePlayer: 'runner', turnNumber: 2 };
  const start: GameState = { ...structuredClone(s), activePlayer: 'corp', turnNumber: 3 };
  start.corp.clicks = 3;
  tracker.step(runnerBefore, start);
  const credit: GameState = structuredClone(start);
  credit.corp.clicks = 2;
  credit.corp.credits += 1;
  tracker.step(start, credit, { type: 'GAIN_CREDIT', player: 'corp' });
  let last = credit;
  if (useTag) {
    last = structuredClone(credit);
    last.runner.tags = 0;
    tracker.step(credit, last);
  }
  tracker.step(last, { ...structuredClone(last), activePlayer: 'runner', turnNumber: 3 });
  return tracker;
}
const kinds = (t: AlarmTracker) => t.alarms.map(a => a.kind);

describe("'payable tag not used' alarm", () => {
  it('fires beside tag not used when the HQ card Sebastião adds is there to pay, and counts the payable turn', () => {
    const s = position(2);
    expect(resourceTrashHqCost(s, s.runner.rig.resources[0])).toBe(1);
    const t = corpTurn(s);
    expect(kinds(t)).toEqual(['tag not used', 'payable tag not used']);
    expect(t.tagTurns).toEqual({ payable: 1, used: 0 });
  });

  it('does not fire with HQ empty (the trash is not payable); tag not used still does', () => {
    const t = corpTurn(position(0));
    expect(kinds(t)).toEqual(['tag not used']);
    expect(t.tagTurns).toEqual({ payable: 0, used: 0 });
  });

  it('counts a payable turn with the tag used, and fires neither alarm', () => {
    const t = corpTurn(position(2), true);
    expect(kinds(t)).toEqual([]);
    expect(t.tagTurns).toEqual({ payable: 1, used: 1 });
  });
});
