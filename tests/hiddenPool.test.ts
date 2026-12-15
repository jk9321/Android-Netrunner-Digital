import { readFileSync, readdirSync } from 'node:fs';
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

// Rev 1 S2 (the viewer rule, hidden information): the viewer is passed, never read from the pricing frame, and only the
// Corp's own card formulas (`corp:` entries, corpEffect) and Spin Doctor's `spent` (by its own viewer, M5) read the Corp's
// pool. Every other reader, the Corp's models of the Runner among them (boardNeed, the reply's Runner, the Runner's rig in
// the Corp's leaf, canTank), reads the Runner's. A new 'corp' or viewer-variable call to a reading of the pool fails here.
describe('U5 V1 (rev 1 S2): who reads the Corp pool', () => {
  it('only the listed Corp entries pass the Corp or a viewer variable to a reading of the pool', () => {
    const dir = new URL('../src/ai/', import.meta.url);
    const files = (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ts'));
    const calls: string[] = [];
    for (const f of files) {
      const lines = readFileSync(new URL(f, dir), 'utf8').split('\n');
      lines.forEach(l => {
        if (/^\s*(export )?function /.test(l)) return; // a reading's own signature
        for (const m of l.matchAll(/\b(agendaOdds|accessWorth|hiddenCardOdds|onePool)\(([^()]*)\)/g)) if (/'corp'|\bviewer\b/.test(m[2])) calls.push(`${f.replace(/\\/g, '/')}: ${m[1]}(${m[2]})`);
      });
    }
    expect(calls.sort()).toEqual([
      "cards/liberation.ts: accessWorth(state, 'any', 'corp')", // Adrian Seis's corp entry (the Corp's own central)
      "cards/systemGateway.ts: accessWorth(state, 'any', 'corp')", // Anoetic Void's corp entry
      'cards/systemGateway.ts: hiddenCardOdds(state, viewer)', // Spin Doctor's spent, by its viewer (M5)
      "cards/vantagePoint.ts: accessWorth(state, 'any', 'corp')", // Flagship's corp entry
      'effectValues.ts: agendaOdds(state, viewer)', // accessWorth passes its own viewer on
      "effectValues.ts: accessWorth(state, 'hq', 'corp')", // slotAccess (F268): the Corp's own HQ through centralAccess, not the pool (switch off)
      "effectValues.ts: accessWorth(state, 'rd', 'corp')", // slotAccess: R&D, and HQ at R&D's density (plan.hqSlotDensity)
      "effectValues.ts: accessWorth(state, 'rd', viewer)", // tollWorth (F270): HQ's access over the toll's turns, R&D's deck average, by its viewer
      "effectValues.ts: agendaOdds(state, 'corp')", // corpEffect: the Corp's card formulas' agenda term
      'effectValues.ts: onePool(state, viewer)', // agendaOdds by its viewer (the Corp branch: corpEffect's agenda term)
      'evaluate.ts: onePool(state, viewer)', // hiddenCardOdds by its viewer
      "hiddenPool.ts: onePool(state, 'corp')", // corpRd: the Corp's own R&D (corp/pools.ts)
    ].sort());
  });
});
