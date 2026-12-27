import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameAction, GameState, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { beginCorpTurn } from '../src/core/engine/actions/turn';
import { SIMPLE, SimpleCorpAI, engineOverrides } from '../src/ai/simpleCorp';
import { deckPlan } from '../src/ai/corp/deckPlan';
import { enginePlay } from '../src/ai/corp/enginePlan';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

// The AU Co. engine plan (Jeff: "put the plan on beta"): a deck with SIMPLE.engineCopies (5) copies of engine cards that damages on the
// Corp's own turn puts its engine cards behind ice.
const BLADDERWORT = '33041'; // turn-start asset, damage on the Corp's turn
const PHAT = '35051'; // discard-phase asset, damage on the Corp's turn
const COHORT = '34108'; // turn-start asset, no damage
const REAPER = '33107'; // asset with a paid damage ability, no turn trigger
const ICE = '34044'; // Tatu-Bola, rez 2
const HEDGE = '30075';
const AGENDA = '33040'; // Regenesis
const ORBITAL = '30068'; // Orbital Superiority, 4 to advance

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
/** An engine deck (three Bladderwort and three Phật in R&D besides `rd`) in its action phase. */
const ENGINE = [BLADDERWORT, BLADDERWORT, BLADDERWORT, PHAT, PHAT, PHAT];
const engineDeck = (hq: string[], rd: string[] = []) => deck(hq, [...ENGINE, ...rd, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE]);
const credit: GameAction = { type: 'GAIN_CREDIT', player: 'corp' };
/** The engine deck trait, through the one reader of the plan traits. */
const copies = () => ({ engine: SIMPLE.engineCopies, wide: SIMPLE.wideCopies });
const engineDamageDeck = (s: GameState) => deckPlan(s, copies()) === 'engine';

describe('the engine deck trait counts damage engine cards in the starting decklist (engineDamageDeck)', () => {
  it('6 copies combined across the cards (the published AU Co. lists) switch it on, 3 of one kind do not', () => {
    expect(engineDamageDeck(deck([PHAT], [BLADDERWORT, BLADDERWORT, BLADDERWORT, PHAT, PHAT, HEDGE]))).toBe(true);
    expect(engineDamageDeck(deck([PHAT], [PHAT, PHAT, HEDGE]))).toBe(false);
    expect(engineDamageDeck(deck([], [BLADDERWORT, BLADDERWORT, BLADDERWORT, HEDGE]))).toBe(false);
  });
  it('a turn-start asset with no damage (Cohort) or a paid damage asset with no turn trigger (Reaper Function) does not count', () => {
    expect(engineDamageDeck(deck([], [COHORT, COHORT, COHORT, HEDGE]))).toBe(false);
    expect(engineDamageDeck(deck([], [REAPER, REAPER, REAPER, HEDGE]))).toBe(false);
  });
});

describe("a deck's one plan (deckPlan)", () => {
  const FLOOD = '36053'; // Flood the Market: the wide plan's scoring card
  const THREE_POINTS = '30069'; // Send a Message: three scores win
  it('a deck with both plan traits plays the first in order, the engine plan', () => {
    const wide = [FLOOD, FLOOD, FLOOD, THREE_POINTS, THREE_POINTS, THREE_POINTS];
    expect(deckPlan(deck([], wide), copies())).toBe('wide');
    expect(deckPlan(deck([], [...ENGINE, ...wide]), copies())).toBe('engine');
    expect(deckPlan(deck([], [HEDGE, HEDGE, HEDGE]), copies())).toBe('none');
  });
});

describe("the engine play's rules over today's pick (enginePlay)", () => {
  it('rez window: a discard-phase engine card is rezzed when the turn\'s clicks are spent, not before', () => {
    const s = engineDeck([HEDGE]);
    installIceForTest(s, ICE, 'remote-1', true);
    const id = installCorpForTest(s, PHAT, 'remote-1', false);
    const end = { type: 'END_TURN', player: 'corp' } as GameAction;
    s.corp.clicks = 0;
    expect(enginePlay(s, end)).toMatchObject({ type: 'REZ_CARD', cardInstanceId: id });
    s.corp.clicks = 2;
    expect(enginePlay(s, end)).toBeUndefined();
  });
  it('Archives guard: an agenda facedown in an Archives with no ice gets ice in place of a credit', () => {
    const s = engineDeck([ICE, HEDGE]);
    s.corp.archives.faceDown = [createCardInstance(s, AGENDA)];
    expect(enginePlay(s, credit)).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: s.corp.hq[0].instanceId, targetServerId: 'archives' });
  });
  it('engine home: an engine card goes behind ice in the open iced remote in place of a credit', () => {
    const s = engineDeck([PHAT, HEDGE]);
    installIceForTest(s, ICE, 'remote-1', false);
    expect(enginePlay(s, credit)).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: s.corp.hq[0].instanceId, targetServerId: 'remote-1' });
  });
  it('new iced remote: with no open iced remote, ice on a new remote comes first', () => {
    const s = engineDeck([PHAT, ICE]);
    expect(enginePlay(s, credit)).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: s.corp.hq[1].instanceId, asNewRemote: true });
  });
  it('a second copy of the unique Phật waits: Bladderwort takes the open remote, and alone it opens none', () => {
    const s = engineDeck([PHAT, BLADDERWORT, ICE]);
    installIceForTest(s, ICE, 'remote-1', true);
    installCorpForTest(s, PHAT, 'remote-1', true);
    installIceForTest(s, ICE, 'remote-2', true);
    installCorpForTest(s, BLADDERWORT, 'remote-2', true);
    installIceForTest(s, ICE, 'remote-3', true);
    expect(enginePlay(s, credit)).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: s.corp.hq[1].instanceId, targetServerId: 'remote-3' });
    // Phật alone in HQ beside the ice, one engine card out: a draw for the next engine card, no ice on a new remote
    const alone = engineDeck([PHAT, ICE]);
    installIceForTest(alone, ICE, 'remote-1', true);
    installCorpForTest(alone, PHAT, 'remote-1', true);
    expect(enginePlay(alone, credit)).toMatchObject({ type: 'DRAW_CARD' });
  });
  it('dig: with no engine card in HQ, a draw in place of a credit only with 5 credits or more', () => {
    const s = engineDeck([HEDGE]);
    expect(enginePlay(s, credit)).toMatchObject({ type: 'DRAW_CARD' });
    s.corp.credits = 4;
    expect(enginePlay(s, credit)).toBeUndefined();
  });
  it("today's operation, advance, agenda install or score stands", () => {
    const s = engineDeck([PHAT, ICE]);
    for (const type of ['PLAY_OPERATION_OR_EVENT', 'ADVANCE_CARD', 'SCORE_AGENDA']) expect(enginePlay(s, { type, player: 'corp', cardInstanceId: 'x' } as GameAction)).toBeUndefined();
  });
});

