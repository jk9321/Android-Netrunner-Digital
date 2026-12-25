import { afterEach, describe, expect, it } from 'vitest';
import { GameAction, GameState, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { SIMPLE, SimpleCorpAI, enginePlay, engineDamageDeck } from '../src/ai/simpleCorp';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

// The AU Co. engine plan (Jeff 12-25: "put the plan on beta"; the frozen script's rules, scripts/au-co-plan/built.ts):
// a deck with 3+ copies of an engine card that damages on the Corp's own turn puts its engine cards behind ice.
const BLADDERWORT = '33041'; // turn-start asset, damage on the Corp's turn
const PHAT = '35051'; // discard-phase asset, damage on the Corp's turn
const COHORT = '34108'; // turn-start asset, no damage
const REAPER = '33107'; // asset with a paid damage ability, no turn trigger
const ICE = '34044'; // Tatu-Bola, rez 2
const HEDGE = '30075';

function deck(hq: string[], rd: string[]): GameState {
  let s = newGame();
  s.corp.hq = hq.map(code => createCardInstance(s, code));
  s.corp.rd = rd.map(code => createCardInstance(s, code));
  for (const id of Object.keys(s.corp.servers)) if (s.corp.servers[id].isRemote) delete s.corp.servers[id];
  if (s.turnStep?.kind === 'corp_turn_start') s = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'START_TURN')!);
  s.corp.clicks = 3;
  s.corp.credits = 6;
  return s;
}
/** An engine deck (three Bladderwort in R&D besides `rd`) in its action phase. */
const engineDeck = (hq: string[], rd: string[] = []) => deck(hq, [BLADDERWORT, BLADDERWORT, BLADDERWORT, ...rd, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE]);
const credit: GameAction = { type: 'GAIN_CREDIT', player: 'corp' };

describe('the engine deck trait counts damage engine cards in the starting decklist (engineDamageDeck)', () => {
  it('3 copies combined across the cards switch it on, 2 do not', () => {
    expect(engineDamageDeck(deck([PHAT], [BLADDERWORT, BLADDERWORT, HEDGE]))).toBe(true);
    expect(engineDamageDeck(deck([PHAT], [BLADDERWORT, HEDGE, HEDGE]))).toBe(false);
  });
  it('a turn-start asset with no damage (Cohort) or a paid damage asset with no turn trigger (Reaper Function) does not count', () => {
    expect(engineDamageDeck(deck([], [COHORT, COHORT, COHORT, HEDGE]))).toBe(false);
    expect(engineDamageDeck(deck([], [REAPER, REAPER, REAPER, HEDGE]))).toBe(false);
  });
});

describe('the engine play over today\'s pick (enginePlay)', () => {
  it('an engine card goes behind ice in the open iced remote in place of a credit', () => {
    const s = engineDeck([PHAT, HEDGE]);
    installIceForTest(s, ICE, 'remote-1', false);
    expect(enginePlay(s, credit)).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: s.corp.hq[0].instanceId, targetServerId: 'remote-1' });
  });
  it('with no open iced remote, ice on a new remote comes first', () => {
    const s = engineDeck([PHAT, ICE]);
    expect(enginePlay(s, credit)).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: s.corp.hq[1].instanceId, asNewRemote: true });
  });
  it("today's agenda install, advance or operation stands", () => {
    const s = engineDeck([PHAT, ICE]);
    expect(enginePlay(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: 'x' } as GameAction)).toBeUndefined();
    expect(enginePlay(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: 'x' } as GameAction)).toBeUndefined();
  });
  it('with no engine card in HQ it digs in place of a credit only with 5 credits or more', () => {
    const s = engineDeck([HEDGE]);
    expect(enginePlay(s, credit)).toMatchObject({ type: 'DRAW_CARD' });
    s.corp.credits = 4;
    expect(enginePlay(s, credit)).toBeUndefined();
  });
  it('a discard-phase engine card is rezzed when the turn\'s clicks are spent, not before', () => {
    const s = engineDeck([HEDGE]);
    installIceForTest(s, ICE, 'remote-1', true);
    const id = installCorpForTest(s, PHAT, 'remote-1', false);
    s.corp.clicks = 0;
    expect(enginePlay(s, { type: 'END_TURN', player: 'corp' } as GameAction)).toMatchObject({ type: 'REZ_CARD', cardInstanceId: id });
    s.corp.clicks = 2;
    expect(enginePlay(s, { type: 'END_TURN', player: 'corp' } as GameAction)).toBeUndefined();
  });
});

describe('the agent', () => {
  afterEach(() => {
    SIMPLE.enginePlay = true;
  });
  const pick = (s: GameState) => new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));
  it('a deck without the trait plays the same pick with the engine play on or off', () => {
    const s = deck([PHAT, ICE, HEDGE], [BLADDERWORT, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE]);
    const on = pick(s);
    SIMPLE.enginePlay = false;
    expect(pick(s)).toEqual(on);
  });
  it("an engine deck's agent puts the engine card behind the open iced remote where today's Corp takes a credit", () => {
    const s = engineDeck([PHAT, HEDGE]);
    s.corp.credits = 2;
    installIceForTest(s, ICE, 'remote-1', false);
    expect(pick(s)).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: s.corp.hq[0].instanceId, targetServerId: 'remote-1' });
    SIMPLE.enginePlay = false;
    expect(pick(s)).toMatchObject({ type: 'GAIN_CREDIT' });
  });
});
