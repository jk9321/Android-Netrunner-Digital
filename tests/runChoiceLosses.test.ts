import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { corpCardValue } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { iceWorth } from '../src/ai/iceValues';
import { asSide } from '../src/ai/pricing';
import { runOutcome } from '../src/ai/runner/read';
import { endKey, runLine } from '../src/ai/runner/runLine';
import { installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

// The Corp's card an encounter choice trashes on the walk's line (ZATO City Grid: "trash this ice to resolve that
// subroutine"; Anvil: "trash 1 of your other installed cards") is gone after the run: the playout's after-board lacks it,
// and its worth is counted once, there, not in the run's own worth too.

const ZATO = '33127', ANVIL = '33124', CLEAVER = '30006', BUZZSAW = '30005', SPIN_DOCTOR = '30053', PALISADE = '30072', AGENDA = '30044', BOTULUS = '30003';
const read = <T>(s: GameState, f: () => T): T => asSide('runner', () => inDecision(s, 'runner', f));

function board(breaker: string, credits: number): GameState {
  const s = newGame(3);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.credits = credits;
  for (const sv of ['hq', 'rd', 'archives']) s.corp.servers[sv].ice = [];
  const c = createCardInstance(s, breaker);
  c.isRezzed = true;
  s.runner.rig.programs.push(c);
  return s;
}

/** The Runner on 5 points runs at a known agenda behind Palisade with ZATO: the Corp trashes Palisade to end the run. */
function zato(): GameState {
  const s = board(CLEAVER, 6);
  installIceForTest(s, PALISADE, 'remote1', true);
  installCorpForTest(s, AGENDA, 'remote1');
  installCorpForTest(s, ZATO, 'remote1', true);
  s.corp.servers.remote1.root[0].runnerKnows = true;
  s.runner.score = 5;
  startRunnerTurn(s);
  return s;
}

/** Anvil, the only breaker Buzzsaw, and Spin Doctor in remote2 the Corp's cheapest other card. */
function anvil(rezzed: boolean): GameState {
  const s = board(BUZZSAW, 3);
  installIceForTest(s, ANVIL, 'remote1', true);
  installCorpForTest(s, AGENDA, 'remote1');
  installCorpForTest(s, SPIN_DOCTOR, 'remote2', rezzed);
  startRunnerTurn(s);
  return s;
}

/** The run's worth less its parts the after-board carries: what runOutcome may keep. */
const kept = (s: GameState) => {
  const a = runLine(s, 'remote1', {});
  const p = a.parts!;
  return { a, worth: a.worth + p.money + p.damage + p.tags + p.counters + p.lostCards + p.corpMoney - (1 - p.win) * p.payoff };
};

describe('the Corp\'s cards lost to an encounter choice, on the after-board of a run', () => {
  it('ZATO: the trashed ice is off the server, faceup in Archives, and its worth only on the board', () => {
    const s = zato();
    const ice = s.corp.servers.remote1.ice[0];
    read(s, () => {
      const { a, worth } = kept(s);
      expect(a.end?.lost).toEqual([`${ice.instanceId}:z`]);
      expect(a.lostCards).toEqual([ice.instanceId]);
      expect(a.parts!.corpLoss).toBeCloseTo(iceWorth(s, ice, 'runner'), 9);
      const o = runOutcome(s, 'remote1')!;
      expect(o.worth).toBeCloseTo(worth - iceWorth(s, ice, 'runner'), 9);
      expect(o.after.corp.servers.remote1.ice).toEqual([]);
      expect(o.after.corp.archives.faceUp.map(c => c.instanceId)).toContain(ice.instanceId);
      expect(s.corp.servers.remote1.ice).toHaveLength(1);
    });
  });

  it('ZATO: a program hosted on the trashed ice goes with it (rules 1.13.13), its worth off the run too', () => {
    const s = zato();
    const id = installProgramForTest(s, BOTULUS);
    const ice = s.corp.servers.remote1.ice[0];
    s.runner.rig.programs.find(c => c.instanceId === id)!.hostedOnId = ice.instanceId;
    ice.hostedCardIds = [id];
    read(s, () => {
      const a = runLine(s, 'remote1', {});
      expect(a.lostCards).toEqual([ice.instanceId]);
      expect(a.parts!.lostCards).toBeGreaterThan(0);
      expect(runOutcome(s, 'remote1')!.after.runner.rig.programs.map(c => c.cardCode)).toEqual([CLEAVER]);
    });
  });

  it.each([[true, 'faceUp'], [false, 'faceDown']] as const)('Anvil: the cheapest other card is gone (rezzed %s: %s in Archives, rules 4.4.6b)', (rezzed, pile) => {
    const s = anvil(rezzed);
    const spin = s.corp.servers.remote2.root[0];
    read(s, () => {
      const { a, worth } = kept(s);
      expect(a.end?.lost).toEqual([`${s.corp.servers.remote1.ice[0].instanceId}:a`]);
      const gone = a.lostCards!;
      expect(gone).toHaveLength(1);
      const card = [...s.corp.servers.remote1.root, spin].find(c => c.instanceId === gone[0])!;
      if (rezzed) expect(card).toBe(spin);
      expect(a.parts!.corpLoss).toBeCloseTo(corpCardValue(card, s, 'runner', true), 9);
      const o = runOutcome(s, 'remote1')!;
      expect(o.worth).toBeCloseTo(worth - a.parts!.corpLoss, 9);
      expect(Object.values(o.after.corp.servers).flatMap(v => v.root).some(c => c.instanceId === card.instanceId)).toBe(false);
      expect(o.after.corp.archives[pile].map(c => c.instanceId)).toContain(card.instanceId);
    });
  });

  it('two ends that differ only by the Corp\'s lost cards have their own worth (endKey)', () => {
    const s = zato();
    read(s, () => {
      const end = runLine(s, 'remote1', {}).end!;
      expect(endKey(end)).not.toBe(endKey({ ...end, lost: undefined }));
    });
  });
});
