/**
 * Holistic audit 2026-12-08, items 1-4: card scripts that copied a shared step skipped its game event.
 */
import { describe, expect, it } from 'vitest';
import { executeAction, GameState } from '../src/core';
import { counters, turnFlag, TurnFlag } from '../src/core/engine/cardEffects';
import { answer, cont, giveCard, installCorpForTest, keepGoing, newGame, rezForTest, run, setIdentity, useAbility } from './helpers';

const prompt = (s: GameState) => s.pendingPrompts[0] as { kind: string; message: string; source?: { cardCode: string } } | undefined;
function corpTurn(s: GameState, clicks = 3): void {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.turnStep = null;
  s.corp.clicks = clicks;
}
const playOp = (s: GameState, code: string) => {
  corpTurn(s);
  const id = giveCard(s, 'corp', code);
  s.corp.credits += 20;
  return keepGoing(executeAction(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: id }));
};
const ZWICKY = '35069';
const AU_CO = '35046';
const TRANQUILITY = '26105';
const NICO = '30037';

// The Zwicky Group: "The first time each turn you gain credits through an ability on an agenda or operation, you may draw 1 card."
describe('The Zwicky Group sees every operation gain (credits_gained)', () => {
  it.each([
    ['Hedge Fund', '30075'],
    ['Government Subsidy', '30064'],
  ])('%s offers the draw', (_name, code) => {
    const s0 = newGame();
    setIdentity(s0, 'corp', ZWICKY);
    const s = playOp(s0, code);
    expect(prompt(s)?.message).toContain('Zwicky');
  });

  it('Fully Operational, credits picked, offers the draw', () => {
    const s0 = newGame();
    setIdentity(s0, 'corp', ZWICKY);
    let s = playOp(s0, '26036');
    s = answer(s, { kind: 'effect_choice', optionId: 'credits' });
    expect(s.pendingPrompts.some(p => p.message.includes('Zwicky'))).toBe(true);
  });
});

// AU Co.: "Whenever you do damage or trash 1 or more cards from HQ, place 1 power counter on this identity."
describe('AU Co. sees every trash from HQ (hq_trashed)', () => {
  it('Hansei Review trashes 1 card from HQ: 1 power counter', () => {
    const s0 = newGame();
    setIdentity(s0, 'corp', AU_CO);
    let s = playOp(s0, '30048');
    s = answer(s, { kind: 'effect_cards', cardInstanceIds: [s.corp.hq[0].instanceId] });
    expect(counters(s.corp.identity, 'power')).toBe(1);
  });

  it('Anoetic Void\'s cost trashes 2 cards from HQ: 1 power counter', () => {
    let s = newGame();
    setIdentity(s, 'corp', AU_CO);
    installCorpForTest(s, '30050', 'remote-1', true);
    s.corp.credits = 5;
    s = cont(run(s, 'remote-1'));
    s = answer(s, { kind: 'effect_choice', optionId: 'yes' });
    s = answer(s, { kind: 'effect_cards', cardInstanceIds: s.corp.hq.slice(0, 2).map(c => c.instanceId) });
    expect(counters(s.corp.identity, 'power')).toBe(1);
  });
});

// Tranquility Home Grid: "The first time each turn you install a card in the root of this server, gain 2 credits or draw
// 1 card." Rules 9.3.2b ("the first time" is a trigger condition) and 9.6.5b (an ability recognizes its trigger condition
// only while active): the turn's first install is the first in the game, counted whether or not the grid was active.
describe('Tranquility Home Grid counts the turn\'s first root install even while unrezzed (rules 9.3.2b, 9.6.5b)', () => {
  const install = (s: GameState) => {
    corpTurn(s);
    const id = giveCard(s, 'corp', NICO);
    return keepGoing(executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: id, targetServerId: 'remote-1' }));
  };

  it('a root install while unrezzed was the first: after the rez, a second install pays nothing', () => {
    let s = newGame();
    corpTurn(s);
    const t = installCorpForTest(s, TRANQUILITY, 'remote-1', false);
    s = install(s);
    expect(prompt(s)).toBeUndefined();
    s = rezForTest(s, t);
    s = install(s);
    expect(prompt(s)?.message ?? '').not.toContain('Tranquility');
  });

  it('rezzed from the start: the first root install pays, the second does not', () => {
    let s = newGame();
    corpTurn(s);
    installCorpForTest(s, TRANQUILITY, 'remote-1', true);
    s = install(s);
    expect(prompt(s)?.message).toContain('Tranquility');
    s = answer(s, { kind: 'effect_choice', optionId: 'credits' });
    s = install(s);
    expect(prompt(s)?.message ?? '').not.toContain('Tranquility');
  });
});

// Rule 8.6.1: "PLAYING an event or operation is a process in which that card is placed into the play area, its play
// abilities are resolved, and then the card is trashed"; 8.6.7g: "Trash the card if applicable". A card removed from the
// game as it resolves is never added to Archives (Regenesis: "if no Corp cards have been added to Archives this turn").
describe('An operation counts as added to Archives only once it has resolved (rules 8.6.1, 8.6.7g)', () => {
  it('Petty Cash played from Archives and removed from the game: nothing added to Archives', () => {
    let s = newGame();
    corpTurn(s);
    const pc = giveCard(s, 'corp', '35081');
    const card = s.corp.hq.find(c => c.instanceId === pc)!;
    s.corp.hq = s.corp.hq.filter(c => c !== card);
    s.corp.archives.faceUp.push(card);
    s.turnFlags = {};
    s = useAbility(s, 'corp', pc, 0);
    expect(s.removedFromGame.some(c => c.instanceId === pc)).toBe(true);
    expect(turnFlag(s, TurnFlag.corpCardsArchived)).toBe(0);
  });

  it('Hedge Fund is trashed once it resolves: 1 card added to Archives', () => {
    const s0 = newGame();
    s0.turnFlags = {};
    const s = playOp(s0, '30075');
    expect(turnFlag(s, TurnFlag.corpCardsArchived)).toBe(1);
  });

  it('Hansei Review: added to Archives after its trash from HQ resolves, 2 in all', () => {
    const s0 = newGame();
    s0.turnFlags = {};
    let s = playOp(s0, '30048');
    expect(turnFlag(s, TurnFlag.corpCardsArchived)).toBe(0); // still resolving: the HQ question is open
    s = answer(s, { kind: 'effect_cards', cardInstanceIds: [s.corp.hq[0].instanceId] });
    expect(turnFlag(s, TurnFlag.corpCardsArchived)).toBe(2);
  });
});
