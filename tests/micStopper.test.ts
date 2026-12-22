/**
 * M.I.C. (34036): "[trash]: End the run unless the Runner spends [click]. Use this ability only during a run on this server."
 * A run stopper the Runner may pay off (cards/types.ts StopperEffect `unless`): the Corp prices the worse for it of the two
 * answers (corp/rez.ts stopGain), and the Runner's walk meets it as a toll at the server (walk/traversal.ts `stops`).
 * Rules (Comprehensive Rules v26.03): 6.9.4e (the paid ability window before the approach), 1.16.1 (a cost that can't be
 * paid in full is not paid), 1.16.10b (Méliès City Luxury Line's click to steal), 5.2.7f (a rerun is a new run). Boards:
 * Myoshued LEOgards self-play games at beta 5fa78611, the Corp's window before the named move.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameAction, GameState, activePrompt, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { stopReadings } from '../src/ai/corp/rez';
import { rezCandidates } from '../src/ai/playout';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { runLine } from '../src/ai/runner/runLine';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, setIdentity, startRunnerTurn } from './helpers';

const T = 60_000;
const C = { MIC: '34036', LEO: '35035', BRAN: '30039', OFFWORLD: '30067', MELIES: '36026', UNITY: '30026', FLYSWATTER: '35079' };

describe('the Runner\'s walk meets M.I.C.\'s end as a toll', () => {
  /** A faceup agenda in remote 1 behind M.I.C., the Runner with Unity, $40 and `clicks` before the run's own. */
  const remote = (agenda: string, clicks: number, o: { mic?: 'rezzed' | 'unseen'; leo?: boolean } = { mic: 'rezzed' }) => {
    const s = newGame();
    s.id = `mic-${agenda}-${clicks}-${o.mic}-${o.leo}`;
    startRunnerTurn(s);
    if (o.leo) setIdentity(s, 'corp', C.LEO);
    Object.assign(s.runner, { clicks, credits: 40, score: 4 });
    s.corp.credits = 0;
    s.corp.hq = [];
    installProgramForTest(s, C.UNITY);
    installCorpForTest(s, agenda, 'remote1', false);
    s.corp.servers.remote1.root[0].faceUp = true;
    // LEO's bioroid in the root: no ice of it to pass
    if (o.leo) installCorpForTest(s, C.BRAN, 'remote1', true);
    if (o.mic) installIceForTest(s, C.MIC, 'remote1', o.mic === 'rezzed');
    return s;
  };
  const line = (s: GameState) => asSide('runner', () => inDecision(s, 'runner', () => runLine(s, 'remote1', {})));

  it('no click left at the server: the end can\'t be paid off, the run is stopped', { timeout: T }, () => {
    const a = line(remote(C.OFFWORLD, 1));
    expect(a.reaches).toBe(false);
    expect(a.end?.stop).toEqual(['0.0']);
  });
  it('one click left: the Runner can pay it, so the run gets in', { timeout: T }, () => {
    expect(line(remote(C.OFFWORLD, 2)).reaches).toBe(true);
  });
  it('one click left and Méliès behind it: the click pays M.I.C. or the steal, not both, so no steal', { timeout: T }, () => {
    const a = line(remote(C.MELIES, 2));
    expect(a.reaches).toBe(false);
    expect(a.end?.stop).toEqual(['0.0']);
    expect(line(remote(C.MELIES, 3)).reaches).toBe(true);
  });
  it('its own subroutines first: an unbroken "loses [click]" is gone before the end asks for one', { timeout: T }, () => {
    // Before the run 3 clicks: with both losses broken Méliès is stolen; the line that reaches it breaks them
    const a = line(remote(C.MELIES, 3));
    expect(a.line.find(x => x.kind === 'break')).toMatchObject({ broken: [0, 1, 2] });
  });
  it('both its "loses [click]" fire: 3 clicks and money to break only the end leave none to pay with', { timeout: T }, () => {
    const s = remote(C.OFFWORLD, 3);
    s.runner.credits = 4;
    const a = line(s);
    expect(a.line.find(x => x.kind === 'break')).toMatchObject({ broken: [2] });
    expect(a.reaches).toBe(false);
    expect(a.end).toMatchObject({ stop: ['0.0'], clicks: 0 });
  });
  it('one "loses [click]" fires: the click left of 3 pays, so the run gets in', { timeout: T }, () => {
    const s = remote(C.OFFWORLD, 3);
    s.runner.credits = 5;
    const a = line(s);
    expect(a.line.find(x => x.kind === 'break')).toMatchObject({ broken: [0, 2] });
    expect(a.reaches).toBe(true);
  });
  it('one "loses [click]" fires, then M.I.C. is used and paid: the last click is left for Méliès', { timeout: T }, () => {
    // Flyswatter outside takes the last credit, so ending the run and running again is no way in: the click is paid
    const s = remote(C.MELIES, 4);
    installIceForTest(s, C.FLYSWATTER, 'remote1', true);
    s.runner.credits = 6;
    const a = line(s);
    expect(a.line.filter(x => x.kind === 'break').map(x => x.broken)).toEqual([[0], [0, 2]]);
    expect(a.line.at(-1)).toMatchObject({ kind: 'toll', answer: 'clicks' });
    expect(a.reaches).toBe(true);
    expect(a.end).toMatchObject({ stop: ['0.0'], clicks: 1 });
  });
  it('LEO beside it: the two ends, one of them payable, stop what one alone does not', { timeout: T }, () => {
    expect(line(remote(C.OFFWORLD, 2, { leo: true })).reaches).toBe(true);
    const both = line(remote(C.OFFWORLD, 2, { mic: 'rezzed', leo: true }));
    expect(both.reaches).toBe(false);
    expect(both.end?.stop).toEqual(['0.0', '1.0']);
  });
  it('an unrezzed M.I.C. the Runner has not seen is no stopper', { timeout: T }, () => {
    const a = line(remote(C.OFFWORLD, 1, { mic: 'unseen' }));
    expect(a.reaches).toBe(true);
    expect(a.end?.stop).toBeUndefined();
  });
});