describe('where the engine play may stand (engineOverrides) and the agent', () => {
  const pick = (s: GameState, playout = false) => new SimpleCorpAI({ search: false, playout }).chooseAction(structuredClone(s));
  /** The board where today's Corp takes a credit and the engine play puts Phật behind the open iced remote. */
  const board = (rd: string[]) => {
    const s = deck([PHAT, HEDGE], [...rd, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE]);
    s.corp.credits = 2;
    installIceForTest(s, ICE, 'remote-1', false);
    return s;
  };
  const engine = () => board([BLADDERWORT, BLADDERWORT, BLADDERWORT, PHAT, PHAT]);
  it("an engine deck's agent puts the engine card behind the open iced remote", () => {
    const s = engine();
    expect(engineOverrides(s, s, false)).toBe(true);
    expect(pick(s)).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: s.corp.hq[0].instanceId, targetServerId: 'remote-1' });
  });
  it("a deck without the trait keeps today's pick on the same board", () => {
    const s = board([BLADDERWORT, HEDGE, HEDGE]);
    expect(engineOverrides(s, s, false)).toBe(false);
    expect(pick(s)).toMatchObject({ type: 'GAIN_CREDIT' });
  });
  it("a look-ahead's playout plays today's Corp", () => {
    const s = engine();
    expect(engineOverrides(s, s, true)).toBe(false);
    expect(pick(s, true)).toMatchObject({ type: 'GAIN_CREDIT' });
  });
  it('a pick that starts a win this turn stands: the kill\'s rez at the turn start, not the engine card\'s', () => {
    // Rule 5.6.1: non-ice cards are rezzed in the window before the turn begins. With 3 credits and one card in the grip,
    // Reaper Function's rez is the kill (2 net damage as the turn begins); Bladderwort's rez first would leave 2 credits
    const s = deck([HEDGE], [BLADDERWORT, BLADDERWORT, PHAT, PHAT, PHAT, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE]);
    installIceForTest(s, ICE, 'remote-1', true);
    installCorpForTest(s, BLADDERWORT, 'remote-1', false);
    const reaper = installCorpForTest(s, REAPER, 'remote-2', false);
    beginCorpTurn(s);
    s.corp.credits = 3;
    s.runner.grip = s.runner.grip.slice(0, 1);
    expect(engineOverrides(s, s, false)).toBe(true);
    expect(new SimpleCorpAI().chooseAction(structuredClone(s))).toMatchObject({ type: 'REZ_CARD', cardInstanceId: reaper });
  });
  /** Orbital Superiority one counter short of its score in remote-2, Phật in HQ, an open iced remote for it. */
  const scoring = (counters: number) => {
    const s = engine();
    const id = installCorpForTest(s, ORBITAL, 'remote-2', false);
    s.corp.servers['remote-2'].root[0].advancementCounters = counters;
    return { s, id };
  };
  it('a line that scores this turn stands from its first click, a credit for the last advance (rule 1.17.3a)', () => {
    const { s, id } = scoring(3);
    s.corp.credits = 0;
    s.corp.clicks = 2;
    for (const search of [false, true]) {
      const ai = new SimpleCorpAI({ search });
      let now = structuredClone(s);
      for (const move of [{ type: 'GAIN_CREDIT' }, { type: 'ADVANCE_CARD', cardInstanceId: id }, { type: 'SCORE_AGENDA', cardInstanceId: id }]) {
        const a = ai.chooseAction(now);
        expect(a).toMatchObject(move);
        now = executeAction(now, a);
      }
    }
  });
  it('with the clicks spent, Phật is rezzed before a score that is ready, so the score sets it off', () => {
    const { s, id } = scoring(4);
    const phat = installCorpForTest(s, PHAT, 'remote-1', false);
    s.corp.clicks = 0;
    s.corp.credits = 6;
    const ai = new SimpleCorpAI({ search: false });
    const rez = ai.chooseAction(structuredClone(s));
    expect(rez).toMatchObject({ type: 'REZ_CARD', cardInstanceId: phat });
    expect(ai.chooseAction(executeAction(structuredClone(s), rez))).toMatchObject({ type: 'SCORE_AGENDA', cardInstanceId: id });
  });
  it('never in a prompt or a run', () => {
    const s = engine();
    expect(engineOverrides(s, { ...s, pendingPrompts: [{ kind: 'choice', side: 'corp' }] } as unknown as GameState, false)).toBe(false);
    expect(engineOverrides(s, { ...s, activeRun: { server: 'remote-1' } } as unknown as GameState, false)).toBe(false);
  });
});
