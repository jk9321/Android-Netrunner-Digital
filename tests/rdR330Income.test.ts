import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, getCardDefinition } from '../src/core';
import '../src/ai';
import { CARDS } from '../src/ai/cards';
import { certainHit, drawBackClicks, flatlineOdds, lifeGrip } from '../src/ai/effectValues';
import { knownIncome, turnPay } from '../src/ai/nextTurnMoney';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

/**
 * The Corp's turn-begin money in the damage clock (nextTurnMoney.ts turnPay, knownIncome; effectValues.ts certainUsesOf).
 * As the Corp's turn begins its "when your turn begins" abilities trigger (5.6.1d), it orders them (9.2.8d) and may
 * decline the optional ones (9.2.8e, 9.6.9). knownIncome 'sure' counts the payments it cannot decline; 'most' counts the
 * optional ones too, the money it surely has if it chooses, which certainHit reads (the cost of a may-payment, a trashed
 * card or a hosted bad publicity, is worth a kill). Step 0 and ruling: netrunner-ai/runner-rework/r-d/r330/.
 */

const SVYATOGOR = '33059';
const VIG = '33052';
const CHARLOTTE = '34107';
const COHORT = '34108';
const IDIOSYNCRESIS = '35061';
const LUANA = '36057';
const DAILY_QUEST = '26048';
const BLADDERWORT = '33041';
const PLAZA = '35062'; // Public Access Plaza: when your turn begins, gain 1 credit
const PALISADE = '30072';
const WALL_TO_WALL = '26122';

const root = (s: GameState, id: string) => Object.values(s.corp.servers).flatMap(v => v.root).find(c => c.instanceId === id)!;

/** The Corp's main phase with no installed card and an empty HQ. */
function corpBoard(): GameState {
  const s = structuredClone(newGame(1));
  s.corp.rd.push(...s.corp.hq.splice(0));
  s.corp.credits = 0;
  return s;
}

/**
 * Game 28 of the R-322 100-game MR count (seed 1028), the Runner's turn 10 decision 107: Svyatogor Excavator rezzed in
 * remote-3 among other installed cards, the Corp on 0 credits and 3 clicks next turn, Measured Response surely in HQ
 * (4 meat unless the Runner pays 8; it costs 3), a successful HQ run made this turn (the gate), the Runner on 0 credits,
 * an empty grip and 4 clicks. The Corp took Svyatogor's 3 and played Measured Response for the flatline.
 */
const game28 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/r330/game28-t10.json', import.meta.url), 'utf8'));

describe('R-330: the clock counts the turn-begin money the Corp may take', () => {
  it("game 28: Svyatogor's 3 is the Corp's to take, so Measured Response is a certain 4 (beta: 0)", () => {
    const s = game28();
    expect(knownIncome(s)).toBe(0);
    expect(knownIncome(s, 'most')).toBe(3);
    expect(certainHit(s, s.runner.credits + drawBackClicks(s)).hit).toBe(4);
    // 4 clicks can draw 4 cards, enough to live through 4 meat (1.7.2b): a read, not a certain flatline
    expect(flatlineOdds(s, lifeGrip(s), true)).toBeLessThan(1);
    // With a click spent the grip it can reach is 3: certain (beta 0.17)
    const t = structuredClone(s);
    t.runner.clicks = 3;
    expect(lifeGrip(t)).toBe(3);
    expect(flatlineOdds(t, lifeGrip(t), true)).toBe(1);
  });

  it('the twin without Svyatogor: no turn-begin money, Measured Response not payable, the clock as before', () => {
    const s = game28();
    s.corp.servers['remote-3'].root = [];
    s.runner.clicks = 3;
    expect(knownIncome(s, 'most')).toBe(0);
    expect(certainHit(s, s.runner.credits + drawBackClicks(s)).hit).toBe(0);
    expect(flatlineOdds(s, lifeGrip(s), true)).toBeLessThan(1);
  });
});

