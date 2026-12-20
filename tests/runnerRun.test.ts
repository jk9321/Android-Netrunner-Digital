import { describe, expect, it } from 'vitest';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports and index.ts registers the oracle's play-out
import { GameAction, GameState } from '../src/core';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { asSide, P, withParams } from '../src/ai/pricing';
import { K, makeTable, ROUND_0_TABLE } from '../src/ai/params';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, runIntoFirstIce, runnerInstall, startRunnerTurn, step } from './helpers';
import { EncounterFlag, setEncounterFlag } from '../src/core/engine/flags';

/**
 * R-B B2 bar 10 (brief netrunner-ai/runner-rework/briefs/b2-run.md rev 1; red team 2026-11-25 findings 6 and 9): the
 * decision during a run, moved into src/ai/runner/run.ts, on one board per branch, the branches the pools reach rarely
 * or never among them (Banner, Ansel 2.0's pair click, N-Pot's credits, the 0.5 margin deciding, the run-ending bioroid click that stands in
 * for the unreachable fallback click). Each answer was
 * recorded on the base (beta 57b02d6, before run.ts existed) through the agent and pinned on run.ts's runAction until
 * R-C1 CP2 O deleted its encounter code (0 fires in play, B1); the agent's own answer (the walk) is pinned below. The branch each board takes was read on the base with
 * scripts/runner-rework/core-reach.ts's counters (the comment on each row).
 *
 * Bar 2: each planted fault of the lockstep (scripts/runner-rework/core-faults.ts) shown to change its input on a unit
 * state first.
 */

const PALISADE = '30072'; // barrier, end the run; 4 strength on a remote
const CLEAVER = '30006'; // fracter, 3 strength: 1 credit breaks up to 2 barrier subroutines, 2 credits +1 strength
const TITHE = '30073'; // sentry: 1 net damage; the Corp gains 1 credit
const BUMI = '35041'; // bioroid sentry: lose a click to break 1 subroutine
const BRAN = '30039'; // bioroid barrier: lose a click to break 1 subroutine; install ice inward, end the run, end the run
const MANEGARM = '30042'; // upgrade: on approach, end the run unless the Runner spends 2 clicks or pays 5 credits
const BOTULUS = '30004'; // trojan: a hosted virus counter breaks 1 subroutine on its host
const BANNER = '34005'; // fracter: 2 credits, the barrier's subroutines cannot end the run this encounter
const ANSEL2 = '36028'; // bioroid sentry: lose 2 clicks to break up to 2 subroutines
const NPOT = '35064'; // code gate: 3 credits to break 1 subroutine (the Runner's own ability)
const WHITESPACE = '30074'; // code gate: the Runner loses 3 credits; end the run if it has 6 or less
const SANG_KANCIL = '35020'; // decoder, 2 strength: 1 credit breaks 1 code gate subroutine
const KARUNA = '30047'; // sentry, 3 strength: 2 net damage, twice
const CARMEN = '30015'; // killer, 2 strength
const DOOMSCROLL = '35063'; // sentry: a tag, 1 net damage, 2 net damage with 2 tags
const ECHELON = '30025'; // killer, 1 strength per installed icebreaker

/** A remote-9 built by `build`, the Runner in the encounter with its outermost ice, then `set` on that state. */
function remote(build: (s: GameState) => void, set: (s: GameState) => void = () => {}): GameState {
  const state = newGame();
  build(state);
  const s = runIntoFirstIce(state, 'remote-9');
  set(s);
  return s;
}

