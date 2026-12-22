import { describe, expect, it } from 'vitest';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports and index.ts registers the oracle's play-out
import { createCardInstance, GameAction, GameState } from '../src/core';
import { createAgent } from '../src/ai';
import { withDiagnostics } from '../src/ai/diagnostics';
import { GameRunner } from '../src/ai/playout';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { runEventOptions } from '../src/ai/prompts';
import { runRestWorth } from '../src/ai/runs';
import { runRank } from './helpers/pricing';
import { giveCard, installIceForTest, newGame, startRunnerTurn } from './helpers';

/**
 * Run pricing (Jeff, 2026-11-05, thread "Find why AI card valuation misses cards"). The card-usage
 * report showed run events held on most turns they could be played: the whole-turn planner ended a
 * playout at the run a card starts, so the card's cost counted and its run never did, and a plain
 * run always looked better.
 */
const TAILGATE = '36012';
const JAILBREAK = '30028';
const CLEAN_GETAWAY = '35014';
const RED_TEAM = '30018';
const PALISADE = '30072';
const AGENDA = '30067';

function openHq(credits = 6): GameState {
  const s = newGame();
  startRunnerTurn(s);
  s.runner.credits = credits;
  s.corp.hq = Array.from({ length: 5 }, () => createCardInstance(s, AGENDA)); // 5 cards it can't see
  s.runner.grip = [];
  for (const filler of ['30013', '30034', '30022']) giveCard(s, 'runner', filler); // a normal grip
  return s;
}

describe('run pricing', () => {
  // Clean Getaway is left out: with runCreditsSlide off (Jeff, 2026-11-05) its 3 net credits are worth less than
  // keeping it for a later run, and holding a run event for a better run is fine (Jeff: "holding a card for later is fine")
  // The planner prices the event's HQ run above a plain HQ run, and the turn runs HQ. The pick itself is not pinned: with
  // its 10 rows the planner installs Docklands Pass first on this board (one more access on an HQ of five agendas), a row
  // the event's run is compared with, so the pin is the two rows and the turn's HQ run
  for (const [name, code] of [['Tailgate', TAILGATE], ['Jailbreak', JAILBREAK]] as const) {
    it(`the planner prices HQ with ${name} above a plain HQ run, and the turn runs HQ (plan.plannerRunEvents)`, () => {
      const s = openHq();
      const id = giveCard(s, 'runner', code);
      // On a short horizon (the Corp at 4 points: 7 turns left, near the 8 of the old guess at 0 this was written on; the
      // switch plan.measuredTurnsLeft was folded 2026-12-03): on a long one it may keep the card for a guarded server, which
      // is fine (Jeff: holding a card for later is fine); this checks the planner prices the card's run at all
      s.corp.score = 4;
      let rows: [GameAction, number][] = [];
      withDiagnostics(d => {
        // The root decision's rows: the last runner call (as askTiming.ts reads it)
        d.onCandidates = (side, values, actions) => {
          if (side === 'runner') rows = actions.map((a, i) => [a, values[i]]);
        };
        new HeuristicRunnerAI({ planner: true }).chooseAction(structuredClone(s));
      });
      const event = rows.find(([a]) => 'cardInstanceId' in a && a.cardInstanceId === id);
      const plain = rows.find(([a]) => a.type === 'INITIATE_RUN' && a.targetServerId === 'hq');
      expect(event).toBeDefined();
      expect(plain).toBeDefined();
      expect(event![1]).toBeGreaterThan(plain![1]);
      // The turn played on from the pick runs HQ
      const gr = new GameRunner(structuredClone(s), { corp: createAgent('corp'), runner: new HeuristicRunnerAI({ planner: true }) });
      let ranHq = false;
      for (let i = 0; i < 200 && !gr.state.winner && gr.state.activePlayer === 'runner' && gr.state.turnNumber === s.turnNumber; i++) {
        if (!gr.step()) break;
        ranHq ||= gr.state.activeRun?.server === 'hq' || gr.state.runsThisTurn.some(r => r.server === 'hq');
      }
      expect(ranHq).toBe(true);
    }, 240_000);
  }

  // R-D Part 5 (R-193, brief rd-part5-payoff.md rev 1 P5): the walk prices the gain on the credit owner's slide from the
  // success end's pool (EndParts.payoff, creditCost), the switch that put it on payoutSlide deleted
  it("Clean Getaway's 6 credits are worth more to a broke Runner than a rich one (the owner's slide)", () => {
    const rider = (credits: number) => {
      const s = openHq(credits);
      return runRank(s, 'hq', runEventOptions(CLEAN_GETAWAY, s)) - runRank(s, 'hq');
    };
    expect(rider(2)).toBeGreaterThan(rider(25));
    expect(rider(2)).toBeGreaterThan(6);
  });

  it("Red Team's run takes 3 of its credits (rules: \"If successful, take 3 credits from this resource\")", () => {
    const s = openHq(2);
    const card = createCardInstance(s, RED_TEAM);
    card.tokens.credit = 12;
    s.runner.rig.resources.push(card);
    expect(runRank(s, 'hq', runEventOptions(RED_TEAM, s))).toBeGreaterThan(runRank(s, 'hq'));
  });

  it('a run in progress is worth its breach less the ice still ahead, nothing once that ice stops it (plan.runRest)', () => {
    const s = openHq();
    installIceForTest(s, PALISADE, 'hq'); // no breaker: it ends the run
    s.activeRun = { server: 'hq', phase: 'movement', icePosition: 1, isSuccessful: false, isJackedOut: false, cannotJackOut: false, accessQueue: [], encounter: null, extraAccesses: 0 } as unknown as GameState['activeRun'];
    expect(runRestWorth(s)).toBe(0); // the Palisade at position 0 is still ahead
    s.activeRun!.icePosition = 0;
    s.activeRun!.phase = 'movement'; // past it now
    expect(runRestWorth(s)).toBeGreaterThan(0);
  });
});
