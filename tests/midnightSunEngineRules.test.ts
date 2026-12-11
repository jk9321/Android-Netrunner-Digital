import { describe, expect, it } from 'vitest';
import { createCardInstance, executeAction, findCardAnywhere, GameState, isLegalAction } from '../src/core';
import { counters, TurnFlag } from '../src/core/engine/cardEffects';
import { answer, cont, giveCard, installCorpForTest, installIceForTest, keepGoing, newGame, play, setIdentity, startRunnerTurn, useAbility } from './helpers';

const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const HEDGE_FUND = '30075';
const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));
const pick = (s: GameState, ids: string[]) => keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: ids }));
const src = (s: GameState) => {
  const p = s.pendingPrompts[0];
  return p && 'source' in p ? p.source : undefined;
};
function corpTurn(s: GameState, clicks = 3): void {
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.turnStep = null;
  s.corp.clicks = clicks;
}
function rig(s: GameState, code: string, kind: 'resources' | 'hardware' | 'programs'): string {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig[kind].push(c);
  return c.instanceId;
}

// Engine review of the Midnight Sun engine changes (2026-12-07): each case is a rules gap the review found.
describe('Midnight Sun engine rules', () => {
  it('Big Deal scoring Regenesis: Regenesis offers the facedown agenda (8.6.6a, 8.6.7)', () => {
    let s = newGame();
    corpTurn(s);
    const old = createCardInstance(s, '30067');
    s.corp.archives.faceDown.push(old);
    const regen = installCorpForTest(s, '33040', 'remote-1');
    const id = giveCard(s, 'corp', '33038');
    s.corp.credits += 20;
    s = play(s, 'corp', id);
    expect(TurnFlag.corpCardsArchived).toBe('corp_cards_archived');
    expect(s.turnFlags[TurnFlag.corpCardsArchived] ?? 0).toBe(0); // Big Deal is still resolving
    s = pick(s, [regen]);
    if (src(s)?.cardCode === '33038') s = choose(s, 'yes');
    expect(s.corp.scoreArea.some(c => c.instanceId === regen)).toBe(true);
    expect(src(s)).toMatchObject({ cardCode: '33040' }); // Regenesis offers the facedown agenda
  });

  it('an operation counts as added to Archives once it has resolved (8.6.7)', () => {
    let s = newGame();
    corpTurn(s);
    s = play(s, 'corp', giveCard(s, 'corp', HEDGE_FUND));
    expect(s.turnFlags[TurnFlag.corpCardsArchived]).toBe(1);
  });

  it('a card Mitosis installed cannot be rezzed by Unleash the same turn (1.2.2)', () => {
    let s = newGame();
    s.corp.rd.push(...s.corp.hq.splice(0));
    const ice = giveCard(s, 'corp', '30072'); // Palisade
    corpTurn(s);
    s.corp.credits += 20;
    s.runner.tags = 1;
    const mit = giveCard(s, 'corp', '33046');
    s = play(s, 'corp', mit);
    s = pick(s, [ice]);
    s.corp.clicks = 1;
    const un = giveCard(s, 'corp', '36044');
    expect(() => play(s, 'corp', un)).toThrow(/No unrezzed ice/); // the Mitosis ice was the only one (1.2.2)
  });

  it('Light the Fire! trashing a rezzed Hostile Architecture: no meat damage', () => {
    let s = newGame();
    const id = rig(s, '33009', 'resources');
    installCorpForTest(s, '33122', 'remote-1', true);
    startRunnerTurn(s);
    s.runner.clicks = 4;
    const grip = s.runner.grip.length;
    s = useAbility(s, 'runner', id);
    s = choose(s, 'remote-1');
    s = cont(s);
    for (let i = 0; i < 5 && s.pendingPrompts.length; i++) s = cont(s);
    expect(s.corp.archives.faceUp.some(c => c.cardCode === '33122')).toBe(true); // trashed by Light the Fire!
    expect(s.runner.grip.length).toBe(grip - 1); // Light the Fire!'s own core damage only: a blanked Hostile Architecture deals none (9.1.9a)
    expect(s.log.some(l => /meat damage/.test(l.message))).toBe(false);
  });

  it('Azef Protocol is scored only after Ob Superheavy Logistics resolves its search (1.16.10c)', () => {
    let s = newGame();
    setIdentity(s, 'corp', '33057');
    corpTurn(s);
    const azef = installCorpForTest(s, '33058', 'remote-1');
    card(s, azef).advancementCounters = 3;
    const nico = installCorpForTest(s, '30037', 'remote-2', true);
    s = executeAction(s, { type: 'SCORE_AGENDA', player: 'corp', cardInstanceId: azef });
    s = pick(s, [nico]);
    expect(src(s)).toMatchObject({ cardCode: '33057' }); // Ob's search first
    expect(s.corp.scoreArea.some(c => c.instanceId === azef)).toBe(false);
    s = pick(s, []);
    expect(s.corp.scoreArea.some(c => c.instanceId === azef)).toBe(true);
  });

  it('credits paid from Trick Shot (an event, not installed) give The Twinning no counter', () => {
    let s = newGame();
    const tw = rig(s, '33010', 'resources');
    installIceForTest(s, '30072', 'rd', true); // Palisade barrier, rezzed
    const brk = rig(s, '30006', 'programs'); // Cleaver? (fracter)
    void brk;
    startRunnerTurn(s);
    s.runner.credits = 0;
    const ts = giveCard(s, 'runner', '34087');
    s.runner.credits = 1;
    s = play(s, 'runner', ts);
    const hosted = counters(card(s, ts), 'credit');
    // spend hosted credits: boost / break with the breaker
    for (let i = 0; i < 6 && s.activeRun; i++) {
      const legal = ['BREAK_SUBROUTINE', 'BOOST_BREAKER'].flatMap(type => (type === 'BOOST_BREAKER' ? [{ type, player: 'runner', breakerInstanceId: brk }] : [{ type, player: 'runner', breakerInstanceId: brk, subroutineIndices: [0] }]));
      const a = legal.find(x => isLegalAction(structuredClone(s), x as never));
      if (!a) {
        s = cont(s);
        continue;
      }
      s = keepGoing(executeAction(s, a as never));
      break;
    }
    expect(counters(card(s, ts), 'credit')).toBeLessThan(hosted); // paid from Trick Shot
    expect(counters(card(s, tw), 'power')).toBe(0); // not an installed card
  });
});