describe('R-330: each may-card pays only when its condition holds, and only to the most read', () => {
  it('Svyatogor Excavator: 3 with another installed card to trash, ice included; 0 alone', () => {
    const s = corpBoard();
    installCorpForTest(s, SVYATOGOR, 'remote-1', true);
    expect(knownIncome(s, 'most')).toBe(0);
    installIceForTest(s, PALISADE, 'hq', true);
    expect(knownIncome(s, 'most')).toBe(3);
    expect(knownIncome(s)).toBe(0);
  });

  it('Charlotte Caçador: 4 for a hosted advancement counter; 0 with none', () => {
    const s = corpBoard();
    const id = installCorpForTest(s, CHARLOTTE, 'remote-1', true);
    expect(knownIncome(s, 'most')).toBe(0);
    root(s, id).advancementCounters = 2;
    expect(knownIncome(s, 'most')).toBe(4);
    expect(knownIncome(s)).toBe(0);
  });

  it('Cohort Guidance Program: 2 for a card trashed from HQ; 0 with HQ empty', () => {
    const s = corpBoard();
    installCorpForTest(s, COHORT, 'remote-1', true);
    expect(knownIncome(s, 'most')).toBe(0);
    s.corp.hq.push(s.corp.rd.shift()!);
    expect(knownIncome(s, 'most')).toBe(2);
    expect(knownIncome(s)).toBe(0);
  });

  it('Idiosyncresis: 3 a hosted advancement counter; 0 with none', () => {
    const s = corpBoard();
    const id = installCorpForTest(s, IDIOSYNCRESIS, 'remote-1', true);
    expect(knownIncome(s, 'most')).toBe(0);
    root(s, id).advancementCounters = 2;
    expect(knownIncome(s, 'most')).toBe(6);
    expect(knownIncome(s)).toBe(0);
  });

  it('Luana Campos: 3 for a bad publicity hosted; 0 with none', () => {
    const s = corpBoard();
    installCorpForTest(s, LUANA, 'remote-1', true);
    s.corp.badPublicity = 0;
    expect(knownIncome(s, 'most')).toBe(0);
    s.corp.badPublicity = 1;
    expect(knownIncome(s, 'most')).toBe(3);
    expect(knownIncome(s)).toBe(0);
  });

  it('Wall to Wall: 1 credit is one of the modes the Corp picks from', () => {
    const s = corpBoard();
    installCorpForTest(s, WALL_TO_WALL, 'remote-1', true);
    expect(knownIncome(s, 'most')).toBe(1);
    expect(knownIncome(s)).toBe(0);
  });

  it('an unrezzed may-card pays nothing', () => {
    const s = corpBoard();
    const id = installCorpForTest(s, IDIOSYNCRESIS, 'remote-1');
    root(s, id).advancementCounters = 2;
    expect(knownIncome(s, 'most')).toBe(0);
  });
});

describe('R-330: the sure payments with a condition', () => {
  it('Ubiquitous Vig: a credit a hosted advancement counter, sure', () => {
    const s = corpBoard();
    const id = installCorpForTest(s, VIG, 'remote-1', true);
    expect(knownIncome(s)).toBe(0);
    root(s, id).advancementCounters = 3;
    expect(knownIncome(s)).toBe(3);
    expect(knownIncome(s, 'most')).toBe(3);
  });

  it("Daily Quest on the Runner's turn: 3 until a successful run on its own server this turn, then 0", () => {
    const s = corpBoard();
    installCorpForTest(s, DAILY_QUEST, 'remote-1', true);
    startRunnerTurn(s);
    s.runsThisTurn = [];
    expect(knownIncome(s)).toBe(3);
    s.runsThisTurn = [{ server: 'remote-1', successful: false }, { server: 'hq', successful: true }];
    expect(knownIncome(s)).toBe(3);
    expect(knownIncome(s, 'most')).toBe(3);
    s.runsThisTurn.push({ server: 'remote-1', successful: true });
    expect(knownIncome(s)).toBe(0);
    expect(knownIncome(s, 'most')).toBe(0);
  });

  it("Daily Quest on the Corp's turn: not sure (the Runner's coming turn can deny it), 3 at the most", () => {
    const s = corpBoard();
    installCorpForTest(s, DAILY_QUEST, 'remote-1', true);
    s.runnerLastTurnRuns = [];
    expect(s.activePlayer).toBe('corp');
    expect(knownIncome(s)).toBe(0);
    expect(knownIncome(s, 'most')).toBe(3);
  });
});

describe('R-330: Bladderwort reads its own credit, not the others (the Corp orders its turn-begin abilities, 9.2.8d)', () => {
  it('3 credits and a Public Access Plaza: Bladderwort can resolve before the Plaza, at 4, and do its net damage', () => {
    const s = corpBoard();
    installCorpForTest(s, BLADDERWORT, 'remote-1', true);
    installCorpForTest(s, PLAZA, 'remote-2', true);
    startRunnerTurn(s);
    s.corp.credits = 3;
    expect(knownIncome(s)).toBe(2);
    const rich = structuredClone(s); // a read freezes the state
    rich.corp.credits = 4;
    expect(certainHit(s, 0).hit).toBe(1);
    expect(certainHit(rich, 0).hit).toBe(0);
  });
});

describe('R-330: the Runner entries are read as before', () => {
  it('every Runner turnIncome is a fixed number; turnPay pays it, a hosted one no more than it holds', () => {
    const s = newGame(1);
    const runner = Object.entries(CARDS).filter(([code, e]) => e.turnIncome && getCardDefinition(code).side_code === 'runner');
    expect(runner.length).toBeGreaterThan(0);
    for (const [code, e] of runner) {
      const pay = e.turnIncome!;
      expect(typeof pay.credits, code).toBe('number');
      expect(pay.may, code).toBeUndefined();
      const card = { ...s.runner.grip[0], cardCode: code, tokens: { credit: 9 } };
      expect(turnPay(s, card), code).toBe(pay.credits);
      card.tokens = { credit: 1 };
      expect(turnPay(s, card), code).toBe(pay.hosted ? 1 : pay.credits);
    }
  });
});
