/**
 * F299 (R-D co-read fixes/corp-gameplan-1217/ice-marginal/rd-coread-spend-gate.md): stealOdds' spend gate prices the way in
 * on the board holding the income it is paid from (effectValues.ts passOdds), so the Runner's chance to steal never falls
 * as its bank rises. Before, 2 Palisades read 0.41 / 0.04 / 0.41 at 4 / 8 / 12 credits.
 * Rules (Comprehensive Rules v26.03): 6.5.8 (breaking), 7.4.1 (breach), 1.16.10 (paying credits).
 */
import { describe, expect, it } from 'vitest';
import { cardDef } from '../src/core';
import { ICE_PASS, stealOdds } from '../src/ai/effectValues';
import { inDecision } from '../src/ai/handValues';
import { installIceForTest, installProgramForTest, newGame } from './helpers';

const PALISADE = '30072';
const CLEAVER = '30006';

function steal(palisades: number, bank: number): number {
  const s = structuredClone(newGame(1));
  installProgramForTest(s, CLEAVER);
  for (let i = 0; i < palisades; i++) installIceForTest(s, PALISADE, 'remote-1', true);
  const all = [...s.corp.hq, ...s.corp.rd];
  const ag = all.filter(c => cardDef(c).type_code === 'agenda').slice(0, 1);
  s.corp.hq = [...ag, ...all.filter(c => !ag.includes(c) && cardDef(c).type_code !== 'agenda').slice(0, 4)];
  s.corp.rd = all.filter(c => !s.corp.hq.includes(c));
  s.runner.credits = bank;
  return inDecision(s, 'corp', () => stealOdds(s, 'remote-1'));
}

describe('F299: the steal odds never fall as the Runner gets richer', () => {
  for (const n of [2, 3]) {
    it(`${n} Palisades the rig breaks, bank 0..20`, () => {
      const odds = Array.from({ length: 21 }, (_, bank) => steal(n, bank));
      // (Within one ice's pass rate: a way in stopped at its second ice reads one pass rate above the same way paid
      // through and then declined)
      for (let bank = 1; bank <= 20; bank++) expect(odds[bank]).toBeGreaterThanOrEqual(odds[bank - 1] * ICE_PASS.passed - 1e-9);
      expect(odds[20]).toBeGreaterThan(odds[0]);
    });
  }
});
