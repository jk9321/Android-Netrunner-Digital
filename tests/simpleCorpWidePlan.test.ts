import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef, createInitialGameState, executeAction, getLegalActions } from '../src/core';
import { PLAN_STEPS, SIMPLE, SimpleCorpAI, widePlanDeck } from '../src/ai/simpleCorp';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { cont, installCorpForTest, installIceForTest, installProgramForTest, play, run, scoreForTest, useAbility } from './helpers';
import { ALL_CARDS } from '../src/core/cards';

// The wide plan (netrunner-ai/approach-rethink-1223/wide-plan brief): a deck plays PLAN_STEPS when its starting decklist holds both plan facts,
// a scoring card that places counters for each full remote (Flood the Market; Precision Design's take-back counts as 3
// copies) and agendas that win in three scores.
const pool = STANDARD_POOL_DECKS.filter(d => !STANDARD_HELD_BACK.includes(d.id));
const named = (start: string) => pool.find(d => d.name.startsWith(start))!;
const runner = pool.find(d => d.side === 'runner')!;

/** `corp` against an open Runner after both keep, at the start of the Corp's first action phase. */
function game(corp: string): GameState {
  let s = createInitialGameState(deckGameSetup(1, named(corp), runner));
  while (s.pendingPrompts.length > 0) {
    const p = s.pendingPrompts[0];
    s = executeAction(s, { type: 'RESOLVE_PROMPT', player: p.side, promptId: p.id, choice: { kind: 'mulligan', mulligan: false } });
  }
  if (s.turnStep?.kind === 'corp_turn_start') s = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'START_TURN')!);
  return s;
}

describe('the wide plan trait reads both facts in the starting decklist (widePlanDeck)', () => {
  it('High Speed Rail and butts in seats play the plan; decks without both facts do not', () => {
    expect(widePlanDeck(game('High Speed Rail'))).toBe(true);
    expect(widePlanDeck(game('butts in seats'))).toBe(true);
    expect(widePlanDeck(game('Still no targets'))).toBe(false);
    expect(widePlanDeck(game('Flower in a Hurricane'))).toBe(false);
  });
});

