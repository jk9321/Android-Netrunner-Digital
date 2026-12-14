import { beforeEach, describe, expect, it } from 'vitest';
import { createCardInstance, GameState } from '../src/core';
import '../src/ai';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { cardRate, clearBuildTargets, creditNeed, creditSlide, flatlineWorth } from '../src/ai/valueModel';
import { certainHit, damageWorth, flatlineOdds, lifeGrip, ownTurnDamage, threatReach } from '../src/ai/effectValues';
import { creditCost } from '../src/ai/runs';
import { winNowAction } from '../src/ai/winNow';
import { giveCard, installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * PF2 (R-145, R-278): the Corp's certain hits on its next turn as an input to the damage clock (effectValues.ts
 * certainHit, flatlineOdds; registry V18). A Corp-turn damage card the Runner surely knows is in HQ (Measured Response:
 * 4 meat unless the Runner pays 8; rules 1.16.11b, 1.17.1a) and the public board kills (Clearinghouse, Reaper Function,
 * Bladderwort, Storgotic Resonator, Prāna Condenser; 5.6.1b, 5.6.1d) are read as hits, not a deck share. Flatline:
 * more damage than cards in the grip (1.7.2b, 10.4.4). Step 0 and the red team: netrunner-ai/runner-rework/r-d/pf2/.
 */

const MR = '35078';
const END_OF_THE_LINE = '33125';
const CLEARINGHOUSE = '30061';
const REAPER = '33107';
const BLADDERWORT = '33041';
const STORGOTIC = '26043';
const GREENMAIL = '35070'; // 1 point, advancement requirement 2
const SURE_GAMBLE = '30030';
const PALISADE = '30072';
const CLEAVER = '30006';

beforeEach(() => clearBuildTargets());

/** The Runner's turn: an empty rig, `grip` Sure Gambles, iced centrals, no Corp hand; the threat level 4 (Runner on 4). */
function board(grip: number, credits: number): GameState {
  const s = newGame(5);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  s.runner.grip = [];
  s.runner.stack = [0, 1, 2, 3, 4, 5].map(() => createCardInstance(s, SURE_GAMBLE));
  for (let i = 0; i < grip; i++) giveCard(s, 'runner', SURE_GAMBLE);
  for (const z of ['hq', 'rd', 'archives']) installIceForTest(s, PALISADE, z, true);
  s.corp.rd.push(...s.corp.hq.splice(0));
  startRunnerTurn(s);
  s.runner.credits = credits;
  s.runner.score = 4;
  s.corp.credits = 10;
  return s;
}

/** A card in HQ the Runner surely knows is there (its mark, as an access leaves it: rules 10.2.2b). */
function knownInHq(s: GameState, code: string): string {
  const id = giveCard(s, 'corp', code);
  s.corp.knownToRunner = [...(s.corp.knownToRunner ?? []), { id, code }];
  return id;
}

function play(s0: GameState, turns = 1): GameState {
  const g = new GameRunner(structuredClone(s0), { corp: createAgent('corp'), runner: createAgent('runner') });
  for (let i = 0; i < 500 && !g.state.winner && g.state.turnNumber <= s0.turnNumber + turns; i++) if (!g.step()) break;
  return g.state;
}

