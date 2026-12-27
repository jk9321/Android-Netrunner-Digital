import { describe, expect, it } from 'vitest';
import '../src/ai';
import { openingsLeft, rigCoverage, runnerRigValue, runsOnCounters } from '../src/ai/evaluate';
import { inDecision, playedWorth } from '../src/ai/handValues';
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

  it('an empty Revolver still covers a little: it can trash itself to break one subroutine', () => {
    const s = board([]);
    const id = installProgramForTest(s, C.revolver);
    const card = s.runner.rig.programs.find(c => c.instanceId === id)!;
    card.installedTurn = '1-runner';
    const empty = cover(s).shares.get('sentry') ?? 0;
    expect(empty).toBeGreaterThan(0);
    expect(empty).toBeLessThan(0.5);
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

  it('the counters its cover pays for are not paid again; one past them keeps its own worth, so a free charge is taken', () => {
    const at = (power: number) => {
      const s = board([C.palisade]);
      propeller(s, power);
      return { worth: worth(s), full: cover(s).covered.has('barrier'), share: cover(s).shares.get('barrier') ?? 1 };
    };
    const [one, two, twelve, thirteen] = [1, 2, 12, 13].map(at);
    expect(two.full).toBe(false);
    // Below full cover a counter moves the share alone, and the share moves in step with the counters
    expect(two.share).toBeCloseTo(2 * one.share, 9);
    expect(twelve.full).toBe(true);
    expect(thirteen.worth - twelve.worth).toBeCloseTo(1, 9);
  });

  it('a copy that has been in play is worth what a new one is from the heap, the grip and the stack: it comes back with a full load', () => {
    for (const code of [C.propeller, C.revolver]) for (const zone of ['heap', 'grip', 'stack'] as const) {
      const price = (installedTurn?: string) => {
        const s = board([C.palisade, C.palisade]);
        const card = { ...createCardInstance(s, code), installedTurn, tokens: {} };
        s.runner[zone].push(card);
        return inDecision(s, 'runner', () => [playedWorth(s, card), openingsLeft(s, card)]);
      };
      expect(price('1-runner'), `${code} ${zone}`).toEqual(price());
      expect(price()[1]).toBeGreaterThan(1);
    }
  });
});
