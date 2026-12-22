import { describe, expect, it } from 'vitest';
import { HeuristicRunnerAI } from '../src/ai';
import { serverValue } from '../src/ai/breachWorth';
import { creditsAhead } from '../src/ai/iceCosts';
import { runRank } from './helpers/pricing';
import { PACE } from '../src/ai/effectValues';
import { GameState, activePrompt, executeAction } from '../src/core';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, runIntoFirstIce, startRunnerTurn } from './helpers';

const PALISADE = '30072'; // barrier, end the run; strength 4 on a remote
const CLEAVER = '30006'; // fracter, strength 3: 2 credits for +1, 1 credit breaks 2 barrier subroutines

/** A remote behind two rezzed Palisades, the Runner encountering the outer one with Cleaver installed. */
function twoPalisades(credits: number) {
  const state = newGame();
  installIceForTest(state, PALISADE, 'remote-9'); // inner
  installIceForTest(state, PALISADE, 'remote-9'); // outer
  installProgramForTest(state, CLEAVER);
  const s = runIntoFirstIce(state, 'remote-9');
  s.runner.credits = credits;
  return s;
}

describe('Runner AI run budget', () => {
  it('keeps the credits the rezzed ice further in needs', () => {
    const s = twoPalisades(6);
    expect(s.activeRun?.phase).toBe('encounter_ice');
    expect(creditsAhead(s)).toBe(3); // the inner Palisade: one boost and one break
  });

  it("doesn't pay to break ice when it can't afford the rezzed ice behind it", () => {
    // 4 credits: enough for the outer Palisade (3), not for both (6). Paying would only end in a jack out.
    const action = new HeuristicRunnerAI().chooseAction(twoPalisades(4));
    expect(action.type).toBe('CONTINUE_RUN');
  });

  // R-C1 W2: the walk (the agent's own path) lets the outer Palisade end the run: remote-9 holds nothing to access, so no
  // break is worth its credits. R-C1 CP2 O (B1): run.ts's budget, which broke here (BOOST_BREAKER), fired 0 times in play
  // and is deleted with its half of this pin
  it('lets the outer ice end a run on an empty server even when it can pay for the whole way in', () => {
    expect(new HeuristicRunnerAI().chooseAction(twoPalisades(6)).type).toBe('CONTINUE_RUN');
  });
});

const BUMI = '35041'; // bioroid sentry: lose a click to break a subroutine (trash a program, 1 core damage)
const MANEGARM = '30042'; // upgrade: on approach, end the run unless the Runner spends 2 clicks or pays 5 credits

/** R&D behind a rezzed Bumi 1.0, with a rezzed Manegarm Skunkworks in the root (Jeff's game). */
function manegarmGame(clicks: number, credits: number, withManegarm = true) {
  const state = newGame();
  installIceForTest(state, BUMI, 'rd');
  if (withManegarm) installCorpForTest(state, MANEGARM, 'rd', true);
  startRunnerTurn(state);
  state.runner.clicks = clicks;
  state.runner.credits = credits;
  return state;
}

/** Lets the Runner AI play the run on R&D until the Manegarm prompt (or the run ends). */
function runToManegarm(state: GameState, ai = new HeuristicRunnerAI()) {
  let s = executeAction(state, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'rd' });
  for (let i = 0; i < 20 && s.activeRun && !activePrompt(s); i++) s = executeAction(s, ai.chooseAction(s));
  return s;
}