describe('R-145: a known pay-or-damage card in HQ is a certain hit unless the Runner can pay', () => {
  it('Measured Response sure in HQ, grip 3, 7 credits and no click: a certain flatline; at 8 credits it is paid off', () => {
    const s = board(3, 7);
    knownInHq(s, MR);
    s.runner.clicks = 0;
    expect(certainHit(s, 7)).toBe(4);
    expect(flatlineOdds(s, lifeGrip(s), true)).toBe(1);
    // A state is frozen once read (its caches hang on it): the next board is a copy
    const t = structuredClone(s);
    t.runner.credits = 8;
    expect(certainHit(t, 8)).toBe(0);
    expect(flatlineOdds(t, lifeGrip(t), true)).toBeLessThan(0.5);
  });

  it('no bind: Measured Response in HQ but not seen by the Runner (only the deck share reads it)', () => {
    const s = board(3, 0);
    giveCard(s, 'corp', MR);
    s.runner.clicks = 0;
    expect(certainHit(s, 0)).toBe(0);
    expect(flatlineOdds(s, 3, true)).toBeLessThan(0.5);
  });

  it('no bind: the Corp cannot pay the 5 (no credits, no income; two spare clicks give 2)', () => {
    const s = board(3, 0);
    knownInHq(s, MR);
    s.runner.clicks = 0;
    s.corp.credits = 0;
    expect(certainHit(s, 0)).toBe(0);
  });

  it('no bind: the threat cannot reach 4 (both sides on 0, no remote, the deck\'s biggest agenda under 4)', () => {
    const s = board(3, 0);
    knownInHq(s, MR);
    s.runner.score = 0;
    s.corp.score = 0;
    expect(threatReach(s)).toBeLessThan(4);
    expect(ownTurnDamage(s, MR)).toBe(0);
    expect(certainHit(s, 0)).toBe(0);
  });

  it('red team 1: threat 3, the Runner\'s own steal can take it to 4: Measured Response is live on the Runner\'s turn', () => {
    const s = board(3, 0);
    knownInHq(s, MR);
    s.runner.score = 3;
    expect(threatReach(s)).toBeGreaterThanOrEqual(4);
    expect(certainHit(s, 0)).toBe(4);
  });

  it('only an operation with an own-turn damage entry counts from HQ: a known Tithe (a net damage subroutine) or Clearinghouse in hand is no hit', () => {
    const s = board(1, 0);
    knownInHq(s, '30073'); // Tithe
    knownInHq(s, CLEARINGHOUSE);
    expect(certainHit(s, 0)).toBe(0);
  });

  it('red team 4: on the Corp\'s own turn an HQ card is not a certain hit (the Runner gets its turn first)', () => {
    const s = board(3, 0);
    knownInHq(s, MR);
    s.activePlayer = 'corp';
    expect(certainHit(s, 0)).toBe(0);
  });

  it('red team 3: two sure Measured Responses: 9 credits and grip 4 survive (pay one, 4 meat on 4 cards); grip 3 does not; 7 credits do not', () => {
    const s = board(4, 9);
    knownInHq(s, MR);
    knownInHq(s, MR);
    s.runner.clicks = 0;
    expect(certainHit(s, 9)).toBe(4);
    expect(flatlineOdds(s, 4, true, { credits: 9 })).toBeLessThan(1);
    expect(flatlineOdds(s, 3, true, { credits: 9 })).toBe(1);
    expect(certainHit(s, 7)).toBe(8);
    expect(certainHit(s, 16)).toBe(0);
  });

  it('End of the Line sure in HQ: 4 meat while the Runner is tagged; clearing the tag drops it', () => {
    const s = board(3, 0);
    knownInHq(s, END_OF_THE_LINE);
    const t = structuredClone(s);
    s.runner.tags = 1;
    expect(certainHit(s, 0)).toBe(4);
    t.runner.tags = 0;
    expect(certainHit(t, 0)).toBe(0);
  });

  it('the walk\'s credit step: spending under the floor costs the clock\'s step; with no known card it costs the slide only', () => {
    const s = board(3, 8);
    s.runner.clicks = 0;
    const slide = (n: number) => creditSlide(s.runner.credits, creditNeed(s, 'runner')) - creditSlide(s.runner.credits - n, creditNeed(s, 'runner'));
    expect(creditCost(s, 2)).toBeCloseTo(slide(2), 9);
    const k = structuredClone(s);
    knownInHq(k, MR);
    expect(creditCost(k, 2)).toBeGreaterThan(slide(2) + 0.5 * flatlineWorth(k));
  });

  it('the damage step and the credit step add up to the clock\'s whole move (k = 0: no draw-back click)', () => {
    const s = board(4, 9);
    knownInHq(s, MR);
    s.runner.clicks = 0;
    s.activeRun = null;
    const n = 1;
    const spend = 2;
    const g0 = s.runner.grip.length;
    const fw = flatlineWorth(s);
    const odds = (g: number, credits: number) => flatlineOdds(s, lifeGrip(s, g, false), false, { credits });
    const damageStep = damageWorth(s, n, false, g0, true) - n * cardRate(s, 'runner', 'now');
    const slide = creditSlide(9, creditNeed(s, 'runner')) - creditSlide(9 - spend, creditNeed(s, 'runner'));
    const creditStep = creditCost(s, spend, g0 - n) - slide;
    expect(damageStep + creditStep).toBeCloseTo(fw * (odds(g0 - n, 9 - spend) - odds(g0, 9)), 9);
    expect(damageStep + creditStep).toBeGreaterThan(0.5 * fw);
  });

  it('played forward: grip 3, 8 credits, Measured Response sure, a run that costs a credit: the Runner is not flatlined next turn', { timeout: 60_000 }, () => {
    const s = board(3, 8);
    knownInHq(s, MR);
    installProgramForTest(s, CLEAVER);
    s.runner.credits = 8;
    s.runner.clicks = 2;
    const after = play(s);
    expect(after.winner).not.toBe('corp');
  });
});

