/**
 * The Runner's breaker odds (src/ai/breakerOdds.ts; RULE-HIDDEN-INFO: the Corp may know the deck list, never the grip) and
 * the agenda line's stopgap that reads them (corp/candidates.ts listRiskOver, plan.listOddsStopgap).
 * Rules (Comprehensive Rules v26.03): 5.2.7c (draw), 5.2.7d (install from the grip), 5.2.7f (run), 7.3.5a (one random
 * card of HQ an access), 8.5 (install cost), 10.2.2a (the grip and the stack's order are hidden), 10.2.2b (a card seen in a
 * hidden zone is known while surely there).
 * Loss-review boards (netrunner-ai/fixes/pre-round2-corp/f227-boards/): the Runner's turn start before a steal from a
 * server the rig-only read called held; the Runner then installed an icebreaker the rig lacked and got in.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, getCardDefinition, getLegalActions } from '../src/core';
import '../src/ai';
import { isIcebreaker } from '../src/core/engine/ice';
import { revealInHand } from '../src/core/engine/helpers';
import { breakerOdds } from '../src/ai/breakerOdds';
import { serverHold } from '../src/ai/corp/hold';
import { corpCandidates } from '../src/ai/corp/candidates';
import { inDecision } from '../src/ai/handValues';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { giveCard, installIceForTest, installProgramForTest, newGame } from './helpers';

const CLEAVER = '30006'; // fracter (barrier), install 3
const PALISADE = '30072'; // barrier, rez 3
const OFFWORLD_OFFICE = '30067'; // agenda 4/2

const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f227/board-${name}.json`, import.meta.url), 'utf8')) as GameState;
const odds = (s: GameState, server = 'remote-1') => inDecision(s, 'corp', () => breakerOdds(s, s.corp.servers[server].ice));

/** A starter game, Palisade rezzed on remote-1, the Runner's grip empty and its stack 9 cards that are no icebreaker and Cleaver last. */
function oneCleaver(credits = 5): GameState {
  const s = structuredClone(newGame(1));
  installIceForTest(s, PALISADE, 'remote-1', true);
  const fill = [...s.runner.grip, ...s.runner.stack].filter(c => !isIcebreaker(c)).slice(0, 9);
  const cleaver = [...s.runner.grip, ...s.runner.stack].find(c => c.cardCode === CLEAVER)!;
  s.runner.grip = [];
  s.runner.stack = [...fill, cleaver];
  s.runner.credits = credits;
  return s;
}

describe('breakerOdds: the chance the Runner has breakers for an ice line next turn', () => {
  it('an installed breaker that breaks the line gives 1, from the rig', () => {
    const s = oneCleaver();
    installProgramForTest(s, CLEAVER);
    expect(odds(s)).toEqual({ chance: 1, rig: true });
  });

  it('one Cleaver in 10 unseen cards, no grip, 4 clicks (2 draws): 1 - 9/10 x 8/9 = 0.2', () => {
    expect(odds(oneCleaver()).chance).toBeCloseTo(0.2, 10);
  });

  it('a breaker the Runner cannot pay to install covers nothing: 0', () => {
    expect(odds(oneCleaver(0))).toEqual({ chance: 0, rig: false });
  });

  it('a seen grip card is found: 1', () => {
    const s = oneCleaver();
    const cleaver = s.runner.stack.pop()!;
    s.runner.grip.push(cleaver);
    revealInHand(s, 'runner', [cleaver]);
    expect(odds(s).chance).toBe(1);
  });
});

describe('the loss-review boards: the hold stays the rig walk, the odds name the list', () => {
  for (const [name, more] of [['1190-T3', true], ['3084-T1', true], ['2339-T1', false]] as const)
    it(`${name}: the rig walk holds; the list's breakers are found ${more ? 'more' : 'less'} likely than not`, { timeout: 60_000 }, () => {
      const s = board(name);
      expect(inDecision(s, 'corp', () => serverHold(s, 'remote-1', { when: 'runnerTurn' })).holds).toBe(true);
      const o = odds(s);
      expect(o.rig).toBe(false);
      expect(o.chance > 0.5).toBe(more);
    });

  it('2339 T1 with Curupira in the grip the Corp has seen: 1', () => {
    const s = structuredClone(board('2339-T1'));
    const card = s.runner.grip.find(c => getCardDefinition(c.cardCode)?.title === 'Curupira')!;
    revealInHand(s, 'runner', [card]);
    expect(odds(s).chance).toBe(1);
  });
});

describe('plan.listOddsStopgap: an agenda from HQ to a held server, weighed against staying in HQ', () => {
  /**
   * Corp turn 1, Palisade rezzed on remote-1, Offworld Office in HQ; the Runner's starter list (Cleaver, Marjanah, Mayfly)
   * and no rig. hqIced: Palisade on HQ too and 4 more cards in HQ, so the same odds get the Runner in and one access in 5
   * takes the agenda.
   */
  function corpTurn(hqIced: boolean): GameState {
    const s = structuredClone(newGame(1));
    s.corp.rd.push(...s.corp.hq.splice(0));
    s.corp.credits = 5;
    s.corp.clicks = 3;
    installIceForTest(s, PALISADE, 'remote-1', true);
    if (hqIced) {
      installIceForTest(s, PALISADE, 'hq', true);
      s.corp.hq.push(...s.corp.rd.filter(c => getCardDefinition(c.cardCode)?.type_code !== 'agenda').slice(0, 4));
      s.corp.rd = s.corp.rd.filter(c => !s.corp.hq.includes(c));
    }
    giveCard(s, 'corp', OFFWORLD_OFFICE);
    return s;
  }
  const lineOf = (s: GameState, on: boolean) => {
    const list = withPricing({ plan: { ...plan(), listOddsStopgap: on } }, () =>
      asSide('corp', () => inDecision(s, 'corp', () => corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }))));
    return list.find(c => c.action.type === 'INSTALL_CARD' && (c.action as { targetServerId?: string }).targetServerId === 'remote-1' && c.card === s.corp.hq.find(h => h.cardCode === OFFWORLD_OFFICE)!.instanceId)?.line;
  };

  it('HQ open (the agenda its one card): the server is the safer place, line 3', { timeout: 60_000 }, () => {
    expect(lineOf(corpTurn(false), true)).toBe(3);
  });

  it('HQ behind the same ice with 5 cards: the remote is the riskier place, line 9; off, the walk alone, line 3', { timeout: 60_000 }, () => {
    const s = corpTurn(true);
    expect(odds(s).chance).toBeGreaterThan(0);
    expect(lineOf(s, true)).toBe(9);
    expect(lineOf(structuredClone(s), false)).toBe(3);
  });
});