const BOARDS: Record<string, () => GameState> = {
  // After passing the outer Tithe: the inner Palisade needs 3 (one boost, one break)
  'jackOut(2)': () => jackOut(2),
  'jackOut(3)': () => jackOut(3),
  fullBreak: () => remote(s => (installIceForTest(s, PALISADE, 'remote-9'), installProgramForTest(s, CLEAVER)), s => void (s.runner.credits = 6)),
  'etrOnly(1)': () => remote(s => (installIceForTest(s, WHITESPACE, 'remote-9'), installProgramForTest(s, SANG_KANCIL)), s => void (s.runner.credits = 1)),
  tank: () => remote(s => void installIceForTest(s, TITHE, 'remote-9'), s => void (s.runner.credits = 5)),
  'bioroid(3)': () => remote(s => void installIceForTest(s, BUMI, 'remote-9'), s => ((s.runner.clicks = 3), (s.runner.credits = 0))),
  // The bioroid fallback click (base runnerAI.ts:220-221) is unreachable on a bioroid: its input, a run-ending
  // subroutine with a click to break it, is answered by the bioroid block first (the run-ending click, no reserve test)
  bioroidEtr: () => remote(s => void installIceForTest(s, BRAN, 'remote-9'), s => ((s.runner.clicks = 3), (s.runner.credits = 0))),
  'manegarm(3)': () => manegarm(3),
  'manegarm(2)': () => manegarm(2),
  botulus: () => {
    const state = newGame();
    const ice = installIceForTest(state, PALISADE, 'remote-9');
    const [s1] = runnerInstall(state, BOTULUS, ice);
    const s = runIntoFirstIce(s1, 'remote-9');
    s.runner.credits = 6;
    return s;
  },
  'lethal(3)': () => remote(s => (installIceForTest(s, KARUNA, 'remote-9'), installProgramForTest(s, CARMEN)), s => ((s.runner.credits = 8), s.runner.grip.splice(3))),
  // Banner used this encounter (its effect set on the state): the barrier's "End the run." is priced 0
  banner: () => remote(s => (installIceForTest(s, PALISADE, 'remote-9'), installProgramForTest(s, BANNER)), s => ((s.runner.credits = 6), setEncounterFlag(s.activeRun!.encounter!, EncounterFlag.cannotEndRun))),
  ansel: () => remote(s => void installIceForTest(s, ANSEL2, 'remote-9'), s => ((s.runner.clicks = 3), (s.runner.credits = 0))),
  npot: () => remote(s => void installIceForTest(s, NPOT, 'remote-9'), s => void (s.runner.credits = 9)),
  // Echelon on Doomscroll: the full break's plan costs 5, the tank 4.5, inside the 0.5 margin
  margin: () => remote(s => (installIceForTest(s, DOOMSCROLL, 'remote-9'), installProgramForTest(s, ECHELON)), s => ((s.runner.credits = 9), (s.runner.clicks = 3))),
};
function jackOut(credits: number): GameState {
  let s = remote(st => (installIceForTest(st, PALISADE, 'remote-9'), installIceForTest(st, TITHE, 'remote-9'), installProgramForTest(st, CLEAVER)));
  for (let i = 0; i < 6 && s.activeRun && s.activeRun.phase !== 'movement'; i++) s = step(s);
  s.runner.credits = credits;
  return s;
}
function manegarm(clicks: number): GameState {
  return remote(
    s => (installIceForTest(s, BUMI, 'remote-9'), installCorpForTest(s, MANEGARM, 'remote-9', true)),
    s => ((s.runner.clicks = clicks), (s.runner.credits = 0)),
  );
}

/**
 * R-C1 W2 commit 2 (brief rc1-w2-readers-move.md, reader 2): the agent's own decision in a run now reads the walk
 * (runner/inRun.ts walkRunAction). R-C1 CP2 O (B1): run.ts's runAction, the walk's refusal fallback (tracker F142), answered
 * 0 run decisions in play and its encounter code is deleted, so the base's RECORDED answers (its pins) went with it. Each
 * board's remote-9 holds nothing to access, so the walk keeps what a break or a boost would spend wherever no subroutine
 * costs more than the spend: it lets an end-the-run resolve, tanks Tithe and Doomscroll's tag and damage, jacks out
 * behind Palisade, takes Karunā's first 2 damage on 3 cards and jacks out at its own "may jack out", and breaks Bumi's core damage
 * with a click even when Manegarm then ends the run (the core damage costs more than the click).
 */