describe('the wide plan steps', () => {
  let steps: string[] = [];
  beforeEach(() => {
    steps = SIMPLE.planSteps;
  });
  afterEach(() => {
    SIMPLE.planSteps = steps;
  });
  const rules = (s: GameState) => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));
  /** High Speed Rail with exactly `titles` in HQ (taken from its own cards), no remotes, 3 clicks and `credits`. */
  function hsr(titles: string[], credits: number): GameState {
    const s = game('High Speed Rail');
    const all = [...s.corp.hq, ...s.corp.rd];
    const take = (t: string): CardInstance => {
      const i = all.findIndex(c => cardDef(c).title === t);
      expect(i).toBeGreaterThanOrEqual(0);
      return all.splice(i, 1)[0];
    };
    s.corp.hq = titles.map(take);
    s.corp.rd = all;
    for (const id of Object.keys(s.corp.servers)) if (s.corp.servers[id].isRemote) delete s.corp.servers[id];
    s.corp.credits = credits;
    s.corp.clicks = 3;
    return s;
  }
  it('PLAN_STEPS is the default plan order', () => {
    expect(SIMPLE.planSteps).toEqual(PLAN_STEPS);
  });
  it('step 2: with no remote standing, ice opens a new remote (firstIce)', () => {
    SIMPLE.planSteps = ['firstIce', 'money'];
    expect(rules(hsr(['Drafter'], 5))).toMatchObject({ type: 'INSTALL_CARD', asNewRemote: true });
  });
  it('step 3b: Top-Down Solutions before a credit click only while the money left rezzes the ice in front of an agenda', () => {
    SIMPLE.planSteps = ['drawInstall', 'money'];
    const board = (credits: number) => {
      const s = hsr(['Top-Down Solutions', 'Drafter', 'Wage Workers'], credits);
      const agenda = s.corp.rd.find(c => cardDef(c).type_code === 'agenda')!;
      installCorpForTest(s, agenda.cardCode, 'remote-1', false);
      installIceForTest(s, s.corp.hq[1].cardCode, 'remote-1', false);
      return s;
    };
    const play = cardDef(hsr(['Top-Down Solutions'], 0).corp.hq[0]).cost ?? 0;
    const rez = cardDef(hsr(['Drafter'], 0).corp.hq[0]).cost ?? 0;
    expect(rules(board(play + rez))).toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT' });
    expect(rules(board(play + rez - 1))).toMatchObject({ type: 'GAIN_CREDIT' });
  });
  describe('planHqEarly: HQ\'s first ice before any hit while an agenda waits there, from ice that stops the rig now', () => {
    afterEach(() => {
      SIMPLE.planHqEarly = false;
    });
    const toHq = (a: unknown) => (a as { type: string; targetServerId?: string }).type === 'INSTALL_CARD' && (a as { targetServerId?: string }).targetServerId === 'hq';
    const code = (title: string) => ALL_CARDS.find(c => c.title === title)!.code;
    /** HSR with `titles` in HQ (an agenda added when `agenda`), no HQ hit last turn, threat then a credit click. */
    function bare(titles: string[], credits: number, agenda = true): GameState {
      SIMPLE.planSteps = ['threat', 'money'];
      const s = hsr(titles, credits);
      if (agenda) {
        const i = s.corp.rd.findIndex(c => cardDef(c).type_code === 'agenda');
        s.corp.hq.push(...s.corp.rd.splice(i, 1));
      }
      s.runnerLastTurnRuns = [];
      return s;
    }
    it('ices HQ with an agenda there and ice the rig cannot get through', () => {
      SIMPLE.planHqEarly = true;
      expect(toHq(rules(bare(['Scatter Field'], 10)))).toBe(true);
    });
    it('off, or with no agenda in HQ, or when the ice cannot be rezzed: no HQ ice', () => {
      expect(toHq(rules(bare(['Scatter Field'], 10)))).toBe(false);
      SIMPLE.planHqEarly = true;
      expect(toHq(rules(bare(['Scatter Field'], 10, false)))).toBe(false);
      expect(toHq(rules(bare(['Scatter Field'], 0)))).toBe(false);
    });
    it('only ice the rig breaks (a tax): no HQ ice', () => {
      SIMPLE.planHqEarly = true;
      const s = bare(['Scatter Field'], 10);
      installProgramForTest(s, code('Buzzsaw'));
      s.runner.credits = 15;
      expect(toHq(rules(s))).toBe(false);
    });
  });
  it('planThinRd: at the draw step\'s R&D count, Top-Down Solutions (it draws) waits for a credit click', () => {
    SIMPLE.planSteps = ['drawInstall', 'money'];
    const board = (rd: number) => {
      const s = hsr(['Top-Down Solutions', 'Drafter', 'Wage Workers'], 20);
      const agenda = s.corp.rd.find(c => cardDef(c).type_code === 'agenda')!;
      installCorpForTest(s, agenda.cardCode, 'remote-1', false);
      installIceForTest(s, s.corp.hq[1].cardCode, 'remote-1', false);
      s.corp.rd = s.corp.rd.slice(0, rd);
      return s;
    };
    try {
      expect(rules(board(SIMPLE.jamRdCards))).toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT' });
      SIMPLE.planThinRd = true;
      expect(rules(board(SIMPLE.jamRdCards))).toMatchObject({ type: 'GAIN_CREDIT' });
      expect(rules(board(SIMPLE.jamRdCards + 1))).toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT' });
    } finally {
      SIMPLE.planThinRd = false;
    }
  });
});

