/**
 * The Corp's guess whether the Runner runs a remote (effectValues.ts stealOdds, passOdds' view gate) reads the Runner's own
 * breach worth (breachWorth.ts serverValue under the Runner's table), so the gate says run where the Runner's own approach read
 * (runs.ts runRestWorth: the breach less the way in) is positive, and a root the Runner would run only to trash reads as
 * run-worthy when the trash pays.
 * Rules (Comprehensive Rules v26.03): 6.5.8 (breaking), 7.4.1 (breach), 7.3.3 (trashing an accessed card).
 */
import { describe, expect, it } from 'vitest';
import { cardDef, executeAction } from '../src/core';
import { stealOdds } from '../src/ai/effectValues';
import { inDecision } from '../src/ai/handValues';
import { runRestWorth } from '../src/ai/runs';
import type { GameState } from '../src/core';
import { installCorpForTest, installForTest, installIceForTest, installProgramForTest, newGame, rezForTest, startRunnerTurn } from './helpers';

const PALISADE = '30072';
const CLEAVER = '30006';
const REGOLITH = '30071';

function board(palisades: number, bank: number, root: 'agenda' | 'regolith'): GameState {
  let s = structuredClone(newGame(1));
  installProgramForTest(s, CLEAVER);
  for (let i = 0; i < palisades; i++) installIceForTest(s, PALISADE, 'remote-1', true);
  if (root === 'agenda') installForTest(s, 'agenda', 'remote-1');
  else s = rezForTest(s, installCorpForTest(s, REGOLITH, 'remote-1'));
  const all = [...s.corp.hq, ...s.corp.rd];
  const ag = all.filter(c => cardDef(c).type_code === 'agenda').slice(0, 1);
  s.corp.hq = [...ag, ...all.filter(c => !ag.includes(c) && cardDef(c).type_code !== 'agenda').slice(0, 4)];
  s.corp.rd = all.filter(c => !s.corp.hq.includes(c));
  s.runner.credits = bank;
  return s;
}

// The gate on the bank alone (no income), run share 1: a pass reads near 1, a stop near the blocked pass
const gatePasses = (s: GameState) => inDecision(s, 'corp', () => stealOdds(s, 'remote-1', 1, 0)) > 0.5;

function runnerRuns(s: GameState): boolean {
  const r = structuredClone(s);
  startRunnerTurn(r);
  const run = executeAction(r, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-1' });
  return inDecision(run, 'runner', () => runRestWorth(run)) > 0;
}

describe("the Corp's run gate is the Runner's own read", () => {
  for (const root of ['agenda', 'regolith'] as const) for (const n of [1, 2, 3]) {
    it(`${root} behind ${n} Palisade(s), banks 4..20: gate passes where runRestWorth is positive`, () => {
      for (let bank = 4; bank <= 20; bank += 2) {
        const s = board(n, bank, root);
        expect(gatePasses(s), `bank ${bank}`).toBe(runnerRuns(s));
      }
    });
  }

  it('a rezzed Regolith the Runner can trash reads as run-worthy behind one Palisade', () => {
    // The trash saves the Runner what the 15 credits would pay if left alone, less their clicks and the wait (evaluate.ts
    // corpCardWorth `left`): worth the way in from a bank of about 13, not at 10
    expect(gatePasses(board(1, 16, 'regolith'))).toBe(true);
    expect(gatePasses(board(1, 10, 'regolith'))).toBe(false);
  });
});