describe('R-278: a public board kill is a certain hit', () => {
  it('Clearinghouse rezzed with 3 counters: grip 2 is flatlined; Reaper Function: grip 1; Bladderwort at 3 Corp credits: grip 0', () => {
    const a = board(2, 0);
    const ch = installCorpForTest(a, CLEARINGHOUSE, 'remote1', true);
    a.corp.servers.remote1.root.find(c => c.instanceId === ch)!.advancementCounters = 3;
    a.runner.clicks = 0;
    expect(flatlineOdds(a, 2, true)).toBe(1);
    expect(flatlineOdds(a, 3, true)).toBeLessThan(1);

    const b = board(1, 0);
    installCorpForTest(b, REAPER, 'remote1', true);
    expect(flatlineOdds(b, 1, true)).toBe(1);

    const c = board(0, 0);
    installCorpForTest(c, BLADDERWORT, 'remote1', true);
    const d = structuredClone(c);
    c.corp.credits = 3;
    expect(flatlineOdds(c, 0, true)).toBe(1);
    d.corp.credits = 5;
    expect(flatlineOdds(d, 0, true)).toBeLessThan(1);
  });

  it('Storgotic Resonator with 2 counters: 2 net for 2 clicks, grip 1 flatlined', () => {
    const s = board(1, 0);
    const id = installCorpForTest(s, STORGOTIC, 'remote1', true);
    const card = s.corp.servers.remote1.root.find(c => c.instanceId === id)!;
    card.tokens = { ...card.tokens, power: 2 };
    expect(certainHit(s, 0)).toBe(2);
    expect(flatlineOdds(s, 1, true)).toBe(1);
  });

  it('an unrezzed Reaper Function the Runner knows counts while the Corp can pay its 3 to rez (5.6.1b), not at 2 credits', () => {
    const s = board(1, 0);
    const id = installCorpForTest(s, REAPER, 'remote1', false);
    s.corp.servers.remote1.root.find(c => c.instanceId === id)!.runnerKnows = true;
    const t = structuredClone(s);
    s.corp.credits = 3;
    expect(certainHit(s, 0)).toBe(2);
    t.corp.credits = 2;
    expect(certainHit(t, 0)).toBe(0);
  });

  it('a turn-begin hit and a known Measured Response add up (red team 3)', () => {
    const s = board(5, 0);
    installCorpForTest(s, REAPER, 'remote1', true);
    knownInHq(s, MR);
    s.runner.clicks = 0;
    expect(certainHit(s, 0)).toBe(6);
    expect(flatlineOdds(s, 5, true)).toBe(1);
  });
});

