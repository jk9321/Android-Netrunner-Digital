import { describe, expect, it } from 'vitest';
import { type GameState, cardDef } from '../src/core';
import { breakerTypeWorth, iceTypeOdds } from '../src/ai/iceValues';
import { serverValue } from '../src/ai/runs';
import { agentDecision, asSide, P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { turnsLeft } from '../src/ai/cardProfiles';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

const SEMAK_SAMUN = '35054'; // Barrier - AP
const AI_BREAKER = '30032'; // Mayfly (AI)
const WHITESPACE = '30074'; // Code Gate
const TITHE = '30073'; // Sentry - AP

/** A Runner turn with no breakers, HQ behind one rezzed barrier and holding agendas; `score` puts both sides near the end. */
function board(score: number): GameState {
  const s = newGame();
  startRunnerTurn(s);
  s.runner.rig.programs = [];
  s.runner.grip = s.runner.grip.filter(c => cardDef(c).type_code !== 'program');
  installIceForTest(s, SEMAK_SAMUN, 'hq');
  // Three agendas into HQ from R&D
  for (let i = 0; i < 3; i++) {
    const a = s.corp.rd.find(c => cardDef(c).type_code === 'agenda');
    if (!a) break;
    s.corp.rd.splice(s.corp.rd.indexOf(a), 1);
    s.corp.hq.push(a);
  }
  // Late game: both sides at `score` points (fewer turns left: turnsLeft reads the scores)
  s.corp.score = score;
  s.runner.score = score;
  return s;
}
const generic = (s: GameState, t: string) => 3 * P(K.iceStop) * iceTypeOdds(s)[t] * Math.min(1, turnsLeft(s) / P(K.breakerClockTurns));

describe('R-376 D: a breaker type is worth at least the centrals it alone keeps shut (Runner frames)', () => {
  it('a barrier alone shuts HQ: the barrier worth is the larger of the long-run stops and HQ breach; other types unchanged', () => {
    const s = board(0);
    asSide('runner', () => {
      const hq = Math.max(0, serverValue(s, 'hq'));
      expect(breakerTypeWorth(s, 'barrier')).toBeCloseTo(Math.max(generic(s, 'barrier'), hq), 9);
      expect(breakerTypeWorth(s, 'code gate')).toBeCloseTo(generic(s, 'code gate'), 9);
      expect(breakerTypeWorth(s, 'sentry')).toBeCloseTo(generic(s, 'sentry'), 9);
      console.log('generic barrier', generic(s, 'barrier'), 'HQ breach', hq, 'turnsLeft', turnsLeft(s));
    });
  });
  it('late in the game the clock shrinks the stops, and the HQ the barrier alone shuts is the larger: D fires', () => {
    const s = board(6);
    // The Corp has shown code gates and sentries on a remote: barriers are a smaller share of what the Runner will meet
    for (const code of [WHITESPACE, WHITESPACE, TITHE, TITHE]) installIceForTest(s, code, 'remote1');
    asSide('runner', () => {
      const hq = Math.max(0, serverValue(s, 'hq'));
      expect(hq).toBeGreaterThan(generic(s, 'barrier'));
      expect(breakerTypeWorth(s, 'barrier')).toBeCloseTo(hq, 9);
      expect(breakerTypeWorth(s, 'sentry')).toBeCloseTo(generic(s, 'sentry'), 9);
    });
    // and the Runner reply inside a Corp decision reads it too (the planner-off Runner in the Corp's runnerReply)
    expect(agentDecision('corp', () => asSide('runner', () => breakerTypeWorth(s, 'barrier')))).toBeCloseTo(asSide('runner', () => breakerTypeWorth(s, 'barrier')), 9);
    expect(agentDecision('corp', () => breakerTypeWorth(s, 'barrier'))).toBeCloseTo(agentDecision('corp', () => generic(s, 'barrier')), 9);
  });
  it('an AI breaker installed opens nothing by one type (red team M1)', () => {
    const s = board(6);
    s.runner.rig.programs = [];
    const id = installProgramForTest(s, AI_BREAKER);
    expect(s.runner.rig.programs.some(p => p.instanceId === id)).toBe(true);
    asSide('runner', () => expect(breakerTypeWorth(s, 'barrier')).toBeCloseTo(generic(s, 'barrier'), 9));
  });
  it('the Corp own frames keep the stops alone; the Runner reply inside a Corp decision reads the centrals', () => {
    const s = board(0);
    const corp = agentDecision('corp', () => breakerTypeWorth(s, 'barrier'));
    const reply = agentDecision('corp', () => asSide('runner', () => breakerTypeWorth(s, 'barrier')));
    const own = asSide('runner', () => breakerTypeWorth(s, 'barrier'));
    expect(corp).toBeCloseTo(agentDecision('corp', () => generic(s, 'barrier')), 9);
    expect(reply).toBeCloseTo(own, 9);
  });
  it('the memo is frame-keyed: Runner then Corp then Runner reads agree, in either order (red team M3)', () => {
    const s = board(0);
    const r1 = asSide('runner', () => breakerTypeWorth(s, 'barrier'));
    const c1 = agentDecision('corp', () => breakerTypeWorth(s, 'barrier'));
    const r2 = asSide('runner', () => breakerTypeWorth(s, 'barrier'));
    const t = board(0);
    const c2 = agentDecision('corp', () => breakerTypeWorth(t, 'barrier'));
    const r3 = asSide('runner', () => breakerTypeWorth(t, 'barrier'));
    expect(r2).toBe(r1);
    expect(r3).toBeCloseTo(r1, 9);
    expect(c2).toBeCloseTo(c1, 9);
  });
  it('HQ already open (no rezzed ice): every type is the long-run stops', () => {
    const s = board(0);
    s.corp.servers.hq.ice = [];
    asSide('runner', () => {
      for (const t of ['barrier', 'code gate', 'sentry']) expect(breakerTypeWorth(s, t)).toBeCloseTo(generic(s, t), 9);
    });
  });
});
