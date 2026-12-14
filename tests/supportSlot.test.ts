/**
 * The Corp planner's support slot (plan.supportSlot, corp/candidates.ts plannerIntake): a support play the credit test files
 * behind the credit click (an operation, ability or non-agenda advance whose one-step value is below its clicks' credits,
 * not econ) is always among the planner's candidates, so the look-ahead prices it. Board: High Speed Rail's sister list
 * butts in seats v KhusYUM, seed 101, the Corp's first main decision (support-builds/build1 board A): Nanomanagement is
 * legal and filed behind at about -8, and the first four plus the agenda slot leave it out.
 */
import { describe, expect, it } from 'vitest';
import { activePrompt, cardDef, createCardInstance, createInitialGameState, executeAction, getLegalActions, type GameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { asRanked, corpCandidates, plannerIntake, supportPlay } from '../src/ai/corp/candidates';
import { plan, withPricing } from '../src/ai/pricing';
import { scoreNowLine } from '../src/ai/winNow';
import { clicksGivenOf } from '../src/ai/cards';

const deck = (id: string) => STANDARD_POOL_DECKS.find(d => d.id === id)!;

function firstCorpMain(): GameState {
  const gr = new GameRunner(createInitialGameState(deckGameSetup(101, deck('std-butts-in-seats'), deck('std-khusyum'))), { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
  for (let n = 0; n < 50; n++) {
    const s = gr.state;
    if (s.activePlayer === 'corp' && !activePrompt(s) && !s.activeRun && s.turnStep?.kind !== 'corp_turn_start' && s.corp.clicks === 3) return s;
    gr.step();
  }
  throw new Error('no Corp main decision');
}

const titleOf = (s: GameState, id?: string) => {
  const c = s.corp.hq.find(x => x.instanceId === id);
  return c ? cardDef(c).title : '';
};

function intake(s: GameState, supportSlot: boolean) {
  return withPricing({ plan: { ...plan(), supportSlot } }, () => {
    const order = corpCandidates(s, getLegalActions(s, 'corp'), { held: null, freeExhausted: false });
    const open = asRanked(s, order).filter(r => r.action.type !== 'END_TURN' && r.action.type !== 'START_TURN');
    return { order, ...plannerIntake(open, 4) };
  });
}

describe('support slot (plan.supportSlot)', () => {
  const s = firstCorpMain();

  it('marks Nanomanagement as a support play the credit test filed behind', () => {
    const { order } = intake(s, true);
    const nano = order.find(c => c.action.type === 'PLAY_OPERATION_OR_EVENT' && titleOf(s, (c.action as { cardInstanceId: string }).cardInstanceId) === 'Nanomanagement');
    expect(nano).toBeDefined();
    expect(nano!.behind).toBe(true);
    expect(nano!.support).toBe(true);
    // Econ cards and installs never take the slot
    for (const c of order.filter(x => x.support)) expect(['PLAY_OPERATION_OR_EVENT', 'USE_ABILITY', 'ADVANCE_CARD']).toContain(c.action.type);
  });

  it('puts it among the planner candidates in the support slot, and leaves the intake as it was with the switch off', () => {
    const on = intake(s, true);
    const off = intake(s, false);
    const slotted = [...on.slots].find(([, slot]) => slot === 'support')?.[0];
    expect(slotted && titleOf(s, (slotted.action as { cardInstanceId: string }).cardInstanceId)).toBe('Nanomanagement');
    expect(on.picked.slice(0, off.picked.length).map(p => p.action)).toEqual(off.picked.map(p => p.action));
    expect(on.picked.length).toBe(off.picked.length + 1);
    expect([...off.slots.values()]).not.toContain('support');
  });

  it('judges money by what the play does on this board, not by the econ tag', () => {
    const b = structuredClone(s);
    const hedge = createCardInstance(b, '30075');
    b.corp.hq.push(hedge);
    const play = (id: string) => getLegalActions(b, 'corp').find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && a.cardInstanceId === id)!;
    // Hedge Fund: credits only, so money (Q6's), not support
    expect(cardDef(hedge).title).toBe('Hedge Fund');
    expect(supportPlay(b, play(hedge.instanceId), executeAction(b, play(hedge.instanceId)))).toBe(false);
    // Nanomanagement: the board is unchanged but it gives clicks, so support
    const nano = b.corp.hq.find(c => cardDef(c).title === 'Nanomanagement')!;
    expect(supportPlay(b, play(nano.instanceId), executeAction(b, play(nano.instanceId)))).toBe(true);
  });

  it('plays Nanomanagement when its extra click scores this turn, and spends the clicks it gives (Jeff 12-14)', () => {
    // Méliès (5) installed with 1 counter, 3 clicks, 10 credits: three advances leave it at 4; Nanomanagement nets a
    // click (4 credits, 1 click, gains 2), so the turn makes the four advances and scores (rules 1.17.3a)
    const mel = s.corp.hq.find(c => cardDef(c).title === 'Méliès City Luxury Line')!;
    let b = executeAction(s, getLegalActions(s, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === mel.instanceId && a.asNewRemote)!);
    while (activePrompt(b)) b = executeAction(b, getLegalActions(b, 'corp')[0]);
    b = structuredClone(b);
    b.corp.clicks = 3;
    b.corp.credits = 10;
    Object.values(b.corp.servers).flatMap(v => v.root).find(c => c.instanceId === mel.instanceId)!.advancementCounters = 1;
    const g = new GameRunner(b, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    const played: string[] = [];
    for (let n = 0; n < 40 && g.state.activePlayer === 'corp'; n++) {
      const before = g.state;
      g.step();
      const a = g.last as { type: string; cardInstanceId?: string } | undefined;
      const card = a?.cardInstanceId ? [...before.corp.hq, ...Object.values(before.corp.servers).flatMap(v => v.root)].find(c => c.instanceId === a.cardInstanceId) : undefined;
      if (a) played.push(`${a.type} ${card ? cardDef(card).title : ''}`.trim());
    }
    expect(played).toContain('PLAY_OPERATION_OR_EVENT Nanomanagement');
    expect(played.filter(p => p === 'ADVANCE_CARD Méliès City Luxury Line')).toHaveLength(4);
    expect(g.state.corp.scoreArea.some(c => c.instanceId === mel.instanceId)).toBe(true);
  }, 120_000);
  it("counts a click a card's text gains in the score-this-turn bound (RD2): Wage Workers' fourth click scores Offworld Office", () => {
    // Every card that gains clicks, by its text where its entry has no clicksGiven (Nanomanagement's entry nets 1)
    const titles = ['Wage Workers', 'Otto Campaign', 'Petty Cash', 'Sudden Commandment', 'Red Level Clearance', 'Nanomanagement', 'Hedge Fund'];
    const codes: Record<string, string> = { 'Wage Workers': '34033', 'Otto Campaign': '35040', 'Petty Cash': '35081', 'Sudden Commandment': '34119', 'Red Level Clearance': '26037', Nanomanagement: '35043', 'Hedge Fund': '30075' };
    expect(titles.map(t => clicksGivenOf(codes[t]))).toEqual([1, 2, 1, 1, 1, 1, 0]);
    // Wage Workers rezzed, Offworld Office (4 to score) installed with no counters, 3 clicks, no operation in HQ: the
    // third advance gains the fourth click (Wage Workers), so the turn scores; before, the bound (3 clicks for 4
    // counters) cut the line and Q3 found none
    let b = s;
    const ww = b.corp.hq.find(c => cardDef(c).title === 'Wage Workers')!;
    b = executeAction(b, getLegalActions(b, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === ww.instanceId && a.asNewRemote)!);
    while (activePrompt(b)) b = executeAction(b, getLegalActions(b, 'corp')[0]);
    b = structuredClone(b);
    const office = createCardInstance(b, '30067');
    b.corp.hq.push(office);
    b = executeAction(b, getLegalActions(b, 'corp').find(a => a.type === 'INSTALL_CARD' && a.cardInstanceId === office.instanceId && a.asNewRemote)!);
    while (activePrompt(b)) b = executeAction(b, getLegalActions(b, 'corp')[0]);
    b = structuredClone(b);
    b.corp.clicks = 3;
    b.corp.credits = 15;
    b.corp.hq = b.corp.hq.filter(c => cardDef(c).type_code !== 'operation' && cardDef(c).type_code !== 'agenda');
    Object.values(b.corp.servers).flatMap(v => v.root).find(c => c.instanceId === ww.instanceId)!.isRezzed = true;
    expect(scoreNowLine(b)).toMatchObject({ type: 'ADVANCE_CARD', cardInstanceId: office.instanceId });
    const g = new GameRunner(b, { corp: createAgent('corp', 'normal'), runner: createAgent('runner', 'normal') });
    for (let n = 0; n < 40 && g.state.activePlayer === 'corp'; n++) g.step();
    expect(g.state.corp.scoreArea.some(c => c.instanceId === office.instanceId)).toBe(true);
  }, 120_000);
});
