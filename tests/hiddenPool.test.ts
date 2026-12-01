import { describe, expect, it } from 'vitest';
import { cardDef, GameState } from '../src/core';
import { centralOdds, centralShare, corpRd, onePool, poolIce, poolTraps, rootCardOdds } from '../src/ai/hiddenPool';
import { isTrap } from '../src/ai/runs';
import { newGame } from './helpers';
import '../src/ai';

// Untangle U5 V1 (brief untangle/briefs/u5-v1-one-pool.md rev 1): pins of the one hidden-card pool (src/ai/hiddenPool.ts).

const type = (c: { cardCode: string }) => cardDef(c as never).type_code;
const sorted = (xs: string[]) => [...xs].sort();

/** Every Runner-view reading of the pool, as numbers and sorted codes (M9: central odds, points, trap odds, ice pool, tag share). */
function readings(s: GameState) {
  const p = onePool(s, 'runner');
  const traps = poolTraps(p, isTrap);
  return {
    codes: sorted(p.codes),
    central: centralOdds(p),
    root: rootCardOdds(p, () => 1),
    traps: { traps: sorted(traps.traps), agendas: traps.agendas },
    ice: sorted(poolIce(p).map(c => c.cardCode)),
    share: centralShare(p, code => type({ cardCode: code }) === 'operation'),
  };
}

describe('U5 V1: the one hidden-card pool', () => {
  // M9 (red team, hidden information): where an unknown card sits among HQ and R&D is no reading's business. Swap one
  // unmarked card of each zone: every Runner-view reading of the pool stays the same (rule 10.2.2a).
  it('M9: swapping an unknown card between HQ and R&D changes no Runner-view reading', () => {
    const s = newGame(5);
    const before = readings(s);
    const swapped = structuredClone(s);
    const fromHq = swapped.corp.hq.findIndex(c => type(c) !== type(swapped.corp.rd[0]));
    expect(fromHq).toBeGreaterThanOrEqual(0);
    const h = swapped.corp.hq[fromHq];
    swapped.corp.hq[fromHq] = swapped.corp.rd[0];
    swapped.corp.rd[0] = h;
    expect(readings(swapped)).toEqual(before);
  });

  // S7 (red team; CR 4.1.7c: a hosted card's location is its host, so no breach of a server reaches it, 7.4.1a; 1.13.2b:
  // it may sit on a Runner card), and CR 4.9.4-4.9.6 (a card removed from the game is inactive and open): neither is in
  // any pool, for either viewer.
  it('S7: a facedown card hosted on another card and a card removed from the game are in no pool', () => {
    const s = newGame(7);
    const base = { runner: sorted(onePool(s, 'runner').codes), corp: sorted(onePool(s, 'corp').codes) };
    const board = structuredClone(s);
    const agenda = board.corp.rd.findIndex(c => type(c) === 'agenda');
    const hosted = board.corp.rd.splice(agenda, 1)[0];
    const removed = board.corp.rd.splice(0, 1)[0];
    hosted.faceUp = false;
    const host = board.runner.rig.programs[0] ?? board.runner.grip[0];
    expect(host).toBeDefined();
    host.hostedCards = [...(host.hostedCards ?? []), hosted];
    board.removedFromGame = [...(board.removedFromGame ?? []), removed];
    const less = (xs: string[]) => {
      const out = [...xs];
      for (const c of [hosted.cardCode, removed.cardCode]) out.splice(out.indexOf(c), 1);
      return out;
    };
    expect(sorted(onePool(board, 'runner').codes)).toEqual(less(base.runner));
    expect(sorted(onePool(board, 'corp').codes)).toEqual(less(base.corp));
    expect(corpRd(board).agendas.length).toBe(corpRd(s).agendas.length - 1);
  });

  it('the Corp pool is its R&D, and the Runner pool holds HQ and R&D less what the marks hold certain', () => {
    const s = newGame(3);
    expect(sorted(onePool(s, 'corp').codes)).toEqual(sorted(s.corp.rd.map(c => c.cardCode)));
    expect(sorted(onePool(s, 'runner').codes)).toEqual(sorted([...s.corp.hq, ...s.corp.rd].map(c => c.cardCode)));
  });
});
