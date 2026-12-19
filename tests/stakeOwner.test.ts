/**
 * One server stake (iceValues.ts serverStake), Corp view: what an open server costs the Corp on the Runner's next turn,
 * every server at one horizon and one price (the swing of both sides' points), so a remote holding an agenda stakes more
 * than HQ or R&D with no agenda known there; a trashable card at its keep less the trash cost the Runner pays; a trap nothing.
 * Rules (Comprehensive Rules v26.03): 7.3.3 (trashing an accessed card), 7.4.1 (breach), 4.6.6e (one agenda or asset in a root).
 */
import { describe, expect, it } from 'vitest';
import { serverStake } from '../src/ai/iceValues';
import { inDecision } from '../src/ai/handValues';
import { corpKeepValue } from '../src/ai/cardValues';
import { cardDef } from '../src/core';
import type { GameState } from '../src/core';
import { PACE } from '../src/ai/effectValues';
import { centralAccess } from '../src/ai/threatModel';
import { installCorpForTest, installForTest, installIceForTest, newGame } from './helpers';

const stake = (s: GameState, id: string) => inDecision(s, 'corp', () => serverStake(s, s.corp.servers[id]));

describe('one server stake, Corp view', () => {
  it('a remote holding an agenda stakes more than HQ and R&D with no agenda known there', () => {
    const s = structuredClone(newGame(1));
    installIceForTest(s, '30072', 'remote-1', true);
    installForTest(s, 'agenda', 'remote-1');
    expect(stake(s, 'remote-1')).toBeGreaterThan(stake(s, 'rd'));
    expect(stake(s, 'remote-1')).toBeGreaterThan(stake(s, 'hq'));
  });

  it("R&D stakes one Runner turn's runs there at one access's swing; HQ holding no agenda stakes nothing", () => {
    const s = structuredClone(newGame(1));
    s.corp.hq = s.corp.hq.filter(c => cardDef(c).type_code !== 'agenda');
    const density = inDecision(s, 'corp', () => centralAccess(s, 'swing').density);
    expect(stake(s, 'rd')).toBeCloseTo(PACE.runs * PACE.rdShare * density, 9);
    expect(stake(s, 'hq')).toBe(0);
  });

  it('a rezzed econ asset stakes its keep less the trash cost', () => {
    const s = structuredClone(newGame(1));
    installCorpForTest(s, '30071', 'remote-2', true); // Regolith Mining License, trash 3
    const keep = corpKeepValue('30071');
    const at = stake(s, 'remote-2');
    expect(at).toBeLessThan(keep);
    expect(at).toBeGreaterThanOrEqual(0);
  });

  it('a trap in a root stakes nothing', () => {
    const s = structuredClone(newGame(1));
    installCorpForTest(s, '30045', 'remote-3'); // Urtica Cipher
    expect(stake(s, 'remote-3')).toBe(0);
  });
});