describe('win-now reads the threat the turn can reach (red team 2)', () => {
  it('Corp on 3 points with a scorable 1-pointer, the Runner on 0 points and 2 cards: score, then Measured Response wins', () => {
    const s = structuredClone(newGame(1));
    s.corp.rd.push(...s.corp.hq.splice(0));
    s.runner.stack.push(...s.runner.grip.splice(0));
    s.corp.clicks = 3;
    s.corp.credits = 8;
    s.corp.score = 3;
    s.runner.score = 0;
    s.runnerLastTurnRuns = [{ server: 'hq', successful: true }] as GameState['runnerLastTurnRuns'];
    giveCard(s, 'corp', MR);
    giveCard(s, 'runner', SURE_GAMBLE);
    giveCard(s, 'runner', SURE_GAMBLE);
    const id = installCorpForTest(s, GREENMAIL, 'remote1', false);
    s.corp.servers.remote1.root.find(c => c.instanceId === id)!.advancementCounters = 2;
    expect(inDecision(s, 'corp', () => winNowAction(s))).not.toBeNull();
  });
});

describe('PF2b gap 2: the draw-backs need cards in the stack (rule 5.2.7c: a click draws the top card of the stack)', () => {
  it('grip 1, empty stack, 3 clicks: the life grip is 1, so a sure Measured Response at 3 credits is a certain flatline', () => {
    const s = board(1, 3);
    knownInHq(s, MR);
    s.runner.clicks = 3;
    s.runner.stack = [];
    expect(lifeGrip(s)).toBe(1);
    expect(flatlineOdds(s, lifeGrip(s))).toBe(1);
  });

  it('with cards in the stack the same board draws back to 4 (unchanged)', () => {
    const s = board(1, 3);
    knownInHq(s, MR);
    s.runner.clicks = 3;
    expect(lifeGrip(s)).toBe(4);
  });

  it('an empty stack does not take the clicks for credits: 5 credits and 3 clicks still pay Measured Response off', () => {
    const s = board(4, 5);
    knownInHq(s, MR);
    s.runner.clicks = 3;
    s.runner.stack = [];
    expect(flatlineOdds(s, lifeGrip(s))).toBeLessThan(1);
    expect(certainHit(s, s.runner.credits + 3)).toBe(0);
    // The default pay-off credits (no `at.credits`) count the 3 clicks as credits
    expect(flatlineOdds(s, 4)).toBe(flatlineOdds(s, 4, false, { credits: 8 }));
  });
});

describe('PF2b gap 1: an agenda that gives clicks when scored (Luminal Transubstantiation: gain 3 clicks; Méliès City Luxury Line: 1)', () => {
  const LUMINAL = '30036'; // advancement requirement 3, 2 points

  it('threat 2, an unknown remote card at 0 counters, the Corp\'s 3 clicks: scoring Luminal gives the clicks back, so the threat reaches 4 and a sure Measured Response is a hit', () => {
    const s = board(3, 0);
    knownInHq(s, MR);
    s.corp.rd.push(createCardInstance(s, LUMINAL));
    installCorpForTest(s, LUMINAL, 'remote1', false);
    s.corp.score = 2;
    s.runner.score = 0;
    expect(threatReach(s)).toBeGreaterThanOrEqual(4);
    expect(certainHit(s, 0)).toBe(4);
  });

  it('win-now only loosens: the Corp on 2 with Luminal installed at 0 counters scores it with its 3 clicks and kills with Measured Response on its 3 new ones', () => {
    const s = structuredClone(newGame(1));
    s.corp.rd.push(...s.corp.hq.splice(0));
    s.runner.stack.push(...s.runner.grip.splice(0));
    s.corp.clicks = 3;
    s.corp.credits = 8;
    s.corp.score = 2;
    s.runner.score = 0;
    s.runnerLastTurnRuns = [{ server: 'hq', successful: true }] as GameState['runnerLastTurnRuns'];
    giveCard(s, 'corp', MR);
    giveCard(s, 'runner', SURE_GAMBLE);
    giveCard(s, 'runner', SURE_GAMBLE);
    installCorpForTest(s, LUMINAL, 'remote1', false);
    expect(inDecision(s, 'corp', () => winNowAction(s))).not.toBeNull();
  });
});
