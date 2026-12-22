import { beforeEach, describe, expect, it } from 'vitest';
import { createCardInstance, GameState } from '../src/core';
import '../src/ai';
import { clearBuildTargets } from '../src/ai/valueModel';
import { certainHit, damageThreat, flatlineOdds, handThreatCounts, ownTurnDamage, threatReach } from '../src/ai/damageClock';
import { runOutcome } from '../src/ai/runner/read';
import { giveCard, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * R-451: Measured Response needs threat level 4 (rules 1.17.1a) and a successful run on the Runner's last turn. The
 * damage clock's threat bound (threatReach) counts the Runner's own steal this turn only while one can still come (a
 * click left, a run under way) or may be missing from the board (a successful run the line added: runOutcome carries the
 * run's record, not what it stole). A run that was really played has its steal in the score.
 */
const MR = '35078';
const SURE_GAMBLE = '30030';

beforeEach(() => clearBuildTargets());

/** The Runner's turn at threat level 3, one short of Measured Response, which HQ may hold; open centrals, no remote. */
function board(clicks: number, runs: GameState['runsThisTurn'] = []): GameState {
  const s = newGame(5);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.grip = [];
  s.runner.stack = [0, 1, 2, 3, 4, 5].map(() => createCardInstance(s, SURE_GAMBLE));
  for (let i = 0; i < 3; i++) giveCard(s, 'runner', SURE_GAMBLE);
  startRunnerTurn(s);
  for (let i = 0; i < 3; i++) giveCard(s, 'corp', MR);
  s.corp.credits = 10;
  s.runner.credits = 3;
  s.runner.score = 3;
  s.runner.clicks = clicks;
  s.runsThisTurn = runs;
  return s;
}
const RD = { server: 'rd', successful: true };

describe('R-451: the threat bound counts the Runner\'s own steal only where one can come or may be missing', () => {
  it('no click left and every run really played: the threat stays 3, Measured Response is no hit', () => {
    const root = board(1, [RD]);
    const leaf = { ...root, runner: { ...root.runner, clicks: 0, credits: 4 } };
    inDecision(root, 'runner', () => {
      expect(threatReach(leaf)).toBe(3);
      expect(ownTurnDamage(leaf, MR)).toBe(0);
    });
  });

  it('a successful run the line added: its steal is not on the board, so the bound still counts it', () => {
    const root = board(1);
    inDecision(root, 'runner', () => {
      const leaf = runOutcome(root, 'rd')!.after;
      expect(leaf.runner.clicks).toBe(0);
      expect(leaf.activeRun).toBeNull();
      expect(leaf.runner.score).toBe(3);
      expect(threatReach(leaf)).toBeGreaterThanOrEqual(4);
      expect(ownTurnDamage(leaf, MR)).toBe(4);
    });
  });

  it('a line that adds a run after a real one, and a line whose added run fails', () => {
    const root = board(1, [RD]);
    const after = (successful: boolean) => ({ ...root, runsThisTurn: [RD, { server: 'hq', successful }], runner: { ...root.runner, clicks: 0 } });
    inDecision(root, 'runner', () => {
      expect(threatReach(after(true))).toBeGreaterThanOrEqual(4);
      expect(threatReach(after(false))).toBe(3);
    });
  });

  it('a click left: the steal can still come', () => {
    const root = board(1, [RD]);
    inDecision(root, 'runner', () => expect(ownTurnDamage(root, MR)).toBe(4));
  });

  it('a run under way at the root may end on the line with its steal missing', () => {
    const run = { server: 'rd', phase: 'access' } as unknown as GameState['activeRun'];
    const root = { ...board(0, [RD]), activeRun: run };
    inDecision(root, 'runner', () => {
      expect(threatReach(root)).toBeGreaterThanOrEqual(4);
      expect(threatReach({ ...root, activeRun: null })).toBeGreaterThanOrEqual(4);
    });
  });

  it('outside a decision the board can not tell, and that read is not served inside one', () => {
    const s = board(0, [RD]);
    const open = flatlineOdds(s, 3, true);
    expect(threatReach(s)).toBeGreaterThanOrEqual(4);
    expect(open).toBeGreaterThan(0);
    const fresh = structuredClone(s);
    const shut = inDecision(fresh, 'runner', () => flatlineOdds(fresh, 3, true));
    expect(shut).toBeLessThan(open);
    expect(inDecision(s, 'runner', () => flatlineOdds(s, 3, true))).toBe(shut);
  });

  // One read per by-position map, each made with no root first: a map whose key drops the root's part serves it back
  it.each<[string, (s: GameState) => number]>([
    ['damageThreat', s => damageThreat(s, true).burst],
    ['taggedThreat', s => damageThreat(s, true, 1).burst],
    ['handThreatCounts', s => handThreatCounts(s, true).one],
    ['certainUsesOf', s => certainHit(s, 0).hit],
  ])('%s keeps the open read and the shut one apart', (_name, read) => {
    const s = board(0, [RD]);
    s.corp.knownToRunner = s.corp.hq.filter(c => c.cardCode === MR).slice(0, 1).map(c => ({ id: c.instanceId, code: c.cardCode }));
    const open = read(s);
    const shut = inDecision(s, 'runner', () => read(s));
    expect(shut).toBeLessThan(open);
  });
});
