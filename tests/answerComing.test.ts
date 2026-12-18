/**
 * The Runner's answer coming in the Corp's steal odds (src/ai/effectValues.ts answerComing, read by stealOdds only):
 * where the only stops into a remote are rezzed ice the rig has no way past, the chance the Runner has or finds an
 * icebreaker it can install for them (breakerOdds: its deck list less what is public; RULE-HIDDEN-INFO) lets the run
 * through at the passed rate. Overnight count 12-18 (gate-calib, lead 4): an install read below 0.05 was stolen 0.21 of
 * the time when the Runner installed a new icebreaker that turn, 0.11 without.
 * Rules (Comprehensive Rules v26.03): 5.2.7c (draw), 5.2.7d (install from the grip), 8.5 (install cost), 10.2.2a (the
 * grip and the stack's order are hidden).
 */
import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import '../src/ai';
import { isIcebreaker } from '../src/core/engine/ice';
import { ICE_PASS, breakerOdds, runSuccess, stealOdds } from '../src/ai/effectValues';
import { inDecision } from '../src/ai/handValues';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { installIceForTest, installProgramForTest, newGame } from './helpers';

const CLEAVER = '30006'; // fracter (barrier), install 3
const PALISADE = '30072'; // barrier, rez 3

/** tests/breakerOdds.test.ts's board: Palisade rezzed on remote-1, the grip empty, the stack 9 cards that are no icebreaker and Cleaver last. */
function oneCleaver(credits = 5, cleavers = 1): GameState {
  const s = structuredClone(newGame(1));
  installIceForTest(s, PALISADE, 'remote-1', true);
  const all = [...s.runner.grip, ...s.runner.stack];
  const fill = all.filter(c => !isIcebreaker(c)).slice(0, 10 - cleavers);
  s.runner.grip = [];
  s.runner.stack = [...fill, ...all.filter(c => c.cardCode === CLEAVER).slice(0, cleavers)];
  s.runner.credits = credits;
  return s;
}

const read = (s: GameState) => inDecision(s, 'corp', () => ({ steal: stealOdds(s, 'remote-1'), found: breakerOdds(s, s.corp.servers['remote-1'].ice), run: runSuccess(s, 'remote-1') }));

describe('stealOdds: the Runner may find the breaker the rig lacks', () => {
  it('no breaker the Runner can pay for: the ice stops it as before (blockedPass)', () => {
    const r = read(oneCleaver(0));
    expect(r.found.chance).toBe(0);
    expect(r.steal).toBeCloseTo(P(K.stealRun) * P(K.blockedPass), 10);
  });

  it('a Cleaver it can pay for, found at 0.2: the stop and the pass in that share', () => {
    const r = read(oneCleaver());
    expect(r.found.chance).toBeCloseTo(0.2, 10);
    expect(r.steal).toBeCloseTo(P(K.stealRun) * (0.8 * P(K.blockedPass) + 0.2 * ICE_PASS.passed), 10);
  });

  it('more copies in the list read a likelier steal', () => {
    expect(read(oneCleaver(5, 3)).steal).toBeGreaterThan(read(oneCleaver(5, 1)).steal);
  });

  it('the rig already breaks it: no answer is read (the rig walk prices it)', () => {
    const s = oneCleaver();
    installProgramForTest(s, CLEAVER);
    expect(read(s).found.rig).toBe(true);
  });

  it('runSuccess (the central and HQ reads) is unchanged: the answer is the steal read only', () => {
    expect(read(oneCleaver()).run).toBeCloseTo(P(K.blockedPass), 10);
  });
});
