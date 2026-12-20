/**
 * Line 5 of the order (a purge, stage-c/order.md; Step 4 Stage C7 leave-one-out, AI Coordinator 18:26Z): the pin for
 * the line, on a recorded decision where the purge is the better play for a reason the board shows.
 *
 * Rules (Comprehensive Rules v26.03): 5.2.6h the Corp's basic action "click, click, click: Purge virus counters";
 * 10.1.2 a purge removes every virus counter hosted on cards. Card text: Botulus, installed on a piece of ice, "Hosted
 * virus counter: Break 1 subroutine on host ice", and gains a counter when the Runner's turn begins.
 *
 * Position (tests/fixtures/purge-botulus-1041-t21.json, deal 1041 replayed by the ranking's Corp on 20d4af2, the state
 * of leave-one-out's line-5 example): turn 21, the Corp with 3 clicks and 27 credits, 6 points to the Runner's 5. One
 * Botulus with 6 counters sits on R&D's rezzed Tithe, another with 8 on Whitespace, the only ice on remote-1. Each
 * counter is one subroutine broken for free: three free passes of Tithe and four of Whitespace, one more each turn, with
 * the Runner 2 points from winning. Money is not short (27 credits), so the three clicks are the whole price, and the
 * alternative with the line left out (Stage C7 leave-one-out) was an econ asset, Nico Campaign, in remote-3 (Regolith Mining License already pays from remote-2).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, executeAction, getCardDefinition, getLegalActions } from '../src/core';
import { createAgent } from '../src/ai';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { asRanked, corpCandidates, plannerIntake, purgeLive } from '../src/ai/corp/candidates';

const t21 = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/purge-botulus-1041-t21.json', import.meta.url), 'utf8'));

// Since the corp gameplan order an advance in a server that does not hold is an open agenda again (as on beta), so the
// look-ahead's line for Send a Message into remote-2 (behind Karuna and Whitespace, over the Regolith Mining License; the
// 3 points that win the Corp the game) no longer spends its clicks advancing it there, and it is valued above the purge
// (97.8 v 69.5). With the Regolith remote read as the scoring remote in Corp frames (scoringRemote's assets form), the
// three cards of the turn (the agenda, Bran on Archives, Nico Campaign) come in another order, so the pin reads the
// whole turn: the Corp purges or installs its winning agenda this turn
describe('line 5: a purge when the virus counters are worth more than three clicks', () => {
  it('deal 1041 T21: the Normal Corp purges 14 Botulus counters or installs its winning agenda this turn', () => {
    let s = t21();
    const corp = createAgent('corp', 'normal');
    const agenda = s.corp.hq.find(c => getCardDefinition(c.cardCode).type_code === 'agenda')!;
    const turn = s.turnNumber;
    const played: GameAction[] = [];
    while (s.activePlayer === 'corp' && s.turnNumber === turn && !s.winner && played.length < 12) {
      if (!getLegalActions(s, 'corp').length) break;
      const a = corp.chooseAction(structuredClone(s));
      played.push(a);
      s = executeAction(s, a);
    }
    const hit = played.some(a => a.type === 'PURGE_VIRUS' || (a.type === 'INSTALL_CARD' && a.cardInstanceId === agenda.instanceId));
    expect(hit, JSON.stringify(played)).toBe(true);
  }, 240000);

  // F302: a live purge is always in the planner's intake (slot 'purge'), wherever the order files it; a dead one is not
  it("deal 1041 T21: the live purge joins the planner's intake in its own slot, even with K too small to reach it", () => {
    const s = t21();
    expect(purgeLive(s)).toBe(true);
    const open = asSide('corp', () => inDecision(s, 'corp', () => asRanked(s, corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false }))))
      .filter(r => r.score > -Infinity && r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN');
    const at = open.findIndex(r => r.action.type === 'PURGE_VIRUS');
    expect(at).toBeGreaterThan(0);
    // K = 1: the purge sits outside the first K
    const live = plannerIntake(open, 1, undefined, true);
    const purge = live.picked.find(r => r.action.type === 'PURGE_VIRUS');
    expect(purge && live.slots.get(purge)).toBe('purge');
    expect(plannerIntake(open, 1, undefined, false).picked.some(r => r.action.type === 'PURGE_VIRUS')).toBe(false);
  });
});
