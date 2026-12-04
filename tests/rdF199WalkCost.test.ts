/**
 * F199 option 2 (tracker F199; brief runner-rework/briefs/rd-f199-walk-cost.md rev 0, 2a): at a Corp take ("trash 1
 * installed Runner card", Ansel 2.0; the Corp's choice of the card worst for the Runner, row 2 off, ruling 6) two twin
 * rig cards the walk does not read are one choice, so the second is not walked. The board is deal 1142 T13 (the trace
 * netrunner-ai/cleanup/f199/trace.md): HQ is Bumi 1.0 then Ansel 2.0, both rezzed bioroids under LEO Construction, and the
 * rig holds two DZMZ Optimizers side by side. No rules change: the reduction only drops a choice that is the same choice.
 * The frame checks are on in the tests (tests/setup.ts), so every runLine here is also walked whole and compared bit for
 * bit (runLine.ts askRun, F199 2d).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import { runLine, twinsOf } from '../src/ai/runner/runLine';
import { gatherRun } from '../src/ai/runner/walkView';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { walkTwins, walkWork } from '../src/ai/walk/traversal';
import '../src/ai';

const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/rdF199/leo-1142-t13.json', import.meta.url), 'utf8'));
const DZMZ = '30022';

function asked(state: GameState, server: string) {
  const w0 = walkWork.w;
  const s0 = walkTwins.skipped;
  const a = runLine(state, server);
  return { a, w: walkWork.w - w0, skipped: walkTwins.skipped - s0 };
}

describe('F199 option 2: twins at a Corp take are walked once (deal 1142 T13)', () => {
  it('the saved board: HQ keeps beta\'s worth and line to the bit, with 22,482 end boards (beta 26,968)', () => {
    const { a, w, skipped } = asked(board(), 'hq');
    expect(a.worth).toBe(-3.0794398380137507);
    expect(a.line).toEqual([
      { kind: 'break', ice: 'inst-44', broken: [0, 1], botulus: 0, clicks: 2, self: 0 },
      { kind: 'jack', after: 'inst-44' },
    ]);
    expect(skipped).toBeGreaterThan(0);
    expect(w).toBeLessThanOrEqual(23000);
    // remote-2 (Ansel 1.0): the same worth as beta
    expect(asked(board(), 'remote-2').a.worth).toBe(-2.2309197840183357);
  });

  it('twinsOf: the two DZMZ Optimizers, side by side, are the only twins', () => {
    const s = board();
    const q = gatherRun(s, 'hq', {});
    if (typeof q === 'string') throw new Error(q);
    const twins = twinsOf(s, q)!;
    expect(q.rig.filter((_, i) => twins[i]).map(c => c.cardCode)).toEqual([DZMZ]);
    expect(q.rig[twins.indexOf(true) - 1].cardCode).toBe(DZMZ);
  });

  it('not twins when they are not side by side: every card is walked, nothing skipped', () => {
    const s = board();
    const hw = s.runner.rig.hardware;
    // Bling between the two DZMZ: the same cards, no longer adjacent
    s.runner.rig.hardware = [hw.find(c => c.cardCode === DZMZ)!, ...hw.filter(c => c.cardCode !== DZMZ), hw.filter(c => c.cardCode === DZMZ)[1]];
    const q = gatherRun(s, 'hq', {});
    if (typeof q === 'string') throw new Error(q);
    expect(twinsOf(s, q)).toBeUndefined();
    expect(asked(s, 'hq').skipped).toBe(0);
  });

  // Red team S3, M3: the whole instance less its id, every token, this turn's install, the turn flags
  const second = (s: GameState) => s.runner.rig.hardware.filter(c => c.cardCode === DZMZ)[1];
  const notTwins = (edit: (s: GameState) => void) => () => {
    const s = board();
    edit(s);
    const q = gatherRun(s, 'hq', {});
    if (typeof q === 'string') throw new Error(q);
    expect(twinsOf(s, q)).toBeUndefined();
    expect(asked(s, 'hq').skipped).toBe(0);
  };
  it('not twins when only their credits differ (a credit on the second): both are walked', notTwins(s => (second(s).tokens = { ...second(s).tokens, credit: 2 })));
  it('not twins when their counters differ (power 1 on the second)', notTwins(s => (second(s).tokens = { ...second(s).tokens, power: 1 })));
  it('not twins when one was installed this turn', notTwins(s => (second(s).installedTurn = `${s.turnNumber}-${s.activePlayer}`)));
  it('not twins when a turn flag names one of them', notTwins(s => (s.turnFlags = { ...s.turnFlags, [`${second(s).instanceId}:0`]: 1 })));
  it('twins installed on two earlier turns (7 and 9) are the same card: installedTurn is read only against this turn', () => {
    const [a, b] = board().runner.rig.hardware.filter(c => c.cardCode === DZMZ);
    expect([a.installedTurn, b.installedTurn]).toEqual(['7-runner', '9-runner']);
  });

  it('a bounce: Lethe (36051, "Add 1 installed Runner card to the grip") before Diviner with two Gourmands, one walked', () => {
    const s = newGame(1);
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    installProgramForTest(s, '35007');
    installProgramForTest(s, '35007');
    installIceForTest(s, '30046', 'hq');
    installIceForTest(s, '36051', 'hq');
    s.runner.credits = 5;
    // The frame check walks it whole beside (runLine.ts askRun): the same worth, line and end board
    const { a, skipped } = withPricing({ plan: { ...plan(), hiddenDraws: true } }, () => asSide('runner', () => asked(s, 'hq')));
    expect(skipped).toBe(2);
    expect(a.worth).toBe(-3.879497170148131);
    expect(a.line.find(x => x.kind === 'corp')).toEqual({ kind: 'corp', what: 'takes', ice: a.line[0].kind === 'break' ? a.line[0].ice : '', choice: 0 });
  });
});
