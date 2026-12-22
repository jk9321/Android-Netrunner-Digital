/**
 * The run stoppers and the additional cost to steal (corp/rez.ts letInValue and stopGain's rerun gate). Méliès City Luxury
 * Line: "As an additional cost to steal this agenda, the Runner must spend [click]" (rules 1.16.10a-b: all of it or no
 * steal). LEO Construction: "Once per turn, trash 1 rezzed bioroid card ...: End the run", asked at the approach to the
 * server (6.9.4e). Boards: Myoshued LEOgards self-play games at beta 5fa78611, the Corp's window before the named move.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState, createCardInstance } from '../src/core';
import { letInValue, stopReadings } from '../src/ai/corp/rez';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { rezCandidates } from '../src/ai/playout';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';

const T = 60_000;
const OFFWORLD = '30067';
const HEDGE_FUND = '30075';
const load = (name: string): GameState => JSON.parse(readFileSync(`tests/fixtures/f334/board-${name}.json`, 'utf8'));
/** The board edited before anything is asked of it (RULE-NO-MUTATE-AFTER-LEGALITY). */
const edited = (name: string, edit: (s: GameState) => void) => {
  const s = load(name);
  edit(s);
  return s;
};
const leo = (s: GameState) => {
  const id = s.corp.identity!.instanceId;
  const reading = asSide('corp', () => inDecision(s, 'corp', () => stopReadings(s))).find(r => r.action.type === 'USE_ABILITY' && r.action.cardInstanceId === id)!;
  const pick = new SimpleCorpAI().chooseRez!(structuredClone(s), rezCandidates(s, 'approach_server'));
  return { gain: reading.gain, fires: reading.fires, played: pick?.type === 'USE_ABILITY' && pick.cardInstanceId === id };
};
const letIn = (s: GameState) => asSide('corp', () => inDecision(s, 'corp', () => letInValue(s)))!;

describe('the rerun gate: a second run that can\'t pay to steal is no second chance', () => {
  // The Runner at 5 points with 1 click left: the click pays for Méliès, HQ's only card, now, or for another run, not both
  it('700283 move 209: the winning Méliès in HQ, 1 click left: LEO ends the run', { timeout: T }, () => {
    expect(leo(load('700283-m209'))).toMatchObject({ fires: true, played: true });
  });
  it('700049 move 116: Méliès in the remote, 1 click left: LEO ends the run', { timeout: T }, () => {
    const r = leo(load('700049-m116'));
    expect(r).toMatchObject({ fires: true, played: true });
    expect(r.gain).toBeGreaterThan(5);
  });
  it('700049\'s board with Offworld Office in Méliès\'s place (no cost to steal): the stop only delays, LEO is kept', { timeout: T }, () => {
    const s = edited('700049-m116', b => {
      for (const c of b.corp.servers['remote-1'].root) c.cardCode = OFFWORLD;
    });
    expect(leo(s)).toEqual({ gain: 0, fires: false, played: false });
  });
  it('700049\'s board with clicks and credits enough for the run and the steal: LEO is kept', { timeout: T }, () => {
    const s = edited('700049-m116', b => {
      b.runner.clicks = 3;
      b.runner.credits = 40;
    });
    expect(leo(s)).toEqual({ gain: 0, fires: false, played: false });
  });
  it('700283\'s board with an Offworld Office beside Méliès in HQ: one agenda the Runner can still steal, LEO is kept', { timeout: T }, () => {
    const s = edited('700283-m209', b => {
      b.corp.hq.push(createCardInstance(b, OFFWORLD));
    });
    expect(leo(s)).toEqual({ gain: 0, fires: false, played: false });
  });
});

describe('the let-in: an agenda the Runner can\'t pay to steal stays', () => {
  it('700495 move 146: Méliès in the remote, no click left: nothing to stop, LEO is kept', { timeout: T }, () => {
    const r = leo(load('700495-m146'));
    expect(r.gain).toBeLessThan(0);
    expect(r).toMatchObject({ fires: false, played: false });
  });
  it('the same board: letting the run in costs nothing without a click, the agenda with one', { timeout: T }, () => {
    const s = load('700495-m146');
    const payable = edited('700495-m146', b => {
      b.runner.clicks = 1;
    });
    // Offworld Office costs nothing to steal: stolen at 0 clicks
    const free = edited('700495-m146', b => {
      for (const c of b.corp.servers['remote-1'].root) if (c.advancementCounters) c.cardCode = OFFWORLD;
    });
    expect(letIn(s)).toBeGreaterThan(letIn(payable));
    expect(letIn(s)).toBeGreaterThan(letIn(free));
  });
  it('HQ: Méliès, the only card, counts as no agenda at 0 clicks', { timeout: T }, () => {
    // HQ's one card swapped for `code`, the Runner at 0 points and 0 clicks
    const at0 = (code?: string) =>
      edited('700283-m209', b => {
        b.runner.clicks = 0;
        b.runner.score = 0;
        if (code) for (const c of b.corp.hq) c.cardCode = code;
      });
    // What the run takes: the let-in against the same board with both titles protected (Perfect Recall's run flag)
    const loss = (s: GameState) => {
      const safe = structuredClone(s);
      safe.activeRun!.protectedTitles = ['Méliès City Luxury Line', 'Offworld Office'];
      return letIn(safe) - letIn(s);
    };
    expect(loss(at0())).toBeCloseTo(0, 6);
    expect(loss(at0(OFFWORLD))).toBeGreaterThan(0);
    expect(loss(at0(HEDGE_FUND))).toBeCloseTo(0, 6);
  });
});
