import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { createAgent } from '../src/ai';
import { Agent } from '../src/ai/agent';
import { GameRunner } from '../src/ai/playout';
import { remoteAgendaOdds } from '../src/ai/serverOdds';
import { continuing } from './helpers/forcedRun';
import { runnerRootKinds } from '../src/core/engine/helpers';

/**
 * Issues #64, #65 and #66 (saved games in tests/fixtures/runner-issues/issue-64.json and issue-66.json;
 * issue #65's 64 moves are an exact prefix of issue #66's 261 moves).
 *
 * Diagnosis in docs/gemini-prep/issues-64-66.md. Fixes belong to the Runner rework (stages R-B and R-C1),
 * so each reproducible fault is pinned as a known failure (`it.fails`) beside a setup test and a twin that
 * passes today.
 *
 * Each board is replayed move by move with a fresh Normal Runner that observes every board of the replay
 * (its own memory only, no hidden information; rules 1.12, 10.2.2a), and the turn is played forward by
 * GameRunner with a Normal Corp. Boards are edited on a structuredClone before GameRunner inspects them.
 */

interface Saved {
  config: { seed: number; corpDeck: never; runnerDeck: never };
  startStops?: GameState['stops'];
  moves: GameAction[];
}

const saved = (name: string): Saved =>
  JSON.parse(readFileSync(new URL(`./fixtures/runner-issues/${name}.json`, import.meta.url), 'utf8'));

/** The saved game at the Runner's first run of `turn`, and a Normal Runner that watched every board up to it. */
function boardAtRun(name: string, turn: number): { state: GameState; runner: Agent } {
  const r = saved(name);
  let s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  const runner = createAgent('runner', 'normal') as Agent & { observe?: (s: GameState) => void };
  for (const move of r.moves) {
    if (s.turnNumber === turn && s.activePlayer === 'runner' && move.type === 'INITIATE_RUN') {
      runner.observe?.(s);
      return { state: structuredClone(s), runner };
    }
    runner.observe?.(s);
    s = executeAction(s, move);
  }
  throw new Error(`${name}: no Runner run in turn ${turn}`);
}

/** The saved game at the start of the Runner's turn `turn`, and a Normal Runner that watched every board up to it. */
function boardAtRunnerTurnStart(name: string, turn: number): { state: GameState; runner: Agent } {
  const r = saved(name);
  let s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  if (r.startStops) s = { ...s, stops: r.startStops };
  const runner = createAgent('runner', 'normal') as Agent & { observe?: (s: GameState) => void };
  for (const move of r.moves) {
    if (s.turnNumber === turn && s.activePlayer === 'runner') {
      runner.observe?.(s);
      return { state: structuredClone(s), runner };
    }
    runner.observe?.(s);
    s = executeAction(s, move);
  }
  throw new Error(`${name}: no Runner turn ${turn}`);
}

/** Plays forward from the board until `last` ends, calling `see` with each Runner action and the states around it. */
function play(
  state: GameState,
  runner: Agent,
  last: number,
  see: (a: GameAction, before: GameState, after: GameState) => void
): GameState {
  const g = new GameRunner(state, { runner, corp: createAgent('corp') });
  for (let k = 0; k < 4000 && g.state.turnNumber <= last && !g.state.winner; k++) {
    const before = g.state;
    g.step();
    if (g.last?.player === 'runner') see(g.last, before, g.state);
  }
  return g.state;
}

// ------------------------------------------------------------------------------------------------ #64
// AU Co., Semak-samun (35054) rezzed on remote-2 ("End the run unless the Runner suffers 3 net damage",
// only fracters can break). At T4 the Runner has 4 clicks, 5 credits, 3 cards in grip, and no fracter
// (Botulus is on HQ's inner ice). runScore prices the subroutine as 3 net damage with drawBack=true (3.75),
// then answerPrompt at the subroutine chooses "End the run" because evaluate(grip=0) has no drawBack.
const SEMAK_SAMUN = '35054';
const REMOTE_2 = 'remote-2';

function semakRuns(edit?: (s: GameState) => void) {
  const { state, runner } = boardAtRun('issue-64', 4);
  if (edit) edit(state);
  const runs: { endedBySemak: boolean; successful: boolean }[] = [];
  let open: (typeof runs)[number] | null = null;
  play(state, runner, 4, (a, before, after) => {
    if (a.type === 'INITIATE_RUN' || (!before.activeRun && after.activeRun)) {
      open = after.activeRun?.server === REMOTE_2 ? { endedBySemak: false, successful: false } : null;
      if (open) runs.push(open);
    }
    if (!open) return;
    const p = activePrompt(before);
    if (
      a.type === 'RESOLVE_PROMPT' &&
      a.choice.kind === 'effect_choice' &&
      a.choice.optionId === 'end' &&
      p?.kind === 'effect_choice' &&
      p.source.cardCode === SEMAK_SAMUN
    ) {
      open.endedBySemak = true;
    }
    if (!after.activeRun && after.runsThisTurn.some(x => x.server === REMOTE_2 && x.successful)) {
      open.successful = true;
    }
    if (!after.activeRun) open = null;
  });
  return runs;
}

