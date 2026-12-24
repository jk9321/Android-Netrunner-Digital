import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef, createInitialGameState, executeAction, getLegalActions } from '../src/core';
import { PLAN_STEPS, SIMPLE, SimpleCorpAI, widePlanDeck } from '../src/ai/simpleCorp';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { installCorpForTest, installIceForTest } from './helpers';

// The wide plan (wide-plan brief, Jeff's go 12-24): a deck plays PLAN_STEPS when its starting decklist holds both plan facts,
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
  it('the switch off turns it off for every deck', () => {
    SIMPLE.widePlan = false;
    try {
      expect(widePlanDeck(game('High Speed Rail'))).toBe(false);
    } finally {
      SIMPLE.widePlan = true;
    }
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
});