describe('Runner AI and Manegarm Skunkworks (rules 6.9.4g, 1.16.11b)', () => {

  it("doesn't start a run it can't pay Manegarm for", () => {
    // 2 clicks: the run takes one, Bumi's subroutines are tanked, 1 click and 4 credits can't pay Manegarm
    const state = manegarmGame(2, 4);
    state.corp.servers.rd.ice = [];
    expect(runRank(state, 'rd')).toBe(-Infinity);
    // Untangle U1c commit 2 (runScore deleted with the fenced path, tracker R-140; this pin now reads the ranking's walk price, tests/helpers/pricing.ts runRank): at 5 credits
    // runScore offered the run (it can pay the toll); the walk's best line jacks out at once (worth -2.26: R&D's access is
    // worth less than the 5 credits to it), so the run is not offered either way and that half of the pin is dropped
  });

  // Under the re-counted run pace the Runner with a full grip jacks out past Bumi (its clicks buy plays), so
  // these boards empty the grip before the run (clicks are priced by the best plays in hand, plan.clickByPlay)
  const emptyGrip = (s: GameState) => ((s.runner.grip = []), s);
  it('values the server it is running while the run is on', () => {
    const s = runToManegarm(emptyGrip(manegarmGame(5, 7)));
    expect(s.activeRun).toBeTruthy();
    expect(serverValue(s, 'rd')).toBeGreaterThan(3);
  });

  it('pays Manegarm with its spare clicks instead of ending the run', () => {
    // Jeff's game: Bumi broken with 2 clicks, 2 clicks and credits left at Manegarm
    const s = runToManegarm(emptyGrip(manegarmGame(5, 7)));
    const prompt = activePrompt(s)!;
    expect(prompt.kind === 'effect_choice' && prompt.source.cardCode).toBe(MANEGARM);
    // Clicks are priced by the best plays in hand (plan.clickByPlay): with nothing to play they are cheap
    s.runner.grip = [];
    const action = new HeuristicRunnerAI().chooseAction(s);
    expect(action.type === 'RESOLVE_PROMPT' && action.choice.kind === 'effect_choice' && action.choice.optionId).toBe('clicks');
  });

  it('with strong installs in hand at a slow run pace, the run ends before Manegarm under round 1 (round 0: paid with the clicks; the walk; the fenced block kept them, untangle U1c)', () => {
    // Carmen and Marjanah in grip: 2 clicks buy more than one early R&D access.
    // Checked at a slower run pace (fewer, less successful runs): at the measured pace the access wins
    const pace = PACE as unknown as Record<string, number>;
    const saved = { ...pace };
    Object.assign(pace, { runs: 0.9, success: 0.6, hqShare: 0.3, rdShare: 0.35, remoteShare: 0.35 });
    try {
      // A game id of its own: the value caches are keyed by game id and pricing context, not by PACE, so the earlier
      // tests' entries for the same game (priced at the measured pace) would be served here
      const start = manegarmGame(5, 7);
      start.id = `${start.id}:slow-pace`;
      // and a short horizon: the Corp at 4 points leaves 7 turns (cardProfiles.ts turnsLeft), near the 8 the old guess gave
      // at 0 that this test was written on (plan.measuredTurnsLeft, folded 2026-12-03; at 14 turns the trash of Manegarm wins)
      start.corp.score = 4;
      // Untangle U1c (named, M4): the Manegarm block was the fenced path's (R-140) and goes with it; the walk prices each
      // answer's board and pays with the clicks here (W2's ruling asked; the block ended the run: a new expectation, named)
      // Learned round 1 part 7 (pin-gate triage D #27): under the Runner's shipped round 1 table the run ends before
      // Manegarm's toll is asked (the click/credit balance moved with the hand group: the clicks buy more than this R&D
      // access at the slow pace), and the next action is another main-phase choice; round 0 paid the toll with the clicks
      const at = runToManegarm(start);
      expect(at.activeRun).toBeFalsy();
      expect(activePrompt(at)).toBeFalsy();
    } finally {
      Object.assign(pace, saved);
    }
  });

  it('pays 5 credits when it has no clicks to spare and the access is worth it', () => {
    // Late in the game an R&D access is worth more than 5 credits (plan.runModel: steals on the point clock)
    const start = manegarmGame(4, 12);
    start.corp.score = 5;
    start.runner.score = 5;
    // Untangle U1c (named, M4): the Manegarm block was the fenced path's (R-140) and goes with it, so the toll is the
    // walk's answer on that board. The walk breaks only Bumi's core damage and reaches Manegarm with 2 clicks; R-C1 CP2 O
    // (B1): run.ts's click reserve, which played this run to 1 click, is deleted (0 fires in play), so the board is set to
    // 1 click by hand (on a copy: legality is cached per state)
    const reached = runToManegarm(start);
    const toll = activePrompt(reached);
    expect(toll?.kind === 'effect_choice' && toll.source.cardCode).toBe(MANEGARM);
    const s = structuredClone(reached);
    s.runner.clicks = 1;
    const action = new HeuristicRunnerAI().chooseAction(s);
    expect(action.type === 'RESOLVE_PROMPT' && action.choice.kind === 'effect_choice' && action.choice.optionId).toBe('pay');
  });

  // Learned round 2 (pin-gate triage D): under the Runner's round 2 table the walk breaks fewer bioroid subroutines with
  // clicks and reaches Manegarm with 3 (round 0 and round 1: 2); the toll is still reached with clicks to pay it
  it("keeps clicks for Manegarm instead of breaking every bioroid subroutine when credits can't cover it (3 under round 2)", () => {
    const s = runToManegarm(manegarmGame(4, 3));
    const prompt = activePrompt(s);
    expect(prompt?.kind === 'effect_choice' && prompt.source.cardCode).toBe(MANEGARM);
    expect(s.runner.clicks).toBe(3);
  });
});
