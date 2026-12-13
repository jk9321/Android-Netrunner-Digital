import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, GameState, knownInHand, knownInHandMarked, newViewIds, stateFromView, viewFor } from '../src/core';

import { certainInHand, revealInHand } from '../src/core/engine/helpers';
import { knownSeenLabel } from '../src/ui/knownSeen';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, passTurn, play, run, scoreForTest, setIdentity, startRunnerTurn } from './helpers';

// Rules 1.21.3: a revealed card is shown, then returns to its previous state.
// It stays hidden in the hand; the other side only remembers it.
const muslihat = '35013';
const peerReview = '35055';
const touchUps = '35067';
const idio = '35061';
const SG = { cleaver: '30006', sureGamble: '30030', hedgeFund: '30075', palisade: '30072', regolith: '30071' };

const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const known = (s: GameState, side: 'corp' | 'runner') => knownInHand(s, side).map(c => c.id);
function playCorp(s: GameState, code: string, clicks: number): GameState {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.corp.clicks = clicks;
  s.corp.credits += 10;
  return play(s, 'corp', giveCard(s, 'corp', code));
}

describe('cards known in the opponent\'s hand', () => {
  it('MuslihaT: the revealed breaker is known to the Corp until it leaves the grip', () => {
    let s = newGame();
    setIdentity(s, 'runner', muslihat);
    const cleaver = createCardInstance(s, SG.cleaver);
    s.runner.stack.unshift(cleaver);
    s = passTurn(s);
    s = choose(s, 'take');
    expect(known(s, 'runner')).toEqual([cleaver.instanceId]);
    expect(known(s, 'corp')).toEqual([]);
    s.runner.credits += 10;
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'runner', cardInstanceId: cleaver.instanceId });
    expect(known(s, 'runner')).toEqual([]);
  });

  it('Peer Review: every revealed HQ card is known, the hidden one is not', () => {
    const s0 = newGame();
    const hidden = createCardInstance(s0, SG.hedgeFund);
    const shown = createCardInstance(s0, SG.palisade);
    s0.corp.hq = [shown, hidden];
    let s = playCorp(s0, peerReview, 1);
    s = pick(s, [hidden.instanceId]);
    expect(known(s, 'corp')).toEqual([shown.instanceId]);
  });

  it('Touch-ups: the whole grip is known, minus the cards shuffled away', () => {
    const s0 = newGame();
    const target = installCorpForTest(s0, idio, 'remote1');
    const gamble = createCardInstance(s0, SG.sureGamble);
    const cleaver = createCardInstance(s0, SG.cleaver);
    s0.runner.grip = [gamble, cleaver];
    let s = playCorp(s0, touchUps, 2);
    s = pick(s, [target]);
    s = choose(s, 'event');
    s = pick(s, [gamble.instanceId]);
    expect(known(s, 'runner')).toEqual([cleaver.instanceId]);
  });

  it('an HQ card the Runner accessed and left is known; a card drawn later is not', () => {
    const s0 = newGame();
    const fund = createCardInstance(s0, SG.hedgeFund);
    s0.corp.rd.push(...s0.corp.hq.splice(0));
    s0.corp.hq = [fund];
    startRunnerTurn(s0);
    let s = cont(run(s0, 'hq'));
    for (let i = 0; i < 10 && s.pendingPrompts.length > 0; i++) {
      s = s.pendingPrompts[0].kind === 'access_trash' ? answer(s, { kind: 'access_trash', trash: false }) : cont(s);
    }
    expect(known(s, 'corp')).toEqual([fund.instanceId]);
    s = passTurn(s); // Corp mandatory draw adds an unknown card
    expect(s.corp.hq.length).toBe(2);
    expect(known(s, 'corp')).toEqual([fund.instanceId]);
  });

  // Jeff's bug: a known Regolith left the list when an unseen card was installed, showing which card it was
  it('a facedown install does not tell the Runner which HQ card was installed', () => {
    let s = newGame();
    const regolith = createCardInstance(s, SG.regolith);
    const other = createCardInstance(s, SG.palisade);
    s.corp.hq = [regolith, other];
    revealInHand(s, 'corp', [regolith]);
    s.activePlayer = 'corp';
    s.phase = 'corp_turn';
    s.corp.clicks = 3;
    s.corp.credits = 20;
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: regolith.instanceId, asNewRemote: true });
    const installed = Object.values(s.corp.servers).flatMap(sv => sv.root).find(c => c.instanceId === regolith.instanceId)!;
    expect(installed.runnerKnows).toBeFalsy();
    expect(knownInHand(s, 'corp').map(k => k.code)).toEqual([SG.regolith]);
    // B4a ruling 1: the list still says "could be"; the count no longer calls it certain (a root install may be an asset, 4.6.6e)
    expect(certainInHand(s, 'corp')).toEqual([]);
    // Rezzing shows a Regolith: it may be the one seen, so that entry goes
    s = executeAction(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: regolith.instanceId });
    expect(knownInHand(s, 'corp')).toEqual([]);
  });

  it('playing an unseen copy forgets a seen copy too, so the list does not say which was played', () => {
    let s = newGame();
    const seen = createCardInstance(s, SG.hedgeFund);
    const unseen = createCardInstance(s, SG.hedgeFund);
    const filler = createCardInstance(s, SG.palisade);
    s.corp.hq = [seen, unseen, filler];
    revealInHand(s, 'corp', [seen]);
    s.activePlayer = 'corp';
    s.phase = 'corp_turn';
    s.corp.clicks = 3;
    s = play(s, 'corp', unseen.instanceId);
    expect(knownInHand(s, 'corp')).toEqual([]);
  });

  it('never lists more cards than the hand holds', () => {
    let s = newGame();
    const a = createCardInstance(s, SG.palisade);
    s.corp.hq = [a];
    revealInHand(s, 'corp', [a]);
    s.activePlayer = 'corp';
    s.phase = 'corp_turn';
    s.corp.clicks = 3;
    s.corp.credits = 20;
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: a.instanceId, targetServerId: 'hq' });
    expect(knownInHand(s, 'corp')).toEqual([]);
  });

  // Jeff's playtest (Hermes): the Runner saw Palisade, Hedge Fund and Regolith in HQ, the Corp installed one as ice, and
  // Hermes sent that unrezzed ice back. The badge went from 2 to 3 and named Palisade. No hidden fact moved the list: the
  // install charged every entry the same unseen departure (rules 1.12.3, 4.6.6d) and the returned card added no entry; the
  // third name came back only because the hand grew by one (I83's read of the newest entries up to the hand's size). The
  // count now reads the cards surely still there, and Palisade is shown as one that may have left.
  it('Hermes returning an unrezzed card adds no known card, and the count reads only the sure ones', () => {
    let s = newGame();
    s.runner.rig.hardware.push(createCardInstance(s, '34014')); // Hermes
    s.corp.rd.push(...s.corp.hq.splice(0));
    const pal = createCardInstance(s, SG.palisade);
    const hf = createCardInstance(s, SG.hedgeFund);
    const reg = createCardInstance(s, SG.regolith);
    s.corp.hq = [pal, hf, reg];
    revealInHand(s, 'corp', [pal, hf, reg]);
    s.corp.clicks = 3;
    s.corp.credits = 20;
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: pal.instanceId, targetServerId: 'hq' });
    expect(knownInHandMarked(s, 'corp')).toEqual([
      { code: SG.hedgeFund, sure: true },
      { code: SG.regolith, sure: true },
    ]);
    s = scoreForTest(s, '30067'); // Offworld Office: Hermes fires
    expect(knownSeenLabel(knownInHandMarked(s, 'corp'))).toBe('2 known');
    s = pick(s, [pal.instanceId]);
    expect(s.corp.hq.map(c => c.instanceId)).toContain(pal.instanceId);
    // Jeff's wording: "known" is surely still there, "seen" may have left
    expect(knownSeenLabel(knownInHandMarked(s, 'corp'))).toBe('2 known · 1 seen');
    // The returned card is no new entry: the list is the three sightings, nothing more
    expect(knownInHand(s, 'corp').map(k => k.id)).toEqual([pal.instanceId, hf.instanceId, reg.instanceId]);
    // Two sure; Palisade may be the card that left (the ice install), so it is not counted as known
    expect(knownInHandMarked(s, 'corp')).toEqual([
      { code: SG.palisade, sure: false },
      { code: SG.hedgeFund, sure: true },
      { code: SG.regolith, sure: true },
    ]);
  });

  it('Hermes returning a card the Runner never saw leaves the list empty', () => {
    let s = newGame();
    s.runner.rig.hardware.push(createCardInstance(s, '34014'));
    const ice = installIceForTest(s, SG.palisade, 'hq', false);
    const root = installCorpForTest(s, SG.regolith, 'remote-1');
    s = scoreForTest(s, '30067');
    s = pick(s, [ice]);
    expect(s.corp.hq.map(c => c.instanceId)).toContain(ice);
    expect(knownInHand(s, 'corp')).toEqual([]);
    s.activePlayer = 'corp';
    s.phase = 'corp_turn';
    s.corp.clicks = 3;
    s = scoreForTest(s, '30067', 'remote-score-2');
    s = pick(s, [root]);
    expect(knownInHand(s, 'corp')).toEqual([]);
  });

  it('Hermes returning an unrezzed card the Runner accessed: it is known in HQ (rules 10.2.2b)', () => {
    let s = newGame();
    s.runner.rig.hardware.push(createCardInstance(s, '34014'));
    const reg = installCorpForTest(s, SG.regolith, 'remote-1');
    Object.values(s.corp.servers).flatMap(sv => sv.root).find(c => c.instanceId === reg)!.runnerKnows = true;
    s = scoreForTest(s, '30067');
    s = pick(s, [reg]);
    expect(knownInHandMarked(s, 'corp')).toEqual([{ code: SG.regolith, sure: true }]);
  });

  it('a multiplayer client reads the same sure and maybe cards from its view', () => {
    let s = newGame();
    s.corp.rd.push(...s.corp.hq.splice(0));
    const pal = createCardInstance(s, SG.palisade);
    const hf = createCardInstance(s, SG.hedgeFund);
    s.corp.hq = [pal, hf, createCardInstance(s, SG.regolith)];
    revealInHand(s, 'corp', [pal, hf]);
    s.corp.clicks = 3;
    s.corp.credits = 20;
    s = executeAction(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: pal.instanceId, targetServerId: 'hq' });
    const want = knownInHandMarked(s, 'corp');
    expect(want).toEqual([
      { code: SG.palisade, sure: false },
      { code: SG.hedgeFund, sure: true },
    ]);
    const client = stateFromView(viewFor(s, 'runner', newViewIds(), 'g').view);
    expect(knownInHandMarked(client, 'corp')).toEqual(want);
  });
});
