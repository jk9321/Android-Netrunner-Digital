/**
 * An ice not installed (in HQ or drawn from R&D) is priced as installed where it is worth most, with its share of the
 * Corp's money for the rez (src/ai/handValues.ts placedIce; docs/ai-priced-quantities.md V3, V4).
 * Rules (Comprehensive Rules v26.03): 5.2.6c (draw), 8.5.11a (installing ice costs 1 credit per ice already protecting
 * the server), 8.6 (rez costs).
 * Boards: lost deals of the round 1 Corp keep test (netrunner-ai/fixes/pre-round2-corp/f229-trace.md), each the Corp's
 * turn start before its mandatory draw.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef, executeAction } from '../src/core';
import { HeuristicCorpAI } from '../src/ai';
import { asSide, P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { heldWorth, inDecision } from '../src/ai/handValues';
import { cardRate } from '../src/ai/valueModel';

const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f229/board-${name}.json`, import.meta.url), 'utf8')) as GameState;
const broke = (s: GameState): GameState => ({ ...s, corp: { ...s.corp, credits: 0 } });
const asCorp = <T>(s: GameState, fn: () => T): T => asSide('corp', () => inDecision(s, 'corp', fn));
const rdIce = (s: GameState, title: string): CardInstance => s.corp.rd.find(c => cardDef(c).type_code === 'ice' && cardDef(c).title === title)!;
const held = (s: GameState, c: CardInstance) => asCorp(s, () => heldWorth(s, c, 'corp'));
const floor = (s: GameState) => asCorp(s, () => P(K.handFloor));

describe('an ice not installed is priced with the money that installs and rezzes it', () => {
  it('3016 T4 (13 credits, 14 ice in 43): a card drawn is worth more with the money than with none; at 0 credits every R&D ice is at the floor', () => {
    const s = board('3016-T4');
    const poor = broke(s);
    for (const c of poor.corp.rd.filter(c => cardDef(c).type_code === 'ice')) expect(held(poor, c)).toBe(floor(poor));
    expect(asCorp(s, () => cardRate(s, 'corp', 'now'))).toBeGreaterThan(asCorp(poor, () => cardRate(poor, 'corp', 'now')));
    // The order installs Kessleroid as R&D's third ice (2 credits to install): worth its install and click there, no more,
    // so it stays at the floor with the money too
    expect(held(s, rdIce(s, 'Kessleroid'))).toBe(floor(s));
  });

  it('3001 T5 (9 credits, centrals bare): Pulse (rez 3) is above the floor with the money and at the floor with none; so is the card drawn', () => {
    const s = board('3001-T5');
    const pulse = rdIce(s, 'Pulse');
    expect(held(s, pulse)).toBeGreaterThan(floor(s));
    expect(held(broke(s), pulse)).toBe(floor(s));
    expect(asCorp(s, () => cardRate(s, 'corp', 'now'))).toBeGreaterThan(asCorp(broke(s), () => cardRate(broke(s), 'corp', 'now')));
  });

  it('3005 T13 (21 credits): the Normal Corp still advances and scores Send a Message this turn', () => {
    let s = board('3005-T13');
    const corp = new HeuristicCorpAI({});
    const turn = s.turnNumber;
    const picks: string[] = [];
    for (let i = 0; i < 12 && s.activePlayer === 'corp' && s.turnNumber === turn && !picks.includes('SCORE_AGENDA'); i++) {
      const a = corp.chooseAction(s);
      picks.push(a.type);
      if (a.type === 'END_TURN') break;
      s = executeAction(s, a);
    }
    expect(picks).toContain('SCORE_AGENDA');
    expect(s.corp.scoreArea.some(c => cardDef(c).title === 'Send a Message')).toBe(true);
  }, 120_000);
});
