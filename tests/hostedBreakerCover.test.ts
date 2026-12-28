import { describe, expect, it } from 'vitest';
import '../src/ai';
import { breakerTypesNow, coverageWorth, digValue, iceToOpen, oneIceHost, oneIceShares, rigCoverage } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { createCardInstance, type CardInstance, type GameState } from '../src/core';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

// Umbrella "can only interface with ice hosting a trojan program" (runFacts.breaker.worksOnIceHosting): it covers the ice
// the Runner's trojans can open, on ice, in the grip and by the chance they are drawn, and nothing with none at hand.
const C = { umbrella: '34027', chromatophores: '35030', pichacao: '34025', propeller: '33027', revolver: '33018', palisade: '30072', whitespace: '30074', lycian: '34100', buzzsaw: '30005', slap: '34026', cleaver: '30006', filler: '30030' };

/** Ice rezzed on HQ, R&D, Archives in the order given; the Runner's grip as named and its stack without a trojan. */
function board(ice: string[], grip: string[] = [], stack: string[] = []): GameState {
  const s = newGame(7);
  startRunnerTurn(s);
  ice.forEach((code, i) => installIceForTest(s, code, ['hq', 'rd', 'archives'][i]));
  for (const id of ['hq', 'rd', 'archives']) for (const c of s.corp.servers[id].ice) c.isRezzed = true;
  s.runner.credits = 12;
  s.runner.grip = grip.map(code => createCardInstance(s, code));
  s.runner.stack = [...stack, ...Array.from({ length: 30 - stack.length }, () => C.filler)].map(code => createCardInstance(s, code));
  return s;
}
function trojanOn(s: GameState, code: string, server: string): CardInstance {
  const id = installProgramForTest(s, code);
  const card = s.runner.rig.programs.find(c => c.instanceId === id)!;
  card.hostedOnId = s.corp.servers[server].ice[0].instanceId;
  return card;
}
const shares = (s: GameState) => {
  installProgramForTest(s, C.umbrella);
  return inDecision(s, 'runner', () => rigCoverage(s, s.runner.rig.programs)).shares;
};
const adds = (s: GameState, code: string) => {
  const card = createCardInstance(s, code);
  return inDecision(s, 'runner', () => coverageWorth(s, [...s.runner.rig.programs, card]) - coverageWorth(s, s.runner.rig.programs));
};

describe('a breaker that needs another program on the ice covers what those programs open', () => {
  it('covers nothing with no trojan at hand, and more with each one', () => {
    const none = board([C.whitespace]);
    expect(breakerTypesNow(none, createCardInstance(none, C.umbrella))).toEqual([]);
    expect(adds(none, C.umbrella)).toBe(0);
    const one = adds(board([C.whitespace], [C.pichacao]), C.umbrella);
    expect(one).toBeGreaterThan(0);
    expect(adds(board([C.whitespace], [C.pichacao, C.pichacao]), C.umbrella)).toBeGreaterThan(one);
    // One in the stack alone is none yet; beside one at hand it counts by the chance it is drawn
    expect(adds(board([C.whitespace], [], [C.pichacao]), C.umbrella)).toBe(0);
    const deck = adds(board([C.whitespace], [C.pichacao], [C.pichacao]), C.umbrella);
    expect(deck).toBeGreaterThan(one);
    expect(deck).toBeLessThan(adds(board([C.whitespace], [C.pichacao, C.pichacao]), C.umbrella));
  });

  it('a plain trojan opens code gates only; Chromatophores opens the types no other breaker covers', () => {
    expect([...shares(board([C.palisade], [C.pichacao])).keys()]).toEqual(['code gate']);
    const wide = shares(board([C.palisade], [C.chromatophores]));
    expect(wide.get('barrier')).toBeGreaterThan(0);
    expect(wide.get('sentry')).toBeGreaterThan(0);
    const s = board([C.palisade], [C.chromatophores]);
    installProgramForTest(s, C.cleaver);
    const left = shares(s);
    expect(left.get('barrier')).toBeUndefined();
    expect(left.get('sentry')).toBeGreaterThan(wide.get('sentry')!);
  });

  it('a trojan on the ice counts by what that ice is now: a barrier only with Chromatophores on it', () => {
    const plain = board([C.palisade]);
    trojanOn(plain, C.pichacao, 'hq');
    expect(shares(plain).size).toBe(0);
    const wide = board([C.palisade]);
    trojanOn(wide, C.chromatophores, 'hq');
    expect(shares(wide).get('barrier')).toBeGreaterThan(0);
  });

  it('the pair is paid once: a trojan going from the grip onto a code gate leaves the cover as it was', () => {
    const held = board([C.whitespace], [C.pichacao]);
    const placed = board([C.whitespace]);
    trojanOn(placed, C.pichacao, 'hq');
    expect(shares(placed).get('code gate')).toBeCloseTo(shares(held).get('code gate')!, 9);
  });

  it('a barrier under Chromatophores is one barrier to open: no code gate and no sentry in the cover', () => {
    const at = (...on: string[]) => {
      const s = board([C.palisade, C.whitespace]);
      for (const code of on) trojanOn(s, code, 'hq');
      return s;
    };
    expect(iceToOpen(at(C.chromatophores))).toEqual(iceToOpen(at()));
    expect([...shares(at(C.chromatophores)).keys()]).toEqual(['barrier']);
    // A one-ice breaker already on that ice opens nothing more for it
    const oneIce = (s: GameState) => oneIceShares(s, s.runner.rig.programs);
    expect(oneIce(at(C.slap, C.chromatophores))).toEqual(oneIce(at(C.slap)));
    expect([...oneIce(at(C.slap)).keys()]).toEqual(['barrier']);
  });

  it('nor does it make the Runner dig for the other kinds, or send a Slap Vandal in hand to that barrier', () => {
    // The stack holds a code gate breaker; the only ice is a barrier
    const dig = (...on: string[]) => {
      const s = board([C.palisade], [], [C.cleaver, C.buzzsaw, C.buzzsaw]);
      for (const code of on) trojanOn(s, code, 'hq');
      return inDecision(s, 'runner', () => digValue(s, 'runner'));
    };
    expect(dig()).toBeGreaterThan(0);
    expect(dig(C.chromatophores)).toBeCloseTo(dig(), 9);
    // The rig opens barriers for good: the code gate is the ice it has no breaker for
    const s = board([C.palisade, C.whitespace]);
    installProgramForTest(s, C.cleaver);
    trojanOn(s, C.chromatophores, 'hq');
    expect(oneIceHost(s, createCardInstance(s, C.slap))?.cardCode).toBe(C.whitespace);
  });

  it('a subtype the Corp chose as it rezzed the ice counts: Lycian Multi-Munition is each kind it was made', () => {
    const s = board([C.lycian]);
    s.corp.servers.hq.ice[0].chosenSubtypes = ['barrier', 'code gate'];
    trojanOn(s, C.pichacao, 'hq');
    trojanOn(s, C.slap, 'hq');
    expect([...shares(s).keys()].sort()).toEqual(['barrier', 'code gate']);
    expect([...oneIceShares(s, s.runner.rig.programs).keys()]).toEqual(['barrier', 'code gate']);
  });

  it('with no such breaker the trojans change no cover', () => {
    for (const code of [C.propeller, C.revolver]) expect(adds(board([C.palisade], [C.chromatophores, C.pichacao]), code)).toBeCloseTo(adds(board([C.palisade]), code), 9);
  });
});