describe('issue #64: run priced as tanking Semak-samun damage, then ended at the subroutine prompt', () => {
  it('#64 setup: at T4 Semak-samun is rezzed on remote-2, grip is 3, and Botulus is not on Semak-samun', () => {
    const { state } = boardAtRun('issue-64', 4);
    const ice = state.corp.servers[REMOTE_2].ice;
    expect(ice.length).toBe(1);
    expect(ice[0].cardCode).toBe(SEMAK_SAMUN);
    expect(ice[0].isRezzed).toBe(true);
    expect(state.runner.grip.length).toBe(3);
    expect(state.runner.credits).toBe(5);
    expect(state.runner.rig.programs.some(p => p.hostedOnId === ice[0].instanceId)).toBe(false);
  });

  // Passes when the Runner makes no run on remote-2 that Semak-samun's subroutine ends
  // (it either does not run there or takes the damage / breaks and gets past).
  it('#64 T4: the Runner makes no run on remote-2 that Semak-samun ends', { timeout: 15_000 }, () => {
    const runs = semakRuns();
    expect(runs.filter(r => r.endedBySemak)).toEqual([]);
  });

  // Twin: the same T4 board with 3 extra cards in grip (6 cards, so taking 3 net damage leaves 3 cards
  // instead of an empty grip): the Runner runs remote-2, takes the 3 net damage and gets in.
  // Learned round 1 part 7 (pin-gate triage D #59): under the Runner's shipped round 1 table the Runner no longer tanks 3 net
  // damage into remote-2's unadvanced facedown card (round 0 took it and found an asset it did not trash); it plays Sure
  // Gamble, installs, draws and runs R&D. No remote-2 run, so none is ended by Semak-samun
  it('#64 twin: with a 6-card grip the Runner does not run remote-2 under round 1 (round 0: ran, tanked Semak-samun, got in)', { timeout: 15_000 }, () => {
    const runs = semakRuns(s => {
      s.runner.grip.push(...s.runner.stack.splice(0, 3));
    });
    expect(runs).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ #65
// The Syndicate, Regolith Mining License (30071) rezzed in unprotected remote-2 (trash cost 3).
// From T4 Runner start (4 clicks, 1 credit), the Runner draws, clicks for 1c twice (reaching 3c),
// runs remote-2, accesses Regolith and declines to trash because dropping to 0c lowers Verbal Plasticity's
// cardRate-based rig value by -2.102 on top of the -5.127 credit spend.
const REGOLITH = '30071';

function regolithAccesses(edit?: (s: GameState) => void, forced = false, lead: GameAction[] = []) {
  const { state, runner } = boardAtRunnerTurnStart('issue-66', 4);
  if (edit) edit(state);
  const accesses: { credits: number; trash: boolean }[] = [];
  // forced: the line today's Runner played this turn before W2 (a draw, two clicks for credits, to 3 credits), then the
  // remote-2 run started there and played on to the access (continuing) by the agent's own path. Untangle U1c: the line is
  // scripted (it was found by playing the fenced path, R-140, which no caller takes since U1c; the board is the same)
  let start = state;
  // lead: a scripted start (the twin: Sure Gamble played, then the remote-2 run), played on by the agent's own path
  if (lead.length) start = lead.reduce((at, a) => executeAction(at, a), structuredClone(state));
  if (forced) {
    let at = structuredClone(state);
    for (const type of ['DRAW_CARD', 'GAIN_CREDIT', 'GAIN_CREDIT'] as const) at = executeAction(at, { type, player: 'runner' } as GameAction);
    if (at.runner.credits !== 3) throw new Error('#65: the scripted line should reach 3 credits');
    start = executeAction(at, { type: 'INITIATE_RUN', player: 'runner', targetServerId: REMOTE_2 });
  }
  play(start, forced || lead.length ? continuing(runner) : runner, 4, (a, before) => {
    const p = activePrompt(before);
    if (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'access_trash' && p?.kind === 'access_trash') {
      const card = before.corp.servers[REMOTE_2]?.root.find(c => c.instanceId === p.cardInstanceId && c.cardCode === REGOLITH);
      if (card) accesses.push({ credits: before.runner.credits, trash: a.choice.trash });
    }
  });
  return accesses;
}

describe('issue #65: run priced for trashing rezzed Regolith Mining License, then declined at access', () => {
  it('#65 setup: at T4 start Regolith Mining License is rezzed in unprotected remote-2 and Runner has 1 credit', () => {
    const { state } = boardAtRunnerTurnStart('issue-66', 4);
    expect(state.corp.servers[REMOTE_2].ice.length).toBe(0);
    expect(state.corp.servers[REMOTE_2].root.some(c => c.cardCode === REGOLITH && c.isRezzed)).toBe(true);
    expect(state.runner.credits).toBe(1);
    expect(state.runner.clicks).toBe(4);
  });

  // Passes when every Runner access of rezzed Regolith Mining License that it can pay to trash ends
  // with it trashed (or the Runner makes no such run). Fixed by R-14h (brief runner-rework/briefs/r14h-last-credits-fix.md,
  // commit 3): the cards Verbal Plasticity draws arrive on a later turn and are tested against that turn's money
  // (handValues.ts drawMoney), so trashing to 0 credits no longer prices them as unplayable. The run is made and the
  // trash paid on this board (the second line), so the pin is not met by an empty list.
  // R-C1 W2 (coordinator's ruling 3, 2026-11-29): the walk runs R&D first on this turn and then has under 3 credits, so
  // the turn makes no affordable Regolith access (a choice between servers, counted in bar 9: "R&D first, then too poor
  // for the Regolith"). The pin is the access answer: the remote-2 run forced where today's Runner made it
  it('#65 T4: every affordable access of rezzed Regolith Mining License ends with it trashed', { timeout: 30_000 }, () => {
    const accesses = regolithAccesses(undefined, true);
    expect(accesses.filter(x => x.credits >= 3 && !x.trash)).toEqual([]);
    expect(accesses.some(x => x.credits >= 3 && x.trash)).toBe(true);
  });

  // Twin: the same T4 board with +4 credits (5 credits total, so trashing Regolith for 3 leaves 2 credits
  // instead of dropping to 0): the Runner runs remote-2 and trashes Regolith Mining License.
  // R-C2 Part 2a moved it: the Runner's line before 2a was Sure Gamble, then the remote-2 run, reaching the access at 9
  // credits. Under 2a the planner's two lines tie (Sure Gamble first and the run first, 26.452: inside the line the run
  // row is now on the board's scale, so the line plays the install before the run), and the run is played first, reaching
  // the access at 5 credits with Sure Gamble (5 credits) in the grip, where the access answer keeps the credits. That
  // access is a board the pin never met before 2a (named in the hand-off). The pin is the access answer at the old line's
  // board: Sure Gamble, then the remote-2 run, played on by the agent's own path
  it('#65 twin: with 4 extra credits the Runner accesses and trashes Regolith Mining License', { timeout: 15_000 }, () => {
    const accesses = regolithAccesses(
      s => {
        s.runner.credits += 4;
      },
      false,
      [
        { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: 'inst-63' },
        { type: 'INITIATE_RUN', player: 'runner', targetServerId: REMOTE_2 },
      ] as GameAction[],
    );
    expect(accesses.length).toBeGreaterThan(0);
    expect(accesses.every(x => x.trash)).toBe(true);
  });
});

// ------------------------------------------------------------------------------------------------ #66a
// The Syndicate, remote-3 protected by Karunā, Brân 1.0, Tithe, Brân 1.0 (inner to outer).
// On T15 and T16 both Brân 1.0s are rezzed (each takes 3 bioroid clicks); with 4 clicks at turn start
// the run's click leaves 3: the Runner spends all 3 clicks on outer Brân 1.0, then jacks out because
// inner Brân 1.0 needs 7 credits (clicks=0) and the Runner only has 4 credits.
// (On T14 outer Brân 1.0 is still unrezzed and Normal Corp declines to rez it; T15 and T16 reproduce.)
const REMOTE_3 = 'remote-3';
const BRAN = '30039';

function remote3Runs(turn: number, edit?: (s: GameState) => void) {
  const { state, runner } = boardAtRun('issue-66', turn);
  if (edit) edit(state);
  const runs: { breaks: number; ended: 'jackedOut' | 'successful' | 'other' }[] = [];
  let open: (typeof runs)[number] | null = null;
  play(state, runner, turn, (a, before, after) => {
    if (a.type === 'INITIATE_RUN' || (!before.activeRun && after.activeRun)) {
      open = after.activeRun?.server === REMOTE_3 ? { breaks: 0, ended: 'other' } : null;
      if (open) runs.push(open);
    }
    if (!open) return;
    if (a.type === 'BIOROID_BREAK') open.breaks++;
    if (a.type === 'JACK_OUT') open.ended = 'jackedOut';
    if (!after.activeRun && after.runsThisTurn.some(x => x.server === REMOTE_3 && x.successful)) {
      open.ended = open.ended === 'jackedOut' ? 'jackedOut' : 'successful';
    }
    if (!after.activeRun) open = null;
  });
  return runs;
}

describe('issue #66a: a run priced past two rezzed Brân 1.0s by more clicks than are left', () => {
  it('#66a setup: at T14-T16 remote-3 has 4 ice (two Brân 1.0s, both rezzed by T15), 4 clicks, and non-empty root on T16', () => {
    for (const turn of [14, 15, 16]) {
      const { state } = boardAtRun('issue-66', turn);
      const srv = state.corp.servers[REMOTE_3];
      expect(srv.ice.length, `turn ${turn}`).toBe(4);
      expect(srv.ice.filter(c => c.cardCode === BRAN).length, `turn ${turn}`).toBe(2);
      expect(srv.ice.filter(c => c.cardCode === BRAN && c.isRezzed).length, `turn ${turn}`).toBe(turn === 14 ? 1 : 2);
      expect(state.runner.clicks, `turn ${turn}`).toBe(4);
      // #66b check: remote-3 root is NOT empty on T16 (unrezzed Manegarm Skunkworks still installed)
      expect(srv.root.length, `turn ${turn} root`).toBeGreaterThan(0);
    }
  });

  // T14 of the saved game: the person playing the Corp rezzed the outer Brân 1.0 during the run. The Normal Corp of
  // this replay declines to, so the fault does not show on this board; stated so that a change here is seen.
  // 10.5 s alone, 15.8 s once on a slow CI machine: 30 s, as the T15 and T16 pins below
  it('#66a T14: with the outer Brân 1.0 left unrezzed by the Normal Corp, no bioroid clicks are spent before a jack-out', { timeout: 30_000 }, () => {
    expect(remote3Runs(14).filter(r => r.breaks > 0 && r.ended === 'jackedOut')).toEqual([]);
  });

  // One pin a turn (review, 2026-11-24): each passes when the Runner makes no run on remote-3 in which it spends
  // bioroid clicks and then jacks out. The same mechanism as issue #59 (tests/runnerDecidedTwice.test.ts): each
  // Brân 1.0 is priced against the same three clicks.
  // B4b: on T16 the one root card sat beside the agenda scored from that root, so the Runner knows it is an upgrade
  // (#66b, rules 4.6.6e, 8.5.6a) and no longer runs there for it. #66a's T16 board is therefore the same board with that
  // card one the Corp installed after the agenda left (its kind unknown: no root-kind mark), so the run #66a prices is
  // still made.
  const unknownRoot = (s: GameState) => void delete s.corp.rootUpgradesKnownToRunner;
  for (const turn of [15, 16]) {
    // 7 to 11 s on CI's checks job, 15.3 s once under load: 30 s keeps it clear of the 2x run-to-run noise
    it(`#66a T${turn}: the Runner does not spend bioroid clicks on Brân 1.0 and then jack out`, { timeout: 30_000 }, () => {
      expect(remote3Runs(turn, turn === 16 ? unknownRoot : undefined).filter(r => r.breaks > 0 && r.ended === 'jackedOut')).toEqual([]);
    });
  }

  // Twin: the same T16 board with the outer Brân 1.0 unrezzed (Corp has 0 credits, so only one rezzed
  // Brân 1.0 stands in the way, which the Runner's 3 clicks after initiating the run cover): the Runner
  // breaks it with clicks and does not jack out in movement.
  // R-C1 W2 bar 6: the walk's end board read the draw-back (5.2.7c) at the board's clicks, so the line that clicks Brân's
  // three subroutines with the turn's last 3 clicks also drew its 3.75 of damage back with them; read at the clicks the
  // line leaves (0) the damage costs its full price and the run is not made (rd is the better run). The pin stays #66a's:
  // no bioroid clicks spent and then a jack-out
  // R-C1 CP2 V8: the outer Brân 1.0, unrezzed and known to the Runner (seen rezzed: the engine's mark, 1.12.5), is walked
  // as itself; the Corp at 0 credits cannot rez it (1.16.1), so it is passed with no outside guess (W2's "not made" was
  // that guess's price), and the run is made as the twin first meant: the inner Brân broken with the turn's 3 clicks, no
  // jack-out
  // Fails since the look-ahead plays out one more play (runner/extraPlace.ts): The Tungsten Tailor goes down first, the run has 2 clicks
  // left for Brân's three subroutines, its first one puts an ice inward and the Runner jacks out. The run is priced higher with 3 clicks
  // to spend than with 4 (48.4 against 45.3), as if that new ice were no ice to pass: the run price's gap, seen now that a play goes first
  it.fails('#66a twin: with only one rezzed Brân 1.0 on T16 no run on remote-3 spends bioroid clicks and jacks out (V8: the run is made, the inner Brân clicked through)', { timeout: 15_000 }, () => {
    const runs = remote3Runs(16, s => {
      unknownRoot(s);
      s.corp.servers[REMOTE_3].ice[3].isRezzed = false;
    });
    expect(runs.filter(r => r.breaks > 0 && r.ended === 'jackedOut')).toEqual([]);
    // Learned round 1 part 7 (pin-gate triage D #60): the run is made and breaks 2 of Brân's subroutines under the shipped
    // round 1 table (3 at round 0): it lets the install fire and keeps a click. Learned round 2 (pin-gate triage D): 3 again
    // under the round 2 table (round 0's answer). 2 again since the damage clock reads the Corp's hand chance (the install
    // fires and a click is kept). 3 again since an agenda's damage as it is scored counts on the clock only when the Corp
    // can score it (R-396): the hand chance's agenda threat is out on this board. 2 again since remote-3's facedown card,
    // behind 4 ice, reads the measured iced-remote share (hiddenPool.ts ICED_REMOTE_AGENDA_FACTOR; recorded as found).
    // 3 since a steal that wins the game is worth more to the Runner (R-544, valueModel.ts stealWinWorth): at 6-2 it
    // keeps no click back for the tag, breaks Brân whole and gets in with its cards in hand
    expect(runs.map(r => r.breaks)).toEqual([3]);
  });
});

// ------------------------------------------------------------------------------------------------ #66b
// Added at review (Runner rework coordinator, 2026-11-24). The report says the T16 run was into a server "knowing there
// was no agenda in this remote". The root is not empty (one unrezzed card), but the reporter is right by the rules: that
// card was in the root on T15 beside the card the Corp then advanced and scored, and a remote server's root holds at
// most 1 asset or agenda (Comprehensive Rules 4.6.6e; 8.5.6a: installing an asset or agenda trashes any other; the
// example under 8.5.13a). So it can only be an upgrade, from open information alone. The Runner prices it as a
// possible agenda (serverValue 22.8 at match point in the diagnosis, docs/gemini-prep/issues-64-66.md). No pin yet:
// the fault is in what the Runner knows (rework stage R-B, B1), and its pin is written with that brief after its count.
// This test only states the public history the pin will stand on.
describe('issue #66b: the card left in remote-3 after the agenda was scored can only be an upgrade', () => {
  it('#66b setup: the one root card of remote-3 on T16 sat beside the agenda scored from that root', () => {
    const t15 = boardAtRun('issue-66', 15).state.corp.servers[REMOTE_3].root.map(c => c.instanceId);
    const t16 = boardAtRun('issue-66', 16).state;
    const left = t16.corp.servers[REMOTE_3].root;
    expect(t15.length).toBe(2);
    expect(left.length).toBe(1);
    expect(left[0].isRezzed).toBe(false);
    expect(t15).toContain(left[0].instanceId);
    const other = t15.find(id => id !== left[0].instanceId);
    expect(t16.corp.scoreArea.some(c => c.instanceId === other)).toBe(true);
  });
  // B4b pins (brief b4-hidden-zones ruling 9, case iii): the engine keeps that the card sat beside an agenda that left in
  // the open, and the Runner's price reads it (8.5.6a, 4.6.6e, 10.2.3a)
  it('#66b T16: the Runner knows the card is an upgrade and prices no agenda there', () => {
    const s = boardAtRun('issue-66', 16).state;
    const server = s.corp.servers[REMOTE_3];
    expect(runnerRootKinds(s, server.root[0])?.kinds).toEqual(['upgrade']);
    expect(remoteAgendaOdds(s, server, server.root[0])).toBe(0);
  });
  it('#66b T16: the Runner\'s first run is not into remote-3 for an agenda it cannot hold', { timeout: 60_000 }, () => {
    const { state, runner } = boardAtRun('issue-66', 16);
    const a = runner.chooseAction(state);
    expect(a.type === 'INITIATE_RUN' && a.targetServerId === REMOTE_3).toBe(false);
  });
});
