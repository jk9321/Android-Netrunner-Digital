import { describe, expect, it } from 'vitest';
import type { GameState } from '../src/core';
import type { HoldBoard, HoldOrigin, HoldSample } from '../src/core/types/state';
import { HOLD_GRID, HOLD_RATE, holdEstimate, holdMean } from '../src/ai/holdRate';
import { corpDeckCounts, hqShare } from '../src/ai/hiddenPool';
import { newGame } from './helpers';

// R-337: θ, the Corp's holding rate, from the open hold record (spec r-d/r337/step0-draft3.md).

const board = (o: Partial<HoldBoard> = {}): HoldBoard => ({ scored: 0, archivesAgendas: 0, roots: { bare: 1, iced: 1, advanced: 0 }, archivesFaceDown: 0, ...o });

/** A board on turn `turns` + 1 whose record has one Runner turn start per turn, the Corp drawing `perTurn` a turn (the starter deck is 30 cards). */
function withRecord(turns: number, samples: HoldSample[] = [], origins: HoldOrigin[] = [], perTurn = 1): GameState {
  const s = newGame();
  const { all } = corpDeckCounts(s);
  s.turnNumber = turns + 1;
  s.corp.holdRecord = { turns: Array.from({ length: turns }, (_, i) => ({ turn: i + 1, rdSize: all - 5 - perTurn * (i + 1) })), samples, origins };
  return s;
}

const est = (s: GameState, only?: 'e1' | 'e2') => holdEstimate(s, corpDeckCounts(s), only);
const sample = (turn: number, breach: number, agenda: boolean, o: Partial<HoldSample> = {}): HoldSample => ({ turn, breach, candidates: 5, agenda, wasKnown: false, board: board(), ...o });

describe('holdEstimate', () => {
  it('no record: the flat prior, every θ read at least the floor', () => {
    const e = est(newGame());
    for (const p of e.posterior) expect(p).toBeCloseTo(1 / HOLD_GRID.length, 12);
    expect(holdMean(e)).toBeCloseTo(0.5, 12);
    expect(Math.min(...e.read)).toBe(HOLD_RATE.floor);
  });

  it('an HQ agenda accessed with more agendas public than the mean draw: finite, sums to 1, mode at the top (N2)', () => {
    const s = withRecord(3, [sample(3, 1, true, { board: board({ scored: 4 }) })]);
    const e = est(s, 'e1');
    expect(e.posterior.every(Number.isFinite)).toBe(true);
    expect(e.posterior.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(e.posterior.indexOf(Math.max(...e.posterior))).toBe(HOLD_GRID.length - 1);
  });

  it('install on draw (agendas sat 3 Runner turns installed) reads low; hold 4 turns, scored from HQ in one turn, reads high (N1)', () => {
    const installer: HoldOrigin[] = [2, 4, 6, 8, 10, 12].map(t => ({ turn: t + 3, place: 'root', how: 'scored', installTurn: t, from: 'hq' }));
    const holder: HoldOrigin[] = [5, 7, 9, 11, 13, 15].map(t => ({ turn: t, place: 'root', how: 'scored', installTurn: t, from: 'hq' }));
    const low = withRecord(16, [], installer);
    const high = withRecord(16, [], holder);
    expect(holdMean(est(low, 'e2'))).toBeLessThanOrEqual(0.3);
    expect(holdMean(est(high, 'e2'))).toBeGreaterThanOrEqual(0.7);
    // With E1 too: HQ accesses that find no agenda (the installer) or find them (the holder)
    const lowAll = withRecord(16, [sample(4, 1, false), sample(9, 2, false), sample(14, 3, false)], installer);
    const highAll = withRecord(16, [sample(4, 1, true), sample(9, 2, true), sample(14, 3, false)], holder);
    expect(holdMean(est(lowAll))).toBeLessThanOrEqual(0.3);
    expect(holdMean(est(highAll))).toBeGreaterThanOrEqual(0.7);
  });

  it('origins installed from elsewhere, swapped in, or from HQ/R&D/Archives are not E2 evidence', () => {
    const origins: HoldOrigin[] = [
      { turn: 9, place: 'root', how: 'scored', installTurn: 4, from: 'archives' },
      { turn: 9, place: 'root', how: 'scored', installTurn: 4, from: 'swapped' },
      { turn: 9, place: 'hq', how: 'stolen' },
      { turn: 9, place: 'rd', how: 'stolen' },
    ];
    for (const p of est(withRecord(10, [], origins)).posterior) expect(p).toBeCloseTo(1 / HOLD_GRID.length, 12);
  });

  it('the floor holds until enough informative HQ accesses; accesses with no facedown root or seen before do not count (N4a)', () => {
    const flat = board({ roots: { bare: 0, iced: 0, advanced: 0 } });
    const uninformative = withRecord(8, [sample(2, 1, false, { board: flat }), sample(4, 2, false, { wasKnown: true }), sample(6, 3, false, { board: flat })]);
    expect(est(uninformative).informative).toBe(0);
    expect(Math.min(...est(uninformative).read)).toBe(HOLD_RATE.floor);
    const informative = withRecord(8, [sample(4, 1, false), sample(5, 2, false), sample(6, 3, false), sample(7, 4, false)]);
    expect(est(informative).informative).toBeGreaterThanOrEqual(HOLD_RATE.floorSamples);
    expect(est(informative).read).toEqual([...HOLD_GRID]);
  });
});

describe('hqShare', () => {
  it('θ = 0 is "the roots first, HQ the rest"; θ = 1 puts every unplaced agenda in HQ less the Archives share', () => {
    expect(hqShare(3, 0, 5, 0.6, 0.2)).toBeCloseTo(Math.min(5, 3 - 0.6 - 0.2), 12);
    expect(hqShare(3, 1, 5, 0.6, 0.2)).toBeCloseTo(3 - 0.2, 12);
    expect(hqShare(3, 1, 2, 0.6, 0.2)).toBeCloseTo(2, 12);
    expect(hqShare(0, 0.5, 5, 0.6, 0.2)).toBe(0);
    // grows with θ
    const row = HOLD_GRID.map(t => hqShare(3, t, 5, 0.6, 0.2));
    for (let i = 1; i < row.length; i++) expect(row[i]).toBeGreaterThanOrEqual(row[i - 1] - 1e-12);
  });
});
