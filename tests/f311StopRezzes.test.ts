/**
 * Known gap F311: the Corp misses rezzes that stop a steal, and rezzes ice whose rez pays the Runner. Boards kept from the
 * old Corp's rez-set tests (tests/rezSet.test.ts, red team /mnt/project-files/adversarial/2026-11-18-rez-set/findings.md)
 * so the gap stays pinned on the Corp that plays now. The other F311 boards stay in their own files: exploitPins (Sleipnir,
 * F3a truth half), mitraRezWindow (Mitra Aman) and rdF199TakeGrain (Ansel at round 0).
 *
 * Rules (Comprehensive Rules v26.03): 6.4.3 and 6.9.2b, the Corp may rez the approached ice only in the approach-ice paid
 * ability window; 6.9.2c, ice left unrezzed is passed; 9.2.8, a conditional ability (Saci: "Whenever host ice is rezzed or
 * derezzed, gain 3 credits.") resolves in the reaction window after its condition, so the 3 credits arrive before the
 * encounter.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, cardDef, createCardInstance } from '../src/core';
import { createAgent } from '../src/ai';
import { GameRunner, rezCandidates } from '../src/ai/playout';
import { SimpleCorpAI } from '../src/ai/simpleCorp';

const T = 120_000;
const SACI = '34017';
const isAgenda = (c: CardInstance) => cardDef(c).type_code === 'agenda';
const toll = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/rez-toll.json', import.meta.url), 'utf8')).state;

/** The red team's two-Palisade board (saci-set): the fixture's own Palisades (inner, outer), unrezzed, on remote-1, Offworld
 *  Office in the root, the run approaching the outer one; Saci (rezzed) hosted on one of them when asked. */
function palisades(runner: number, corp: number, saciOn?: 'outer' | 'inner'): GameState {
  const s = structuredClone(toll());
  const [inner, outer] = s.corp.servers.rd.ice.map(c => ({ ...c, isRezzed: false }));
  const agenda = s.corp.hq.find(isAgenda)!;
  s.corp.hq = s.corp.hq.filter(c => c !== agenda);
  s.corp.servers.rd = { ...s.corp.servers.rd, ice: [] };
  s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [inner, outer], root: [agenda] } as never;
  s.runner.credits = runner;
  s.corp.credits = corp;
  s.activeRun = { ...s.activeRun!, server: 'remote-1', icePosition: 1 };
  if (saciOn) {
    const c = createCardInstance(s, SACI);
    c.isRezzed = true;
    c.hostedOnId = (saciOn === 'outer' ? outer : inner).instanceId;
    s.runner.rig.programs.push(c);
  }
  return s;
}
/** Plays on with GameRunner (the shipped Corp against the Normal Runner) until the run is over. */
function playOn(s0: GameState) {
  const g = new GameRunner(structuredClone(s0), { corp: createAgent('corp'), runner: createAgent('runner', 'normal') });
  const moves: GameAction[] = [];
  for (let i = 0; i < 400 && !g.state.winner && g.state.activeRun; i++) {
    if (!g.step()) break;
    if (g.last) moves.push(g.last);
  }
  return { end: g.state, moves };
}
const rezzed = (moves: GameAction[]) => moves.filter(m => m.type === 'REZ_CARD').map(m => (m as { cardInstanceId: string }).cardInstanceId);
const outerId = (s: GameState) => s.corp.servers['remote-1'].ice[1].instanceId;

describe('F311: the Corp rezzes for the stop, not for the Runner (Saci)', () => {
  it('mirror: two Palisades, no Saci, Runner 5, Corp 8: nothing is stolen', { timeout: T }, () => {
    const s = palisades(5, 8);
    const { end } = playOn(s);
    expect(end.runner.score).toBe(s.runner.score);
  });
  // Saci on the outer Palisade: rezzing it gives the Runner 3 (5 + 3 pays both Palisades), so the set no longer holds;
  // the outer Palisade is passed (6.9.2c): SimpleCorp reads the rez net of what it pays the Runner (simpleCorp.ts runnerGift).
  it('F311: Saci on the outer Palisade: the Corp passes it and the Runner gets no 3', { timeout: T }, () => {
    const s = palisades(5, 8, 'outer');
    expect(rezzed(playOn(s).moves)).not.toContain(outerId(s));
  });
});

/** One Pharos (strength 5: Cleaver pumps 2 twice and breaks both End the run for 1, a toll of 5) on remote-1 in front of an
 *  unrezzed Nico Campaign (no stake), Corp 8, the run approaching it; Saci (rezzed) hosted on it when asked. */
function pharos(runner: number, saci: boolean): GameState {
  const s = structuredClone(toll());
  const ice = createCardInstance(s, '30063');
  const root = createCardInstance(s, '30037');
  s.corp.servers['remote-1'] = { id: 'remote-1', name: 'Server 1', isRemote: true, ice: [ice], root: [root] } as never;
  s.runner.credits = runner;
  s.corp.credits = 8;
  s.activeRun = { ...s.activeRun!, server: 'remote-1', icePosition: 0 };
  if (saci) {
    const c = createCardInstance(s, SACI);
    c.isRezzed = true;
    c.hostedOnId = ice.instanceId;
    s.runner.rig.programs.push(c);
  }
  return s;
}
const rezPick = (s: GameState) => (new SimpleCorpAI().chooseRez(s, rezCandidates(s, 'approach_ice')) ? 'rez' : 'pass');

// The gift is counted once (on the Runner's budget): Runner 1 + Saci's 3 = 4 is short of the toll 5, so the rez stops the
// run; with 2 + 3 the Runner pays it, and the net tax (5 - 3 = 2) is too little for the price. Counting the gift on both
// sides read 1 + 3 + 3 against 5 and passed the stop.
describe('F311: Saci\'s gift counted once (Pharos, toll 5)', () => {
  it('Runner 1 with Saci: the gift doesn\'t cover the toll, so the Corp rezzes for the stop', () => {
    expect(rezPick(pharos(1, true))).toBe('rez');
  });
  it('Runner 2 with Saci: the gift covers it, the tax is 2, the Corp passes', () => {
    expect(rezPick(pharos(2, true))).toBe('pass');
  });
  it('no Saci: the Corp rezzes at 1 and at 2', () => {
    expect(rezPick(pharos(1, false))).toBe('rez');
    expect(rezPick(pharos(2, false))).toBe('rez');
  });
});
