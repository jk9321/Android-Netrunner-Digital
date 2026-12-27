import { describe, expect, it } from 'vitest';
import '../src/ai';
import { rigCoverage, runnerRigValue, runsOnCounters } from '../src/ai/evaluate';
import { inDecision } from '../src/ai/handValues';
import { createCardInstance, createInitialGameState, type GameState } from '../src/core';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { deckGameSetup } from '../src/data/decks';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

// A breaker that opens nothing without a hosted counter covers the ice its counters still open: Propeller ("Hosted power
// counter: +2 strength", no other boost), Revolver (a counter a subroutine), Hantu (virus counters).
const C = { propeller: '33027', revolver: '33018', hantu: '35008', audrey: '34004', hyperbaric: '33026', umbrella: '34027', palisade: '30072' };

function board(ice: string[]): GameState {
  const s = newGame(7);
  startRunnerTurn(s);
  ice.forEach((code, i) => installIceForTest(s, code, ['hq', 'rd', 'archives'][i]));
  for (const id of ['hq', 'rd', 'archives']) for (const c of s.corp.servers[id].ice) c.isRezzed = true;
  s.runner.credits = 12;
  return s;
}
const propeller = (s: GameState, power: number) => {
  const id = installProgramForTest(s, C.propeller);
  const card = s.runner.rig.programs.find(c => c.instanceId === id)!;
  card.tokens.power = power;
  card.installedTurn = '1-runner'; // on the rig, so its counters are what it holds
  return card;
};
const cover = (s: GameState) => inDecision(s, 'runner', () => rigCoverage(s, s.runner.rig.programs));
const worth = (s: GameState) => inDecision(s, 'runner', () => runnerRigValue(s));

describe('a breaker that runs on hosted counters covers what they still open', () => {
  it('names those breakers from their facts', () => {
    const s = board([]);
    const kind = (code: string) => runsOnCounters(createCardInstance(s, code));
    expect([kind(C.propeller), kind(C.revolver), kind(C.hantu)]).toEqual(['power', 'power', 'virus']);
    for (const code of [C.audrey, C.hyperbaric, C.umbrella]) expect(kind(code)).toBeUndefined();
  });

  it('an empty copy covers nothing: a charge needs a counter already there (rule 10.10.1)', () => {
    const s = board([C.palisade]);
    propeller(s, 0);
    expect(cover(s).covered.has('barrier')).toBe(false);
    expect(cover(s).shares.get('barrier')).toBeUndefined();
  });

  it('a nearly empty copy covers a share, more with each counter, and two copies add up', () => {
    const at = (...power: number[]) => {
      const s = board([C.palisade, C.palisade, C.palisade]);
      for (const n of power) propeller(s, n);
      const c = cover(s);
      return c.covered.has('barrier') ? 1 : c.shares.get('barrier') ?? 0;
    };
    expect(at(1)).toBeGreaterThan(0);
    expect(at(1)).toBeLessThan(1);
    expect(at(2)).toBeGreaterThan(at(1));
    expect(at(1, 1)).toBeCloseTo(at(2), 9);
  });

  it('a fresh copy covers its type nearly in full as a Standard game opens', () => {
    const corps = STANDARD_POOL_DECKS.filter(d => d.side === 'corp' && !STANDARD_HELD_BACK.includes(d.id));
    const runner = STANDARD_POOL_DECKS.find(d => d.id === 'std-umbrella-supremacy');
    const shares = corps.map(corp => {
      const s = createInitialGameState(deckGameSetup(7, corp as never, runner as never));
      propeller(s, 4);
      const c = cover(s);
      return c.covered.has('barrier') ? 1 : c.shares.get('barrier') ?? 0;
    });
    expect(shares.reduce((n, x) => n + x, 0) / shares.length).toBeGreaterThan(0.85);
  });

  it('the counters are not paid again beside the cover', () => {
    const s = board([C.palisade]);
    const card = propeller(s, 12);
    const twelve = worth(s);
    const more = structuredClone(s);
    more.runner.rig.programs.find(c => c.instanceId === card.instanceId)!.tokens.power = 13;
    expect(cover(s).covered.has('barrier')).toBe(true);
    expect(worth(more)).toBeCloseTo(twelve, 9);
  });
});
