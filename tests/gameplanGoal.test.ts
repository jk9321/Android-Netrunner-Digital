/**
 * The gameplan's goal (src/ai/corp/placement.ts gameplanGoal, goalStep; corp/candidates.ts agendaMove's contest): while an
 * agenda waits in HQ, a scoring remote that holds on the Runner's turn the agenda would sit there, with the rez money.
 * Met: the agenda goes in; reachable (with HQ's ice by next turn, against the Runner's budget grown by its turn's
 * earning): the gap step installs the ice and the agenda waits; out of reach: the agenda is a contest (today's steal-odds
 * gate). Goal plan: netrunner-ai/fixes/corp-gameplan-1217/goal-plan.md (Jeff's go 12-18 13:44Z).
 * Rules (Comprehensive Rules v26.03): 5.2.6a (credit), 5.6.1e (the Corp's mandatory draw), 8.5.11a (install cost of ice),
 * 10.2.2a (R&D's order is hidden).
 */
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, getLegalActions } from '../src/core';
import '../src/ai';
import { gameplanGoal, goalStep } from '../src/ai/corp/placement';
import { corpCandidates } from '../src/ai/corp/candidates';
import { inDecision } from '../src/ai/handValues';
import { installIceForTest, installProgramForTest, newGame } from './helpers';

const PALISADE = '30072'; // barrier, rez 3
const isType = (t: string) => (c: { cardCode: string }) => cardDef(c as never).type_code === t;

/** A starter Corp at its main phase with an agenda in HQ; `ice` codes installed rezzed on remote-1; HQ ice kept or dropped. */
function board(opts: { remoteIce?: string[]; hqIce?: boolean; credits?: number; runnerCredits?: number } = {}): GameState {
  const s = structuredClone(newGame(1));
  for (const code of opts.remoteIce ?? []) installIceForTest(s, code, 'remote-1', true);
  const all = [...s.corp.hq, ...s.corp.rd];
  const agenda = all.find(isType('agenda'))!;
  const ice = opts.hqIce === false ? [] : all.filter(isType('ice')).slice(0, 3);
  const rest = all.filter(c => c !== agenda && !ice.includes(c));
  s.corp.hq = [agenda, ...ice];
  s.corp.rd = rest.filter(c => opts.hqIce !== false || !isType('ice')(c));
  s.corp.credits = opts.credits ?? 8;
  s.runner.credits = opts.runnerCredits ?? 2;
  return s;
}

const goalOf = (s: GameState) => inDecision(s, 'corp', () => gameplanGoal(s));
const stepOf = (s: GameState) => inDecision(s, 'corp', () => goalStep(s, getLegalActions(s, 'corp')));

describe('gameplanGoal', () => {
  it('no agenda in HQ: no goal', () => {
    const s = board();
    s.corp.hq = s.corp.hq.filter(c => !isType('agenda')(c));
    expect(goalOf(s)).toBeNull();
  });

  it('no ice anywhere and none to draw: out of reach, the agenda is a contest', () => {
    const s = board({ hqIce: false });
    expect(goalOf(s)?.kind).toBe('out');
    expect(stepOf(s)).toBeNull();
  });

  it('HQ ice that would make a new remote hold against a poor Runner: reachable, the gap step installs it', () => {
    const s = board();
    const g = goalOf(s)!;
    expect(g.kind).toBe('reach');
    const step = stepOf(s) as (GameAction & { cardInstanceId?: string; asNewRemote?: boolean }) | null;
    expect(step?.type).toBe('INSTALL_CARD');
    expect(step?.cardInstanceId).toBe(g.ice?.instanceId);
  });
});

const BALLISTA = '30062'; // sentry, ends the run when the Runner has no program to trash it would keep
const CLEAVER = '30006'; // fracter: breaks the Palisade below

/**
 * remote-1 behind a rezzed Palisade that the Runner's Cleaver breaks with 30 credits (it does not hold); HQ: `agendas`
 * agendas and the `hq` ice; R&D with no ice (nothing to draw). `runnerPoints`: Corp agendas moved to the Runner's score area.
 */
function contestBoard(hq: string[], agendas = 1, runnerPoints = 0): GameState {
  const s = structuredClone(newGame(1));
  installIceForTest(s, PALISADE, 'remote-1', true);
  installProgramForTest(s, CLEAVER);
  const all = [...s.corp.hq, ...s.corp.rd];
  const ag = all.filter(isType('agenda'));
  const ice = hq.map(code => all.find(c => c.cardCode === code)!);
  const stolen: typeof all = [];
  for (const c of ag.slice(agendas)) if (stolen.reduce((n, x) => n + (cardDef(x).agenda_points ?? 0), 0) < runnerPoints) stolen.push(c);
  s.corp.hq = [...ag.slice(0, agendas), ...ice];
  s.corp.rd = all.filter(c => !s.corp.hq.includes(c) && !stolen.includes(c) && !isType('ice')(c));
  s.runner.scoreArea = stolen;
  s.runner.score = stolen.reduce((n, x) => n + (cardDef(x).agenda_points ?? 0), 0);
  s.corp.credits = 8;
  s.runner.credits = 30;
  return s;
}

/** The order's line for installing HQ's first agenda into remote-1 (3: safe, 9: an open agenda). */
const remoteLine = (s: GameState) => inDecision(s, 'corp', () => {
  const agenda = s.corp.hq.find(isType('agenda'))!;
  return corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }).find(c => c.card === agenda.instanceId && (c.action as { targetServerId?: string }).targetServerId === 'remote-1')?.line;
});

describe('the agenda gate follows the goal', () => {
  it('reachable with HQ ice (Ballista on top of Palisade holds): the breakable install waits, the gap step installs the ice there', () => {
    const s = contestBoard([BALLISTA]);
    expect(goalOf(s)).toMatchObject({ kind: 'reach', ice: { cardCode: BALLISTA } });
    expect(remoteLine(s)).toBe(9);
    expect(stepOf(s)).toMatchObject({ type: 'INSTALL_CARD', targetServerId: 'remote-1' });
  });

  it('out of reach (no ice in HQ or R&D): a contest where the steal odds beat HQ (one agenda alone in HQ: HQ risk 1)', () => {
    const s = contestBoard([]);
    expect(goalOf(s)?.kind).toBe('out');
    expect(remoteLine(s)).toBe(3);
  });

  it('never the winning point: the Runner at 6, a 2-point agenda stays out of the contest', () => {
    const s = contestBoard([], 1, 6);
    expect(goalOf(s)?.kind).toBe('out');
    expect(remoteLine(s)).toBe(9);
  });

  it('flooded (3 agendas in HQ): a contest behind ice even where the steal odds do not beat HQ\'s', () => {
    const s = contestBoard([], 3);
    expect(goalOf(s)?.kind).toBe('out');
    expect(remoteLine(s)).toBe(3);
  });
});
