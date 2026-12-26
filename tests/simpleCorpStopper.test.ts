import { describe, expect, it } from 'vitest';
import { GameState, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { STOPPER_ICE, stopperHome } from '../src/ai/corp/stopperHome';
import { installCorpForTest, installIceForTest, newGame } from './helpers';

// The run-stopper rule (Jeff: "Yes, build it for beta"): an upgrade that ends a run on its own server (Anoetic Void),
// held in HQ with none in play, goes into a remote behind STOPPER_ICE or more ice as the turn's first click; a win or a
// score that turn comes first.
const VOID = '30050'; // Anoetic Void
const ICE = '34044'; // Tatu-Bola
const HEDGE = '30075';
const AGENDA = '30069'; // Send a Message, 5 to advance
const BLADDERWORT = '33041';
const PHAT = '35051';

/** The Corp in its action phase with `hq` in HQ and `rd` as R&D, no remotes. */
function board(hq: string[], rd: string[] = [HEDGE, HEDGE, HEDGE, HEDGE, HEDGE, HEDGE]): GameState {
  let s = newGame();
  s.corp.hq = hq.map(code => createCardInstance(s, code));
  s.corp.rd = rd.map(code => createCardInstance(s, code));
  for (const id of Object.keys(s.corp.servers)) if (s.corp.servers[id].isRemote) delete s.corp.servers[id];
  if (s.turnStep?.kind === 'corp_turn_start') s = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'START_TURN')!);
  s.corp.clicks = 3;
  s.corp.credits = 6;
  return s;
}
const voidId = (s: GameState) => s.corp.hq.find(c => c.cardCode === VOID)!.instanceId;

describe('where the run-stopper upgrade goes (stopperHome)', () => {
  it(`into a remote with ${STOPPER_ICE} or more ice, the most rezzed ice first, then the most ice`, () => {
    const s = board([VOID, HEDGE]);
    installIceForTest(s, ICE, 'remote-1', false);
    installIceForTest(s, ICE, 'remote-1', false);
    installIceForTest(s, ICE, 'remote-1', false);
    installIceForTest(s, ICE, 'remote-2', true);
    installIceForTest(s, ICE, 'remote-2', false);
    expect(stopperHome(s)).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: voidId(s), targetServerId: 'remote-2' });
  });
  it('nowhere with one ice, and never a second one while one is in play', () => {
    const s = board([VOID, HEDGE]);
    installIceForTest(s, ICE, 'remote-1', true);
    expect(stopperHome(s)).toBeUndefined();
    installIceForTest(s, ICE, 'remote-1', true);
    expect(stopperHome(s)).toBeDefined();
    installCorpForTest(s, VOID, 'hq', false);
    expect(stopperHome(s)).toBeUndefined();
  });
});

describe('the agent plays it as the turn\'s first click', () => {
  /** A remote behind two rezzed ice, Anoetic Void in HQ. */
  const iced = (hq: string[] = [VOID, HEDGE], rd?: string[]) => {
    const s = board(hq, rd);
    installIceForTest(s, ICE, 'remote-1', true);
    installIceForTest(s, ICE, 'remote-1', true);
    return s;
  };
  it('first click: Anoetic Void goes behind the ice; once a click is spent, not', () => {
    const s = iced();
    const ai = new SimpleCorpAI({ search: false });
    expect(ai.chooseAction(structuredClone(s))).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: voidId(s), targetServerId: 'remote-1' });
    const later = executeAction(structuredClone(s), { type: 'GAIN_CREDIT', player: 'corp' });
    // Also for an agent that starts mid-turn (a reloaded game), and after a click gained back
    const back = structuredClone(later);
    back.corp.clicks = 3;
    for (const [agent, board] of [[ai, later], [new SimpleCorpAI({ search: false }), later], [ai, back]] as const)
      expect(agent.chooseAction(structuredClone(board))).not.toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: voidId(s) });
  });
  it('a score this turn comes first', () => {
    const s = iced();
    const agenda = installCorpForTest(s, AGENDA, 'remote-2', false);
    s.corp.servers['remote-2'].root[0].advancementCounters = 5;
    expect(new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s))).toMatchObject({ type: 'SCORE_AGENDA', cardInstanceId: agenda });
  });
  it("a look-ahead's playout plays today's Corp", () => {
    const s = iced();
    expect(new SimpleCorpAI({ search: false, playout: true }).chooseAction(structuredClone(s))).not.toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: voidId(s) });
  });
  it('a wide deck holding it plays it first: it is a reflex ahead of the wide plan\'s steps', () => {
    const FLOOD = '36053'; // Flood the Market
    const s = iced([VOID, HEDGE], [FLOOD, FLOOD, FLOOD, AGENDA, AGENDA, AGENDA, HEDGE, HEDGE]);
    expect(new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s))).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: voidId(s), targetServerId: 'remote-1' });
  });
  it('an engine deck holding it plays it first: the engine play does not stand over it', () => {
    // Without Void the engine play puts Phật into the open iced remote in place of today's pick
    const engine = [BLADDERWORT, BLADDERWORT, BLADDERWORT, PHAT, PHAT, HEDGE, HEDGE, HEDGE, HEDGE];
    const s = iced([VOID, PHAT], engine);
    expect(new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s))).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: voidId(s), targetServerId: 'remote-1' });
    const without = iced([PHAT], engine);
    expect(new SimpleCorpAI({ search: false }).chooseAction(structuredClone(without))).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: without.corp.hq[0].instanceId, targetServerId: 'remote-1' });
  });
});
