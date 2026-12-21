/**
 * Where the Runner has actually run (ai-threat-delete, 2026-11-16; brief-threat-delete.md rev 2, red team findings 1-2).
 * The Runner's runs are public: it announces the server it runs (rules 6.1.2a, 6.9.1a). A human who keeps running one
 * server should be read as running it again; self-play cannot show this hole (our Runner runs where its own scorer
 * says), so it is pinned here. Both pins are KNOWN-FAILING, and are owed to Stage D: the Corp reads where the Runner
 * will run and has run as an input to its counts, through the Runner's owner (registry row "Where the Runner will run").
 *
 * - Bugs #15 and #34, HQ: what the Corp stakes on HQ (iceValues serverStake) reads PACE shares only, not the runs the
 *   Runner made there. This fails on beta c5f0ac0 too: #34's HQ fix (Alarm Clock's free run, the run record on HQ) and
 *   the #15 last-turn patch fed only evaluate.ts centralExposure, which no game called (deleted in V-B B6).
 * - Bug #34b, remotes: the run record (plan.runRecord, corpAI noteRuns; deleted) blended the remotes the Runner ran on its last turns into the
 *   threat's run chance. It passed on beta c5f0ac0 and fails since the threat was deleted: the one live thing
 *   ai-threat-delete gives up.
 *
 * Stage D item 2 (2026-11-17) measured this and built nothing: Jeff parked it until the Runner rework
 * (/mnt/project-files/netrunner-ai/stage-d/item2-runner-runs/design-answer.md, counts in design-note.md). Both pins wait
 * for the Runner rework (the reply's next turn, found-list row 36) and for the run averages in tuning (row 37).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameAction, GameState, actingSide, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { serverStake } from '../src/ai/iceValues';
import { inDecision } from './helpers/pricing'; // Offworld Office, 4 to advance

/** Report #34 (Jeff's Runner test game 2) replayed to the Corp's first decision of `turn`. */
function report34(turn: number): GameState {
  const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-34.json', import.meta.url), 'utf8'));
  let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
  if (report.startStops) s = { ...s, stops: report.startStops };
  for (const m of report.moves as GameAction[]) {
    const decision = s.activePlayer === 'corp' && s.corp.clicks > 0 && actingSide(s) === 'corp' && !s.pendingPrompts.length && m.type !== 'START_TURN';
    if (decision && s.turnNumber === turn) break;
    s = executeAction(s, m);
  }
  return s;
}

describe('the Corp reads where the Runner has actually run (Stage D debt; rules 6.1.2a, 6.9.1a)', () => {
  // Waits for the Runner rework (found-list row 36) and the averages in tuning (row 37): design-answer.md
  it.fails('known-failing, bugs #15 and #34 (HQ): after HQ runs on each of the Runner’s last four turns, the Corp stakes more on HQ than with no runs', () => {
    const s = report34(12);
    expect(s.runnerLastTurnRuns.some(r => r.server === 'hq')).toBe(true);
    const none = structuredClone(s);
    none.runnerLastTurnRuns = [];
    const ran = inDecision(s, 'corp', () => serverStake(s, s.corp.servers.hq));
    const never = inDecision(none, 'corp', () => serverStake(none, none.corp.servers.hq));
    expect(ran).toBeGreaterThan(never);
  });
});
