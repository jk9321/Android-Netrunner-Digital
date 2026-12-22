import { beforeEach, describe, expect, it } from 'vitest';
import { createCardInstance, GameState } from '../src/core';
import '../src/ai';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { cardRate, clearBuildTargets, creditNeed, creditSlide, flatlineWorth } from '../src/ai/valueModel';
import { certainHit, damageWorth, flatlineOdds, lifeGrip, ownTurnDamage, threatReach } from '../src/ai/damageClock';
import { creditCost } from '../src/ai/subroutineCosts';
import { winNowAction } from '../src/ai/winNow';
import { giveCard, installCorpForTest, installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';
import { damageMark, openedStep } from '../src/ai/runner/walkWorth';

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
const ANGELIQUE = '34063'; // 1 meat damage from HQ, threat 3
const STORGOTIC = '26043';
const GREENMAIL = '35070'; // 1 point, advancement requirement 2
const SURE_GAMBLE = '30030';
const PALISADE = '30072';
const CLEAVER = '30006';

beforeEach(() => clearBuildTargets());

/**
 * The Runner's turn: an empty rig, `grip` Sure Gambles, iced centrals, no Corp hand; the threat level 4 (Runner on 4).
 * `ran`: a successful run on R&D made this turn, which Measured Response's "successful run during their last turn"
 * needs on the Corp's next turn (R-322; runsThisTurn becomes runnerLastTurnRuns as the turn hands over).
 */
function board(grip: number, credits: number, ran = true): GameState {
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
  s.runsThisTurn = ran ? [{ server: 'rd', successful: true }] : [];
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
    expect(certainHit(s, 7).hit).toBe(4);
    expect(flatlineOdds(s, lifeGrip(s), true)).toBe(1);
    // A state is frozen once read (its caches hang on it): the next board is a copy
    const t = structuredClone(s);
    t.runner.credits = 8;
    expect(certainHit(t, 8).hit).toBe(0);
    expect(flatlineOdds(t, lifeGrip(t), true)).toBeLessThan(0.5);
  });

  it('no bind: Measured Response in HQ but not seen by the Runner (only the deck share reads it)', () => {
    const s = board(3, 0);
    giveCard(s, 'corp', MR);
    s.runner.clicks = 0;
    expect(certainHit(s, 0).hit).toBe(0);
    expect(flatlineOdds(s, 3, true)).toBeLessThan(0.5);
  });

  it('no bind: the Corp cannot pay the 5 (no credits, no income; two spare clicks give 2)', () => {
    const s = board(3, 0);
    knownInHq(s, MR);
    s.runner.clicks = 0;
    s.corp.credits = 0;
    expect(certainHit(s, 0).hit).toBe(0);
  });

  it('no bind: the threat cannot reach 4 (both sides on 0, no remote, the deck\'s biggest agenda under 4)', () => {
    const s = board(3, 0);
    knownInHq(s, MR);
    s.runner.score = 0;
    s.corp.score = 0;
    expect(threatReach(s)).toBeLessThan(4);
    expect(ownTurnDamage(s, MR)).toBe(0);
    expect(certainHit(s, 0).hit).toBe(0);
  });

  it('red team 1: threat 3, the Runner\'s own steal can take it to 4: Measured Response is live on the Runner\'s turn', () => {
    const s = board(3, 0);
    knownInHq(s, MR);
    s.runner.score = 3;
    expect(threatReach(s)).toBeGreaterThanOrEqual(4);
    expect(certainHit(s, 0).hit).toBe(4);
  });

  it('only an operation with an own-turn damage entry counts from HQ: a known Tithe (a net damage subroutine) or Clearinghouse in hand is no hit', () => {
    const s = board(1, 0);
    knownInHq(s, '30073'); // Tithe
    knownInHq(s, CLEARINGHOUSE);
    expect(certainHit(s, 0).hit).toBe(0);
  });

  it('red team 4: on the Corp\'s own turn an HQ card is not a certain hit (the Runner gets its turn first)', () => {
    const s = board(3, 0);
    knownInHq(s, MR);
    s.activePlayer = 'corp';
    expect(certainHit(s, 0).hit).toBe(0);
  });

  it('red team 3: two sure Measured Responses: 9 credits and grip 4 survive (pay one, 4 meat on 4 cards); grip 3 does not; 7 credits do not', () => {
    const s = board(4, 9);
    knownInHq(s, MR);
    knownInHq(s, MR);
    s.runner.clicks = 0;
    expect(certainHit(s, 9).hit).toBe(4);
    expect(flatlineOdds(s, 4, true, { credits: 9 })).toBeLessThan(1);
    expect(flatlineOdds(s, 3, true, { credits: 9 })).toBe(1);
    expect(certainHit(s, 7).hit).toBe(8);
    expect(certainHit(s, 16).hit).toBe(0);
  });

  it('End of the Line sure in HQ: 4 meat while the Runner is tagged; clearing the tag drops it', () => {
    const s = board(3, 0);
    knownInHq(s, END_OF_THE_LINE);
    const t = structuredClone(s);
    s.runner.tags = 1;
    expect(certainHit(s, 0).hit).toBe(4);
    t.runner.tags = 0;
    expect(certainHit(t, 0).hit).toBe(0);
  });

  it('the walk\'s credit step: spending under the floor costs the clock\'s step; with no known card it costs the slide only', () => {
    const s = board(3, 8);
    s.runner.clicks = 0;
    const slide = (n: number) => creditSlide(s.runner.credits, creditNeed(s, 'runner', 'runner')) - creditSlide(s.runner.credits - n, creditNeed(s, 'runner', 'runner'));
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
    const slide = creditSlide(9, creditNeed(s, 'runner', 'runner')) - creditSlide(9 - spend, creditNeed(s, 'runner', 'runner'));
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
    expect(certainHit(s, 0).hit).toBe(2);
    expect(flatlineOdds(s, 1, true)).toBe(1);
  });

  it('an unrezzed Reaper Function the Runner knows counts while the Corp can pay its 3 to rez (5.6.1b), not at 2 credits', () => {
    const s = board(1, 0);
    const id = installCorpForTest(s, REAPER, 'remote1', false);
    s.corp.servers.remote1.root.find(c => c.instanceId === id)!.runnerKnows = true;
    const t = structuredClone(s);
    s.corp.credits = 3;
    expect(certainHit(s, 0).hit).toBe(2);
    t.corp.credits = 2;
    expect(certainHit(t, 0).hit).toBe(0);
  });

  it('a turn-begin hit and a known Measured Response add up (red team 3)', () => {
    const s = board(5, 0);
    installCorpForTest(s, REAPER, 'remote1', true);
    knownInHq(s, MR);
    s.runner.clicks = 0;
    expect(certainHit(s, 0).hit).toBe(6);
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

describe('R-322: "a successful run during their last turn" is read from this turn\'s runs on the Runner\'s turn', () => {
  const COMPLETE_IMAGE = '26045';

  it('game 8 shape: Measured Response sure in HQ, grip 3, 1 credit: no hit until a run lands this turn', () => {
    const at = (ran: boolean, known: boolean) => {
      const b = board(3, 1, ran);
      // A small hit that can come from HQ, for the bare odds: Clearinghouse's can't on the turn ahead (answers.ts turnStartDamage)
      b.corp.rd.find(c => c.cardCode === CLEARINGHOUSE)!.cardCode = ANGELIQUE;
      if (known) knownInHq(b, MR);
      b.runner.clicks = 0;
      return b;
    };
    const s = at(false, true);
    expect(ownTurnDamage(s, MR)).toBe(0);
    expect(certainHit(s, 1).hit).toBe(0);
    const bare = at(false, false);
    const bareOdds = flatlineOdds(bare, lifeGrip(bare), true);
    expect(bareOdds).toBeGreaterThan(0);
    expect(flatlineOdds(s, lifeGrip(s), true)).toBeLessThan(2 * bareOdds);
    expect(flatlineOdds(s, lifeGrip(s), true)).toBeLessThan(0.05);
    const t = at(true, true);
    expect(certainHit(t, 1).hit).toBe(4);
    expect(flatlineOdds(t, lifeGrip(t), true)).toBe(1);
  });

  it('a run made this turn that did not land opens nothing', () => {
    const s = board(3, 1, false);
    knownInHq(s, MR);
    s.runsThisTurn = [{ server: 'rd', successful: false }];
    expect(certainHit(s, 1).hit).toBe(0);
  });

  it('the walk\'s line price: a line that lands carries the step (damageMark on the landed board), one that does not, none', () => {
    const s = board(4, 1, false);
    knownInHq(s, MR);
    s.runner.clicks = 0;
    const missed = inDecision(s, 'runner', () => damageMark(s, 1, 0));
    const landed = inDecision(s, 'runner', () => damageMark(s, 1, 0, 0, 'rd'));
    expect(landed).toBeGreaterThan(missed + 0.3 * flatlineWorth(s));
    // The landing itself: the gate's step on a line that lands, none on one that doesn't or once a run has landed
    const g3 = board(3, 1, false);
    knownInHq(g3, MR);
    g3.runner.clicks = 0;
    expect(inDecision(g3, 'runner', () => openedStep(g3, 0, 'rd'))).toBeGreaterThan(0.3 * flatlineWorth(g3));
    expect(openedStep(g3, 0)).toBe(0);
    const t = structuredClone(g3);
    t.runsThisTurn = [{ server: 'hq', successful: true }];
    expect(openedStep(t, 0, 'rd')).toBe(0);
  });

  it('the Corp\'s turn reads the last turn\'s runs (unchanged)', () => {
    const s = board(3, 1, false);
    knownInHq(s, MR);
    s.activePlayer = 'corp';
    expect(ownTurnDamage(s, MR)).toBe(0);
    s.runnerLastTurnRuns = [{ server: 'hq', successful: true }];
    expect(ownTurnDamage(s, MR)).toBe(4);
  });

  it('Complete Image (the same gate, and the Runner on 3+ points): 1 net damage only with both', () => {
    const s = board(3, 1, false);
    expect(ownTurnDamage(s, COMPLETE_IMAGE)).toBe(0);
    s.runsThisTurn = [{ server: 'hq', successful: true }];
    expect(ownTurnDamage(s, COMPLETE_IMAGE)).toBe(1);
    s.runner.score = 2;
    expect(ownTurnDamage(s, COMPLETE_IMAGE)).toBe(0);
  });

  it('played forward (game 8 shape): grip 3, 1 credit, Measured Response sure, R&D open: the Runner does not open it', { timeout: 60_000 }, () => {
    const s = board(3, 1, false);
    knownInHq(s, MR);
    s.corp.servers.rd.ice = [];
    s.runner.stack = []; // no draw-back: a landed run leaves grip 3 under the 4 meat
    const after = play(s);
    expect(after.winner).not.toBe('corp');
  });
});
