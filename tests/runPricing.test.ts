import { describe, expect, it } from 'vitest';
import { createCardInstance, GameState } from '../src/core';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { runEventOptions } from '../src/ai/prompts';
import { runRestWorth } from '../src/ai/runs';
import { runRank } from './helpers/pricing';
import { withDiagnostics } from '../src/ai/diagnostics';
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
  // Learned round 1 part 7 (pin-gate triage D #29) held Tailgate on this board under round 1; under the Runner's shipped
  // round 2 table the planner runs HQ with it again (round 0's answer), and Jailbreak's run is still the pick
  for (const [name, code] of [['Tailgate', TAILGATE], ['Jailbreak', JAILBREAK]] as const) {
    it(`the planner runs HQ with ${name} instead of a plain run (plan.plannerRunEvents)`, () => {
      const s = openHq();
      const id = giveCard(s, 'runner', code);
      // On a short horizon (the Corp at 4 points: 7 turns left, near the 8 of the old guess at 0 this was written on; the
      // switch plan.measuredTurnsLeft was folded 2026-12-03): on a long one it may keep the card for a guarded server, which
      // is fine (Jeff: holding a card for later is fine); this checks the planner prices the card's run at all
      s.corp.score = 4;
      // R1 of the Runner card pass (plan.runnerIntake): the look-ahead also plays out Docklands Pass, whose install edges
      // Tailgate's run (-17.62 over -17.82); the pin is the card's run priced over a plain run of HQ, and no plain run picked
      const lines = new Map<string, number>();
      const action = withDiagnostics(d => {
        d.onCandidates = (side, values, actions) => { if (side === 'runner') actions.forEach((a, i) => lines.set(JSON.stringify(a), values[i])); };
        return new HeuristicRunnerAI({ planner: true }).chooseAction(s);
      });
      const card = [...lines].find(([a]) => a.includes(id));
      expect(card).toBeDefined();
      expect(card![1]).toBeGreaterThan(lines.get(JSON.stringify({ type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' }))!);
      expect(action.type).not.toBe('INITIATE_RUN');
    });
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
    s.activeRun = { server: 'hq', phase: 'movement', icePosition: 1, isSuccessful: false, isJackedOut: false, cannotJackOut: false, accessQueue: [], encounter: null } as unknown as GameState['activeRun'];
    expect(runRestWorth(s)).toBe(0); // the Palisade at position 0 is still ahead
    s.activeRun!.icePosition = 0;
    s.activeRun!.phase = 'movement'; // past it now
    expect(runRestWorth(s)).toBeGreaterThan(0);
  });
});
