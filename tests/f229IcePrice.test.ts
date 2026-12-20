/**
 * An ice still in R&D is priced as installed where the Corp's ice rules would install it, with its share of the Corp's money
 * for the rez (src/ai/handValues.ts deckPlayedWorth, placedIce; docs/ai-priced-quantities.md V3, V4). An ice already in
 * HQ keeps the board's price of it installed unrezzed, so installing it now keeps its gain.
 * Rules (Comprehensive Rules v26.03): 5.2.6c (draw), 8.5.11a (installing ice costs 1 credit per ice already protecting
 * the server), 8.6 (rez costs).
 * Boards: lost deals of the round 1 Corp keep test (netrunner-ai/fixes/pre-round2-corp/f229-trace.md), each the Corp's
 * turn start before its mandatory draw; 2041 T1, the g10 deal (Hidden Funds v The Catalyst) whose Corp turn 1, after
 * Hedge Fund, kept its ice in HQ while R&D and HQ were bare when HQ ice were priced by their install.
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CardInstance, GameState, cardDef, executeAction } from '../src/core';
import { HeuristicCorpAI } from '../src/ai';
import { asSide, P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { drawnWorth, heldWorth, inDecision } from '../src/ai/handValues';
import { cardRate } from '../src/ai/valueModel';
import { tuning } from '../src/ai/synergy';

// These pins read the flat punisher read (plan.tagUseWorth off); the priced read is pinned in tests/tagUseWorth.test.ts
const tagUseWorthWas = tuning.plan.tagUseWorth;
beforeAll(() => {
  tuning.plan.tagUseWorth = false;
});
afterAll(() => {
  tuning.plan.tagUseWorth = tagUseWorthWas;
});

const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/f229/board-${name}.json`, import.meta.url), 'utf8')) as GameState;
const broke = (s: GameState): GameState => ({ ...s, corp: { ...s.corp, credits: 0 } });
const asCorp = <T>(s: GameState, fn: () => T): T => asSide('corp', () => inDecision(s, 'corp', fn));
const rdIce = (s: GameState, title: string): CardInstance => s.corp.rd.find(c => cardDef(c).type_code === 'ice' && cardDef(c).title === title)!;
const held = (s: GameState, c: CardInstance) => asCorp(s, () => heldWorth(s, c, 'corp'));
const drawn = (s: GameState, c: CardInstance) => asCorp(s, () => drawnWorth(s, c, s.corp.credits));
const floor = (s: GameState) => asCorp(s, () => P(K.handFloor));

describe('an ice in R&D is priced with the money that installs and rezzes it; an ice in HQ as installed unrezzed', () => {
  it('3016 T4 (13 credits, 14 ice in 43): a card drawn is worth more with the money than with none; at 0 credits every R&D ice is at the floor', () => {
    const s = board('3016-T4');
    const poor = broke(s);
    for (const c of poor.corp.rd.filter(c => cardDef(c).type_code === 'ice')) expect(drawn(poor, c)).toBe(floor(poor));
    expect(asCorp(s, () => cardRate(s, 'corp', 'now'))).toBeGreaterThan(asCorp(poor, () => cardRate(poor, 'corp', 'now')));
    // The clean-sheet Corp's ice rules (corpPorts.iceServers, simpleCorp.ts rulesIceServers) start the scoring remote
    // with Kessleroid (HQ and R&D hold 2 ice each, two agendas wait in HQ): above the floor with the money. The old
    // order put it on R&D as the third ice (2 credits to install), at the floor
    expect(drawn(s, rdIce(s, 'Kessleroid'))).toBeGreaterThan(floor(s));
  });

  it('3001 T5 (9 credits, centrals bare): Pulse (rez 3) is above the floor with the money and at the floor with none; so is the card drawn', () => {
    const s = board('3001-T5');
    const pulse = rdIce(s, 'Pulse');
    expect(drawn(s, pulse)).toBeGreaterThan(floor(s));
    expect(drawn(broke(s), pulse)).toBe(floor(s));
    expect(asCorp(s, () => cardRate(s, 'corp', 'now'))).toBeGreaterThan(asCorp(broke(s), () => cardRate(broke(s), 'corp', 'now')));
  });

  // The pick was an ice on R&D until the played cards weighed in the Runner's HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT;
  // HQ 0.218 -> 0.205): the sampled Runner of each R&D-ice line then no longer makes its Jailbreak run on HQ (Flyswatter's
  // line: 4 of 4 samples ran HQ at weight 0, none at 0.4; 19.85 -> 10.93), while Hansei Review's line, whose Runner
  // runs HQ either way, stays at 11.52. Since the corp gameplan order (step 0 ruling, V1) ice on a bare central is the
  // order's first section, so the playouts ice R&D before Hansei Review and the pick is ice on R&D again (Doomscroll).
  // A trashed breaker at the coverage the rig loses with it (runs.ts trashedCardCost): the near tie turns back to Hansei
  // Review (its first sample 11.08 -> 11.32, Doomscroll on R&D 11.11 -> 11.23; recorded as found)
  it('2041 T1 (9 credits, 2 clicks, centrals bare): HQ ice stay at the floor; Hansei Review and ice on R&D near tied', () => {
    const s = board('2041-T1');
    for (const c of s.corp.hq.filter(c => cardDef(c).type_code === 'ice')) expect(held(s, c)).toBe(floor(s));
    const a = new HeuristicCorpAI({}).chooseAction(s);
    expect(a).toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT' });
    expect(cardDef(s.corp.hq.find(c => 'cardInstanceId' in a && c.instanceId === a.cardInstanceId)!).title).toBe('Hansei Review');
  }, 120_000);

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
