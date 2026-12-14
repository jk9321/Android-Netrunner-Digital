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
});
