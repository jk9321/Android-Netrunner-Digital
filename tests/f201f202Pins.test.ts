import { describe, expect, it } from 'vitest';
import '../src/ai';
import { activePrompt, createCardInstance, executeAction, GameState } from '../src/core';
import { advancementRequirement } from '../src/core/engine/cardEffects';
import { pointsToWin, turnKey } from '../src/core/engine/helpers';
import { CARDS } from '../src/ai/cards';
import * as valueModel from '../src/ai/valueModel';
import { key, winNowAction, winNowBound } from '../src/ai/winNow';
import { sideStrength } from '../src/ai/evaluate';
import { answer, giveCard, installCorpForTest, newGame, scoreForTest, setIdentity } from './helpers';
import { inDecision } from './helpers/pricing';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';

/**
 * F201 + F202 pins (brief netrunner-ai/fixes/f201-f202/brief.md rev 0, from the Parhelion AI red team #4, #5, #7; probes
 * adversarial/2026-12-04-parhelion-ai/probes/zzRedteamParhelion2/3.test.ts) and rev 1 (red team adversarial/2026-12-04-f201-f202,
 * probes A and B). Each fails on beta 768218d and passes on the fix, but the controls.
 */

const ISSUAQ = '33104';
const LONGEVITY = '30044'; // Longevity Serum, 3/2
const ONTOLOGICAL = '33096'; // Ontological Dependence, 4/2: -1 requirement per core damage taken
const FREEDOM = '33112'; // Freedom of Information, 4/2: -1 requirement per Runner tag
const OFFWORLD = '30067'; // Offworld Office, 4/2
const SEAMLESS = '30040'; // Seamless Launch: place 2 advancement counters on a card not installed this turn
const SALVO = '34031'; // Salvo Testing: when scored, and whenever you score an agenda after, 1 core damage
const HUB = '30070'; // Superconducting Hub

const win = (s: GameState) => inDecision(s, 'corp', () => winNowAction(structuredClone(s)));
const uncut = (s: GameState) => {
  winNowBound.uncut = true;
  try {
    return win(s);
  } finally {
    winNowBound.uncut = false;
  }
};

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

describe('F201/F202 rev 1: the win bound is an upper bound (red team probes A and B)', () => {
  it("A: Issuaq at 2 counters and 2 points, an Offworld Office installed earlier with 2 counters, Seamless Launch: the score earns the third point (rules 1.17.2, 1.18.2)", () => {
    const s = issuaq(2, 2);
    installCorpForTest(s, OFFWORLD, 'remote-1');
    const office = s.corp.servers['remote-1'].root[0];
    office.advancementCounters = 2;
    office.installedTurn = '0-corp' as never;
    giveCard(s, 'corp', SEAMLESS);
    s.corp.clicks = 1;
    s.corp.credits = 3;
    expect(uncut(s)).not.toBeNull();
    expect(win(s)).not.toBeNull();
  });

  it('B: Salvo Testing scored, Ontological Dependence at 2 counters (requirement 4) and a scorable Hub: the Hub score\'s core damage cheapens OD (rules 2.4)', () => {
    let s = newGame(3);
    s.corp.rd.push(...s.corp.hq.splice(0));
    s = scoreForTest(s, SALVO);
    if (activePrompt(s)) s = answer(s, { kind: 'effect_choice', optionId: 'no' } as never);
    s = structuredClone(s);
    s.corp.score = 4;
    installCorpForTest(s, ONTOLOGICAL, 'remote-1');
    s.corp.servers['remote-1'].root[0].advancementCounters = 2;
    installCorpForTest(s, HUB, 'remote-2');
    s.corp.servers['remote-2'].root[0].advancementCounters = 3;
    s.corp.clicks = 1;
    s.corp.credits = 2;
    expect(uncut(s)).not.toBeNull();
    expect(win(s)).not.toBeNull();
  });

  it("Issuaq's scoreProgress fact agrees with the engine's counter: installed earlier 1, advanced this turn 0, installed this turn 0", () => {
    const fact = CARDS[ISSUAQ]!.scoreProgress!;
    const earned = (prep: (s: GameState, id: string) => GameState) => {
      let s = issuaq(0, 0);
      const id = installCorpForTest(s, LONGEVITY, 'remote-1');
      const card = s.corp.servers['remote-1'].root[0];
      card.installedTurn = '0-corp' as never;
      card.advancementCounters = 3;
      s = prep(s, id);
      const now = s.corp.servers['remote-1'].root[0];
      const said = fact(s, now);
      const after = executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: id });
      return { said, got: after.corp.identity.tokens.power ?? 0 };
    };
    const earlier = earned(s => s);
    expect(earlier).toEqual({ said: 1, got: 1 });
    const advanced = earned((s, id) => executeAction(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: id, serverId: 'remote-1' }));
    expect(advanced).toEqual({ said: 0, got: 0 });
    const thisTurn = earned(s => {
      s.corp.servers['remote-1'].root[0].installedTurn = turnKey(s);
      return s;
    });
    expect(thisTurn).toEqual({ said: 0, got: 0 });
  });
});

describe('F201/F202 search key (winNow key, red team #6)', () => {
  it("tells apart Issuaq's counters, an agenda's requirement left and its scoreProgress", () => {
    const a = issuaq(0, 3);
    installCorpForTest(a, FREEDOM, 'remote-1');
    const card = a.corp.servers['remote-1'].root[0];
    card.installedTurn = '0-corp' as never;
    const base = key(a, true);
    const counters = structuredClone(a);
    counters.corp.identity.tokens = { ...counters.corp.identity.tokens, power: 1 };
    expect(key(counters, true)).not.toBe(base);
    // A tag lowers FoI's requirement: the score-now key (no Runner part) still tells it apart
    const tagged = structuredClone(a);
    tagged.runner.tags = 1;
    expect(key(tagged)).not.toBe(key(a));
    // Advanced this turn: the score no longer earns the counter
    const advanced = structuredClone(a);
    advanced.turnFlags[`issuaq-advanced:${card.instanceId}`] = 1;
    expect(key(advanced, true)).not.toBe(base);
  });
});

describe("F201: Issuaq's counters are priced once, as the points they are (RULE-REPLACE-DONT-STACK)", () => {
  it("no counters entry: the Corp's side rises by pointValue(progress + 1) - pointValue(progress) per counter", () => {
    // The entry stays at 0: with none, counterWorth would fall back to the identity power rate (red team #3)
    expect(CARDS[ISSUAQ]?.counters?.power?.(issuaq(1, 0), issuaq(1, 0).corp.identity)).toBe(0);
    // Score 0, so progress 0 -> 1 stays in every pressure band
    const zero = issuaq(0, 0);
    const one = issuaq(1, 0);
    const step = valueModel.pointValue(1, P(K.corpPoints)) - valueModel.pointValue(0, P(K.corpPoints));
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
    // Off the clock (red team #4, option a): the clock's trash price is not FoI's effect; play identical
    expect(use!.clock).toBe(false);
  });
});

describe('F201/F202 cache keys: boards that differ only in a win-target or requirement input do not share a value', () => {
  it("frameChecks pin: fingerprint tells apart Issuaq's counters, the Runner's core damage and the Corp's bad publicity", () => {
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
    const advanced = issuaq(0, 3);
    installCorpForTest(advanced, LONGEVITY, 'remote1');
    const before = valueModel.fingerprint(advanced);
    advanced.corp.servers.remote1.root[0].advancementCounters = 1;
    expect(valueModel.fingerprint(advanced)).not.toBe(before);
  });
});
