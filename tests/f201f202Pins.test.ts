import { describe, expect, it } from 'vitest';
import '../src/ai';
import { createCardInstance, GameState } from '../src/core';
import { advancementRequirement } from '../src/core/engine/cardEffects';
import { pointsToWin } from '../src/core/engine/helpers';
import { CARDS } from '../src/ai/cards';
import * as valueModel from '../src/ai/valueModel';
import { winNowAction } from '../src/ai/winNow';
import { sideStrength } from '../src/ai/evaluate';
import { installCorpForTest, newGame, setIdentity } from './helpers';

/**
 * F201 + F202 pins (brief netrunner-ai/fixes/f201-f202/brief.md rev 0, from the Parhelion AI red team #4, #5, #7; probes
 * adversarial/2026-12-04-parhelion-ai/probes/zzRedteamParhelion2/3.test.ts). Each fails on beta 768218d and passes on the fix.
 */

const ISSUAQ = '33104';
const LONGEVITY = '30044'; // Longevity Serum, 3/2
const ONTOLOGICAL = '33096'; // Ontological Dependence, 4/2: -1 requirement per core damage taken
const FREEDOM = '33112'; // Freedom of Information, 4/2: -1 requirement per Runner tag

/** Issuaq with `counters` power counters at `score` points; R&D holds HQ (nothing else to play), 6 credits, 3 clicks. */
function issuaq(counters: number, score: number): GameState {
  const s = newGame(3);
  s.corp.rd.push(...s.corp.hq.splice(0));
  setIdentity(s, 'corp', ISSUAQ);
  s.corp.identity.tokens = { ...s.corp.identity.tokens, power: counters };
  s.corp.score = score;
  s.corp.credits = 6;
  s.corp.clicks = 3;
  return s;
}

describe('F201: Issuaq lowers the win target, and the win-now search reads it (rules 1.17.2)', () => {
  it('2 counters at 3 points, a Longevity Serum with 1 counter installed: win now finds the score (needs 5)', () => {
    const s = issuaq(2, 3);
    installCorpForTest(s, LONGEVITY, 'remote1');
    s.corp.servers.remote1.root[0].advancementCounters = 1;
    expect(pointsToWin(s, 'corp')).toBe(5);
    expect(winNowAction(structuredClone(s))).not.toBeNull();
  });

  it('tight: 2 counters at 3 points, an unadvanced Longevity Serum takes all 3 clicks', () => {
    const s = issuaq(2, 3);
    installCorpForTest(s, LONGEVITY, 'remote1');
    expect(winNowAction(structuredClone(s))).not.toBeNull();
  });

  it('an agenda in HQ beside the advanced one: the bound still lets the line through', () => {
    const s = issuaq(2, 3);
    s.corp.hq.push(createCardInstance(s, LONGEVITY));
    installCorpForTest(s, LONGEVITY, 'remote1');
    s.corp.servers.remote1.root[0].advancementCounters = 1;
    expect(winNowAction(structuredClone(s))).not.toBeNull();
  });

  it('control: the same boards with 0 counters at 5 points win too (beta already finds these)', () => {
    const s = issuaq(0, 5);
    installCorpForTest(s, LONGEVITY, 'remote1');
    expect(winNowAction(structuredClone(s))).not.toBeNull();
  });

  it('progress is the score read on the 7-point scale: score + 7 - pointsToWin', () => {
    const progress = (valueModel as unknown as { progress?: (s: GameState, side: 'corp' | 'runner') => number }).progress;
    expect(typeof progress).toBe('function');
    // Control: no identity changes the target, so progress is the score
    const plain = newGame(3);
    plain.corp.score = 4;
    plain.runner.score = 2;
    expect(progress!(plain, 'corp')).toBe(4);
    expect(progress!(plain, 'runner')).toBe(2);
    // Issuaq's counters count as the points they are
    expect(progress!(issuaq(2, 3), 'corp')).toBe(5);
  });
});

describe("F201: Issuaq's counters are priced once, as the points they are (RULE-REPLACE-DONT-STACK)", () => {
  it("no counters entry: the Corp's side rises by pointValue(progress + 1) - pointValue(progress) per counter", () => {
    expect(CARDS[ISSUAQ]?.counters).toBeUndefined();
    // Score 0, so progress 0 -> 1 stays in every pressure band
    const zero = issuaq(0, 0);
    const one = issuaq(1, 0);
    const step = valueModel.pointValue(1, valueModel.KNOBS.corpPoints) - valueModel.pointValue(0, valueModel.KNOBS.corpPoints);
    expect(sideStrength(one, 'corp', 'corp') - sideStrength(zero, 'corp', 'corp')).toBeCloseTo(step, 6);
  });
});

describe('F202: an agenda is scored at its advancement requirement now (rules 1.17.3a, 2.4)', () => {
  it('Ontological Dependence after 3 core damage (requirement 1), Corp at 5 points: win now advances it', () => {
    const s = newGame(3);
    s.corp.rd.push(...s.corp.hq.splice(0));
    installCorpForTest(s, ONTOLOGICAL, 'remote1');
    s.runner.coreDamage = 3;
    s.corp.score = 5;
    s.corp.credits = 6;
    s.corp.clicks = 3;
    expect(advancementRequirement(s, s.corp.servers.remote1.root[0])).toBe(1);
    expect(winNowAction(structuredClone(s))).not.toBeNull();
  });

  it("Freedom of Information has a tagUse entry: advancement saved per tag, up to the printed requirement (RULE-SET-STEP-4)", () => {
    const use = CARDS[FREEDOM]?.tagUse;
    expect(use).toBeDefined();
    const s = newGame(3);
    expect(use!.does(s, 2).advance).toBe(2);
    expect(use!.does(s, Infinity).advance).toBe(4);
    // A tag punisher (each tag cheapens it): the tag clock counts it (coordinator ruling (b), 2026-12-04)
    expect(use!.clock).toBeUndefined();
  });
});

describe('F201/F202 cache keys: boards that differ only in a win-target or requirement input do not share a value', () => {
  it("fingerprint tells apart Issuaq's counters, the Runner's core damage and the Corp's bad publicity", () => {
    const a = issuaq(0, 3);
    const base = valueModel.fingerprint(a);
    const counters = structuredClone(a);
    counters.corp.identity.tokens = { ...counters.corp.identity.tokens, power: 2 };
    expect(valueModel.fingerprint(counters)).not.toBe(base);
    const core = structuredClone(a);
    core.runner.coreDamage = 2;
    expect(valueModel.fingerprint(core)).not.toBe(base);
    const bp = structuredClone(a);
    bp.corp.badPublicity = 1;
    expect(valueModel.fingerprint(bp)).not.toBe(base);
  });
});
