import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, findCardAnywhere } from '../src/core';
import { SIMPLE, SimpleCorpAI } from '../src/ai/simpleCorp';
import { deckGameSetup } from '../src/data/decks';
import { installCorpForTest, installIceForTest } from './helpers';

// With an agenda in HQ, no ice on HQ and none in hand, the look-ahead also weighs every draw while a click is left after it
// (Jeff's game #154, turn 1: three agendas in an open HQ, two money clicks, and the ice drawn last thrown away).
const offered: GameAction[][] = [];
vi.mock('../src/ai/turnPlanner', async original => {
  const real = await original<typeof import('../src/ai/turnPlanner')>();
  return {
    ...real,
    planTurn: (...args: Parameters<typeof real.planTurn>) => {
      offered.push(args[2].map(r => r.action));
      return args[2][0].action;
    },
  };
});

/** The board of Jeff's game #154 at the Corp's first click of turn 1. */
function board(): GameState {
  const r = JSON.parse(readFileSync('tests/fixtures/human-games/report-154.json', 'utf8'));
  let s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
  s = { ...s, stops: r.startStops };
  for (const m of r.moves) {
    if (s.activePlayer === 'corp' && s.corp.clicks === 3 && !s.turnStep && !s.pendingPrompts.length) return structuredClone(s);
    s = executeAction(s, m);
  }
  throw new Error('no Corp turn');
}
/** What the look-ahead was given at this board, by name; empty when it was not asked. */
function options(s: GameState): string[] {
  offered.length = 0;
  new SimpleCorpAI().chooseAction(s);
  return (offered[0] ?? []).map(a => ('cardInstanceId' in a && a.cardInstanceId ? cardDef(findCardAnywhere(s, a.cardInstanceId)!).title : a.type));
}
const isIce = (c: { cardCode: string }) => cardDef(c as never).type_code === 'ice';
const isAgenda = (c: { cardCode: string }) => cardDef(c as never).type_code === 'agenda';

describe('a draw among the options while HQ is open with an agenda in it', () => {
  let s: GameState;
  beforeEach(() => {
    s = board();
  });
  it("Jeff's #154, turn 1: the draw click and the draw operation join the rules' pick, which stays first", () => {
    expect(s.corp.hq.filter(isAgenda).length).toBeGreaterThan(0);
    const all = options(s);
    expect(all).toContain('DRAW_CARD');
    expect(all).toContain('Predictive Planogram');
    expect(all[0]).not.toBe('DRAW_CARD');
    expect(new Set(offered[0].map(a => JSON.stringify(a))).size).toBe(offered[0].length);
  });
  it('one draw click, not two, when the rules offer it already', () => {
    s.corp.hq = s.corp.hq.filter(isAgenda).slice(0, 1);
    expect(options(s).filter(a => a === 'DRAW_CARD')).toHaveLength(1);
  });
  it('not with ice in hand', () => {
    const i = s.corp.rd.findIndex(isIce);
    s.corp.hq.push(...s.corp.rd.splice(i, 1));
    expect(options(s)).not.toContain('DRAW_CARD');
  });
  it('not with ice on HQ', () => {
    installIceForTest(s, s.corp.rd.find(isIce)!.cardCode, 'hq', false);
    expect(options(s)).not.toContain('DRAW_CARD');
  });
  it('not without an agenda in HQ', () => {
    const plain = s.corp.rd.filter(c => !isAgenda(c) && !isIce(c));
    s.corp.hq = [...s.corp.hq.filter(c => !isAgenda(c)), ...plain.slice(0, 3)];
    expect(options(s)).not.toContain('DRAW_CARD');
  });
  it('not on the last click: nothing drawn could be installed', () => {
    s.corp.clicks = 1;
    expect(options(s)).not.toContain('DRAW_CARD');
  });
  it('not with R&D at the limit the other draws keep', () => {
    s.corp.rd = s.corp.rd.slice(0, SIMPLE.jamRdCards);
    expect(options(s)).not.toContain('DRAW_CARD');
  });
  it('not over a line that scores this turn', () => {
    const agenda = s.corp.rd.find(isAgenda)!;
    const id = installCorpForTest(s, agenda.cardCode, 'remote-1');
    const card = s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!;
    card.advancementCounters = (cardDef(card).advancement_cost ?? 0) - 1;
    s.corp.credits = 10;
    const pick = new SimpleCorpAI().chooseAction(structuredClone(s));
    expect(pick).toMatchObject({ type: 'ADVANCE_CARD', cardInstanceId: id });
    expect(options(s)).not.toContain('DRAW_CARD');
  });
  it('the rules alone (a playout, the agent without its look-ahead) pick as they did', () => {
    const pick = new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));
    expect(pick.type).not.toBe('DRAW_CARD');
    expect(new SimpleCorpAI({ playout: true }).rankMain(structuredClone(s))).toHaveLength(1);
  });
});