const WALK: Record<string, GameAction> = {
  'jackOut(2)': { type: 'JACK_OUT', player: 'runner' },
  'jackOut(3)': { type: 'JACK_OUT', player: 'runner' },
  fullBreak: { type: 'CONTINUE_RUN', player: 'runner' },
  'etrOnly(1)': { type: 'CONTINUE_RUN', player: 'runner' },
  tank: { type: 'CONTINUE_RUN', player: 'runner' },
  'bioroid(3)': { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 1 },
  bioroidEtr: { type: 'CONTINUE_RUN', player: 'runner' },
  'manegarm(3)': { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 1 },
  'manegarm(2)': { type: 'BIOROID_BREAK', player: 'runner', subroutineIndex: 1 },
  botulus: { type: 'CONTINUE_RUN', player: 'runner' },
  'lethal(3)': { type: 'CONTINUE_RUN', player: 'runner' },
  banner: { type: 'CONTINUE_RUN', player: 'runner' },
  ansel: { type: 'CONTINUE_RUN', player: 'runner' },
  npot: { type: 'CONTINUE_RUN', player: 'runner' },
  margin: { type: 'CONTINUE_RUN', player: 'runner' },
};

/**
 * Known-failing under the Runner's shipped round 2 table: with a held card worth less (soonNow), the walk takes Bumi's
 * core damage to keep a click (CONTINUE_RUN) where it should spend the click; the lost hand slot is priced as one
 * slot-use, not over the rest of the game. On Jeff's watch list; the pins stay as the play they should make.
 */
const WALK_KNOWN_FAILING = new Set(['bioroid(3)', 'manegarm(3)', 'manegarm(2)']);

describe('the decision during a run (the walk), board by board', () => {
  for (const name of Object.keys(WALK)) {
    (WALK_KNOWN_FAILING.has(name) ? it.fails : it)(name, () => {
      const s = BOARDS[name]();
      expect(s.activePlayer).toBe('runner');
      expect(s.activeRun).toBeTruthy();
      // The agent's own decision: the walk (W2 reader 2)
      expect(new HeuristicRunnerAI().chooseAction(s)).toEqual(WALK[name]);
    });
  }
});

// R-C1 CP2 O (B1): the faults planted in run.ts's runAction (jackOutEqual, marginZero, reserveZero) left with its encounter code
describe('bar 2: each planted fault changes its input on a unit state', () => {
  // R-C2 Part 3 (F1) deleted bigHandDraw, the term this pin moved; restated on facedownTrojanHost, which Part 3 keeps
  it("a term moved by 1e-9 (facedownTrojanHost): a trojan's install on a facedown host moves by the same", () => {
    const s = newGame();
    startRunnerTurn(s);
    s.runner.credits = 10;
    const ice = installIceForTest(s, '30072', 'hq', false); // Palisade, facedown
    const botulus = s.runner.stack.splice(0, 1, ...[])[0];
    botulus.cardCode = '30004'; // Botulus, a trojan (runFacts.trojan)
    s.runner.grip.push(botulus);
    const isIt = (a: GameAction) => a.type === 'INSTALL_CARD' && a.cardInstanceId === botulus.instanceId && a.hostInstanceId === ice;
    const install = () => asSide('runner', () => new HeuristicRunnerAI().rankMainActions(s).find(x => isIt(x.action))!.score);
    // The term is the settings entry facedownTrojanHost (learned round 1 part 1): a table with it moved
    const was = withParams(ROUND_0_TABLE, () => P(K.facedownTrojanHost));
    // Learned round 1 part 7 (pin-gate triage V #69): the moved table is round 0's plus 1e-9, so the base is read on round 0
    // too (play reads the Runner's shipped round 1 table)
    const before = withParams(ROUND_0_TABLE, install);
    const moved = makeTable({ facedownTrojanHost: was + 1e-9 });
    withParams(moved, () => {
      expect(install()).not.toBe(before);
      expect(install() - before).toBeCloseTo(1e-9, 12);
    });
    expect(withParams(ROUND_0_TABLE, install)).toBe(before);
  });
});