describe('the Corp uses M.I.C.', () => {
  const load = (name: string, edit: (s: GameState) => void = () => {}): GameState => {
    const s: GameState = JSON.parse(readFileSync(`tests/fixtures/f334/board-${name}.json`, 'utf8'));
    edit(s);
    return s;
  };
  const code = (s: GameState, a: GameAction | null) => (a?.type === 'USE_ABILITY' ? findCardAnywhere(s, a.cardInstanceId)?.cardCode : a?.type);
  const reading = (s: GameState) => asSide('corp', () => inDecision(s, 'corp', () => stopReadings(s))).find(r => code(s, r.action) === C.MIC)!;
  const pick = (s: GameState) => code(s, new SimpleCorpAI().chooseRez!(structuredClone(s), rezCandidates(s, 'approach_server')));

  it('700047 move 174: Méliès in the remote and 1 click left: used, and either answer leaves nothing to steal with', { timeout: T }, () => {
    const s = load('700047-m174');
    expect(reading(s)).toMatchObject({ cost: 'trashSelf', fires: true });
    expect(pick(s)).toBe(C.MIC);
    const asked = executeAction(s, reading(s).action);
    expect(activePrompt(asked)?.side).toBe('runner');
    const answers = getLegalActions(asked, 'runner').map(a => executeAction(asked, a));
    expect(answers.map(b => [!!b.activeRun, b.runner.clicks]).sort()).toEqual([[false, 1], [true, 0]]);
  });
  it('700497 move 163: Méliès in HQ and 1 click left: used', { timeout: T }, () => {
    expect(pick(load('700497-m163'))).toBe(C.MIC);
  });
  it('700047\'s board with 3 clicks and money for a second run: the end only delays or costs a click, kept', { timeout: T }, () => {
    const s = load('700047-m174', b => {
      b.runner.clicks = 3;
      b.runner.credits = 40;
    });
    expect(reading(s).fires).toBe(false);
  });
});
