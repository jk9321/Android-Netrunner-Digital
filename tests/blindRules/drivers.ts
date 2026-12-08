// More shared drivers for the blind rules tests (tests/blindRules/README.md): turn handovers, setup shortcuts and
// action builders. They only use the engine's public API and tests/helpers.ts.
import { executeAction, GameAction, GameState } from '../../src/core';
import { giveCard, installCorpForTest, newGame, passTurn, startRunnerTurn, toCorp } from '../helpers';
import { drive, Handler, pick } from './util';

const SURE_GAMBLE = '30030';

/** Plays the turn handover out: ends the active player's turn, passes the start-of-turn windows, answers prompts with `h`. */
export function nextTurn(s: GameState, h: Handler = () => undefined): GameState {
  s = drive(passTurn(s), h);
  for (let i = 0; i < 20; i++) {
    if (s.pendingPrompts.length) {
      s = drive(s, h);
      continue;
    }
    if (s.turnStep?.kind === 'corp_turn_start') {
      s = executeAction(s, { type: 'START_TURN', player: 'corp' });
      continue;
    }
    if (s.priority && (s.priority.step === 'runner_turn_start' || s.priority.step === 'corp_draw')) {
      s = executeAction(s, { type: 'PASS', player: s.priority.holder });
      continue;
    }
    break;
  }
  return s;
}

/** Fills the Runner's grip with n copies of Sure Gamble. */
export function grip(s: GameState, n: number): void {
  s.runner.grip = [];
  for (let i = 0; i < n; i++) giveCard(s, 'runner', SURE_GAMBLE);
}

/** Puts the Corp on its turn with clicks (test setup only). */
export function corpTurn(s: GameState, clicks = 3): void {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.corp.clicks = clicks;
}

/** Moves a card from a hand into a pile (test setup only). */
export function moveTo(from: { instanceId: string }[], to: unknown[], id: string): void {
  const i = from.findIndex(c => c.instanceId === id);
  to.push(...from.splice(i, 1));
}

export const score = (id: string): GameAction => ({ type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id });
export const brk = (b: string, i: number | number[]): GameAction => ({ type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: b, subroutineIndices: Array.isArray(i) ? i : [i] });
export const boost = (b: string): GameAction => ({ type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: b });
export const playCard = (side: 'corp' | 'runner', id: string): GameAction => ({ type: 'PLAY_OPERATION_OR_EVENT', player: side, cardInstanceId: id });
export const rez = (id: string): GameAction => ({ type: 'REZ_CARD', player: 'corp', cardInstanceId: id });
export const ability = (side: 'corp' | 'runner', id: string, i = 0): GameAction => ({ type: 'USE_ABILITY', player: side, cardInstanceId: id, abilityIndex: i });
export const corpYes: Handler = p => (p.side === 'corp' && p.kind === 'effect_choice' ? pick(p, /^yes$|yes|pay|do|trash|gain|use/i) : undefined);
export const runnerYes: Handler = p => (p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, /^yes$|yes|draw|use|remove|trash|bypass/i) : undefined);
export const encountering = (x: GameState) => x.activeRun?.phase === 'encounter_ice' && x.pendingPrompts.length === 0;
export const noPrompt = (x: GameState) => x.pendingPrompts.length === 0;
export const both =
  (...hs: Handler[]): Handler =>
  (p, s) => {
    for (const h of hs) {
      const r = h(p, s);
      if (r) return r;
    }
    return undefined;
  };

export const instance = (s: GameState, id: string) =>
  [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources].find(c => c.instanceId === id);
export const power = (s: GameState, id: string) => instance(s, id)?.tokens.power ?? 0;
export const corpCard = (s: GameState, id: string) => Object.values(s.corp.servers).flatMap(v => [...v.root, ...v.ice]).find(c => c.instanceId === id);
export const archived = (s: GameState) => s.corp.archives.faceDown.length + s.corp.archives.faceUp.length;

/** An agenda installed in a remote with n advancement counters, the Corp on its turn. */
export function agendaWith(code: string, counters: number): { s: GameState; id: string } {
  const s = newGame();
  const id = installCorpForTest(s, code, 'remote-1');
  s.corp.servers['remote-1'].root[0].advancementCounters = counters;
  corpTurn(s);
  return { s, id };
}

/**
 * Starts a run on `server` and has the Corp rez the approached ice `ice` on approach, for free (the Corp's credits are
 * as before the rez); returns the state after the rez prompts (answered with `h`).
 */
export function rezOnApproach(s0: GameState, server: string, ice: string, h: Handler = () => undefined): GameState {
  startRunnerTurn(s0);
  const credits = s0.corp.credits;
  s0.corp.credits += 20;
  let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: server });
  s = toCorp(s);
  s = executeAction(s, rez(ice));
  s.corp.credits = credits;
  return drive(s, h, noPrompt);
}
