import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, executeAction } from '../src/core';
import { createAgent } from '../src/ai';


/**
 * Jeff's bug report (issue #4, 2026-11-02; Jinteki: Restoring Humanity vs René Arcemont, Hard Corp):
 * with the Runner on 4 points and Send a Message (3 points) in HQ, the Corp iced a remote holding a
 * Clearinghouse and played Hansei Review, trashing the Palisade from HQ. The Runner got through HQ's
 * two ice for 2 credits with Buzzsaw and won by stealing Send a Message.
 *
 * The fixture is that game rebuilt at the start of the Corp's turn 13 (Corp 7 credits, Runner 6; HQ
 * Palisade, Hansei Review, Tithe x2, Send a Message). Trashing the agenda is no answer: it would land
 * in unprotected Archives, where the Runner steals it as well.
 */
const turn13 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/bug-report-4-turn13.json', import.meta.url), 'utf8'));

function playTurn(s: GameState, corp = createAgent('corp', 'normal')): GameState {
  for (let i = 0; i < 20 && s.activePlayer === 'corp' && !s.winner; i++) {
    const action = corp.chooseAction(s);
    s = executeAction(s, action);
    if (action.type === 'END_TURN') break;
  }
  return s;
}

const hqIce = (s: GameState) => s.corp.servers.hq.ice.length;

describe('an agenda in HQ that would win the Runner the game (plan.lethalHq, bug report #4)', () => {
  // 'is spotted while HQ is within the Runner's reach' tested the ranking's lethalHqAgenda (deleted, Step 4 Stage C7). Its
  // re-expression on the stake owner is the ice redirect's clause (corp/placement.ts, c0-rulings 15:50Z (1)): the order puts
  // ice on HQ first (tests/corpCandidates.test.ts, bug report #4)

  // Known-failing under the order (c0-rulings 16:00Z (1)): the look-ahead plays Palisade into a new remote and two
  // Clearinghouse advances, HQ ends at two ice. Stage C thought the cause was the playouts' leaf pricing the game-ending
  // steal as ordinary points (valuation, Stage D5); Stage D item 4 found otherwise (below). Also pinned in tests/stageDPins.test.ts
  // Stage D item 4 (2026-11-17, counted, not built; netrunner-ai/stage-d/item4-game-end/design-answer.md sections 7 and 8):
  // neither ordering a game-ending access first nor pricing a near loss moves this board. The reply's Runner never runs HQ
  // here (found-list row 44) and plays with its planner off (row 36), and the count says the third ice does not hold HQ
  // (need 2, budget 9), so this pin asks for a toll, not a hold. Known-failing until the re-counted run pace (HQ 37% of
  // runs, 1.33 runs a turn), as its twin in tests/stageDPins.test.ts: both arms now ice HQ (Palisade, then the
  // Clearinghouse advances and Hansei without trashing HQ ice)
  // Corp coordinator ruling (2026-12-15, counted on R-325a + R-328 + R-329): with iceBump gone the Normal Corp moves Send
  // a Message out of HQ into remote-1 (look-ahead -35.336 vs Palisade on HQ -35.457, margin 0.121; Hard: Palisade on HQ,
  // HQ at 3 ice). Both are accepted: through the engine (12 rng seeds, the Corp then plays its turn, the Runner forced to
  // run), remote-1 (Ansel 1.0, Diviner, then Palisade) is passed 0 of 12, HQ with Palisade's third ice stolen from 0 of 12;
  // the reply Runner's walk does not reach remote-1 (jacks out, line -3.13) with its match-point win term present (0.125).
  // Either way no HQ ice is trashed
  it('gets HQ another layer of ice or moves the agenda behind remote-1, and no HQ ice is trashed (Normal and Hard)', () => {
    for (const agent of [createAgent('corp', 'normal'), createAgent('corp', 'hard', { samples: 6, seed: 1 })]) {
      const s = playTurn(turn13(), agent);
      // plan.plannerSearch (item 4): Normal may lay a fourth layer (plannerBuild tries the ice on a central the threat runs); at least one more is the point
      const sam = s.corp.servers['remote-1'].root.some(c => c.cardCode === '30069'); // Send a Message moved to remote-1
      if (!sam) expect(hqIce(s)).toBeGreaterThanOrEqual(3);
      // The move is fine only while remote-1 keeps the ice the pass count was taken through (Ansel 1.0, Diviner)
      else expect(s.corp.servers['remote-1'].ice.map(c => c.cardCode)).toEqual(expect.arrayContaining(['30038', '30046']));
      expect(s.corp.servers.hq.ice.filter(c => c.isRezzed).map(c => c.cardCode).sort()).toEqual(['30046', '30074']) // Diviner, Whitespace;
    }
  }, 320_000); // 320 s: twice the slowest CI body (159 s, run 49361871056); at 170 s a slow runner timed out
});