// The take-back from Archives brings the scoring card back when HQ holds none; a question that shuffles the chosen cards
// into R&D (Spin Doctor) is no take-back and gets the usual answer.
describe('planTakeBack', () => {
  const rules = (s: GameState) => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));
  /** High Speed Rail with no Flood the Market in HQ, and one in Archives beside two cards the usual pick prefers. */
  function board(): { s: GameState; flood: CardInstance } {
    const s = game('High Speed Rail');
    const isFlood = (c: CardInstance) => cardDef(c).title === 'Flood the Market';
    s.corp.rd.push(...s.corp.hq.filter(isFlood));
    s.corp.hq = s.corp.hq.filter(c => !isFlood(c));
    const flood = s.corp.rd.find(isFlood)!;
    // the cards the usual pick took back in the traced games (Humanoid Resources, Predictive Planogram)
    const others = ['Humanoid Resources', 'Predictive Planogram'].map(t => s.corp.rd.find(c => cardDef(c).title === t)!);
    s.corp.rd = s.corp.rd.filter(c => c !== flood && !others.includes(c));
    s.corp.archives.faceUp.push(...others, flood);
    s.corp.credits = 20;
    return { s, flood };
  }
  const code = (s: GameState, title: string) => [...s.corp.rd, ...s.corp.hq].find(c => cardDef(c).title === title)!.cardCode;
  const takes = (a: unknown, id: string) => expect(a).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'effect_cards', cardInstanceIds: [id] } });
  it("Precision Design's take-back on a score takes Flood the Market", () => {
    const { s, flood } = board();
    const agenda = s.corp.rd.find(c => cardDef(c).type_code === 'agenda')!;
    takes(rules(scoreForTest(s, agenda.cardCode)), flood.instanceId);
  });
  it("Corporate Hospitality's take-back takes Flood the Market", () => {
    const { s, flood } = board();
    const hosp = s.corp.rd.find(c => cardDef(c).title === 'Corporate Hospitality')!;
    s.corp.rd = s.corp.rd.filter(c => c !== hosp);
    s.corp.hq.push(hosp);
    takes(rules(play(s, 'corp', hosp.instanceId)), flood.instanceId);
  });
  it("Drafter's take-back takes Flood the Market", () => {
    const { s, flood } = board();
    installIceForTest(s, code(s, 'Drafter'), 'hq');
    const after = cont(cont(run(s, 'hq')));
    expect(after.pendingPrompts[0]).toMatchObject({ kind: 'effect_cards', source: { step: 'hq' } });
    takes(rules(after), flood.instanceId);
  });
  it("Spin Doctor's shuffle gets the usual answer, not the take-back's", () => {
    const { s, flood } = board();
    const id = installCorpForTest(s, code(s, 'Spin Doctor'), 'remote-1', true);
    const asked = useAbility(s, 'corp', id);
    expect(asked.pendingPrompts[0]).toMatchObject({ kind: 'effect_cards', source: { shuffle: { to: 'rd' } } });
    expect(rules(asked)).not.toMatchObject({ choice: { cardInstanceIds: [flood.instanceId] } });
  });
});

// HQ's first ice after an HQ hit goes down only when the Corp can rez it now.
describe('HQ first ice only when rezzable', () => {
  /** High Speed Rail after a successful HQ run, with `credits` and only costly ice in HQ. */
  function hit(credits: number): GameState {
    const s = game('High Speed Rail');
    s.runnerLastTurnRuns = [{ server: 'hq', successful: true }];
    s.corp.credits = credits;
    const ice = [...s.corp.hq, ...s.corp.rd].filter(c => cardDef(c).type_code === 'ice' && (cardDef(c).cost ?? 0) >= 4);
    const other = s.corp.hq.filter(c => cardDef(c).type_code === 'ice');
    s.corp.rd.push(...other);
    s.corp.hq = s.corp.hq.filter(c => cardDef(c).type_code !== 'ice');
    s.corp.rd = s.corp.rd.filter(c => c !== ice[0]);
    s.corp.hq.push(ice[0]);
    return s;
  }
  const toHq = (a: unknown) => (a as { type: string; targetServerId?: string }).type === 'INSTALL_CARD' && (a as { targetServerId?: string }).targetServerId === 'hq';
  const pick = (s: GameState) => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));
  it('no HQ ice while it cannot be rezzed', () => {
    expect(toHq(pick(hit(0)))).toBe(false);
  });
  it('the ice goes on HQ once the Corp can rez it', () => {
    expect(toHq(pick(hit(12)))).toBe(true);
  });
});
