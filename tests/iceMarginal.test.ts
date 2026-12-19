/**
 * Ice priced by what it changes in this rig's way in (iceValues.ts marginalStop; Jeff 12-19 04:14Z, step 0
 * fixes/corp-gameplan-1217/remote-ice-fit/step0.md): an installed ice's Corp-view worth is the run's success on the
 * Runner's next turn without it less with it (runSuccess: the cheaper of break or tank, the Runner's money), times what
 * its server protects. A bare remote's first ice is worth a lot; a third ice the rig breaks and the Runner pays for, little;
 * ice the rig has no way past, a lot; an asset remote's first ice still counts.
 * Rules (Comprehensive Rules v26.03): 6.9.2 (approach and rez), 6.5.8 (breaking), 7.4.1 (breach).
 */
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef } from '../src/core';
import { iceWorth } from '../src/ai/iceValues';
import { inDecision } from '../src/ai/handValues';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { installForTest, installIceForTest, installProgramForTest, newGame } from './helpers';

const PALISADE = '30072'; // barrier, rez 3
const BALLISTA = '30062'; // sentry
const CLEAVER = '30006'; // fracter: breaks Palisade
const isType = (t: string) => (c: { cardCode: string }) => cardDef(c as never).type_code === t;

/** A starter Corp at its main phase with an agenda in HQ (remote-1 is the scoring remote), the Runner with Cleaver. */
function board(remoteIce: string[], runnerCredits = 12): GameState {
  const s = structuredClone(newGame(1));
  installProgramForTest(s, CLEAVER);
  for (const code of remoteIce) installIceForTest(s, code, 'remote-1', true);
  const all = [...s.corp.hq, ...s.corp.rd];
  const ag = all.filter(isType('agenda')).slice(0, 1);
  const other = all.filter(c => !ag.includes(c) && !isType('agenda')(c)).slice(0, 4);
  s.corp.hq = [...ag, ...other];
  s.corp.rd = all.filter(c => !s.corp.hq.includes(c));
  s.corp.credits = 8;
  s.runner.credits = runnerCredits;
  return s;
}
const worthOf = (s: GameState, ice: CardInstance) => inDecision(s, 'corp', () => iceWorth(s, ice, 'corp'));
const remoteIce = (s: GameState, server = 'remote-1') => s.corp.servers[server].ice;

describe('ice worth: what it changes in the way in', () => {
  it("a bare remote's first ice is worth more than a third ice the rig breaks and the Runner pays for", () => {
    const one = board([PALISADE]);
    const three = board([PALISADE, PALISADE, PALISADE]);
    const first = worthOf(one, remoteIce(one)[0]);
    const third = worthOf(three, remoteIce(three)[2]);
    expect(first).toBeGreaterThan(third);
  });

  it('ice the rig has no way past stops the run: worth more than breakable ice in the same place', () => {
    const breakable = board([PALISADE, PALISADE]);
    const stop = board([PALISADE, BALLISTA]);
    expect(worthOf(stop, remoteIce(stop)[1])).toBeGreaterThan(worthOf(breakable, remoteIce(breakable)[1]) + 1);
  });

  it('a second breakable ice the Runner can no longer pay for is worth more than one it pays for', () => {
    const rich = board([PALISADE, PALISADE], 12);
    const poor = board([PALISADE, PALISADE], 0);
    expect(worthOf(poor, remoteIce(poor)[1])).toBeGreaterThan(worthOf(rich, remoteIce(rich)[1]));
  });

  it("an asset remote's first ice still counts", () => {
    const s = board([PALISADE], 4);
    installForTest(s, 'asset', 'remote-2');
    installIceForTest(s, PALISADE, 'remote-2', true);
    expect(worthOf(s, remoteIce(s, 'remote-2')[0])).toBeGreaterThan(P(K.ice));
  });
});
