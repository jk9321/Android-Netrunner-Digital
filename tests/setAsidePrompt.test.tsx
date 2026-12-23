/**
 * A prompt that offers cards an effect set aside (rules 4.8.1: the set-aside zone is a holding space for cards an
 * ability is affecting). They have left their deck, which may be empty by then, and the player's screen must still
 * show every one of them, or the prompt has nothing to pick and the game can't go on.
 */
import { describe, expect, it } from 'vitest';
import { createCardInstance, findCardAnywhere, GameState } from '../src/core';
import { setAside } from '../src/core/engine/helpers';
import { PromptPanel } from '../src/ui/components/PromptPanel';
import { LocalTable } from '../src/ui/table';
import { answer, keepGoing, newGame, startRunnerTurn, useAbility } from './helpers';
import { renderAs, seatOf } from './seatHelpers';

const GACHAPON = '26069';
const CLEAVER = '30006'; // a program
const SURE_GAMBLE = '30030';
const HEDGE_FUND = '30075';

const quiet = { confirm: async () => true, alert: (m: string) => { throw new Error(m); } };

/** Gachapon used with `stack` cards left in the stack, a program on top. */
function useGachapon(stack: number): GameState {
  const s = newGame();
  startRunnerTurn(s);
  s.runner.credits = 10;
  const gachapon = createCardInstance(s, GACHAPON);
  gachapon.isRezzed = true;
  s.runner.rig.hardware.push(gachapon);
  s.runner.stack = Array.from({ length: stack }, (_, i) => createCardInstance(s, i === 0 ? CLEAVER : SURE_GAMBLE));
  return useAbility(s, 'runner', gachapon.instanceId);
}

const candidates = (s: GameState): string[] => {
  const p = s.pendingPrompts[0];
  return p?.kind === 'effect_cards' ? p.candidateIds : [];
};
const drawnCards = (s: GameState) => renderAs(s, 'runner', seat => <PromptPanel state={seat.state} onAnswer={() => {}} />);

describe('a prompt for set-aside cards on the player\'s own screen', () => {
  // 5: the whole stack is set aside; 8: 2 cards stay, fewer than the prompt shows; 20: a full stack
  it.each([5, 8, 20])('Gachapon with %i cards in the stack shows every card it asks about, and the pick goes through', async stack => {
    let s = useGachapon(stack);
    expect(seatOf(s, 'runner').state.runner.stack).toHaveLength(Math.max(0, stack - 6));
    let seat = seatOf(s, 'runner');
    expect(candidates(seat.state).map(id => findCardAnywhere(seat.state, id)?.cardCode)).toEqual([CLEAVER]);

    s = keepGoing(answer(s, { kind: 'effect_cards', cardInstanceIds: [] })); // install nothing
    const table = new LocalTable(s, null, quiet);
    seat = table.seatFor('runner');
    const ids = candidates(seat.state);
    expect(ids).toHaveLength(Math.min(stack, 6));
    expect(ids.every(id => findCardAnywhere(seat.state, id))).toBe(true);
    expect(drawnCards(s)).toContain('Sure Gamble');

    const pick = { type: 'RESOLVE_PROMPT' as const, player: 'runner' as const, promptId: seat.state.pendingPrompts[0].id, choice: { kind: 'effect_cards' as const, cardInstanceIds: ids.slice(0, 3) } };
    expect(seat.can(pick)).toBe(true);
    await seat.act(pick);
    expect(table.state.pendingPrompts).toEqual([]);
    expect(table.state.runner.stack).toHaveLength(Math.max(0, stack - 6) + 3);
    expect(table.state.removedFromGame).toHaveLength(Math.min(stack, 6) - 3);
  });

  it('the Corp sees its set-aside cards when R&D is empty', () => {
    const s = newGame();
    s.corp.rd = [];
    const card = createCardInstance(s, HEDGE_FUND);
    setAside(s, card, 'rd');
    s.pendingPrompts = [{ id: 'prompt-1', kind: 'effect_cards', side: 'corp', message: 'Choose 1.', candidateIds: [card.instanceId], min: 1, max: 1, source: { cardCode: HEDGE_FUND, instanceId: card.instanceId, step: 'pick', data: { held: [card.instanceId] } } }];
    const seat = seatOf(s, 'corp');
    expect(findCardAnywhere(seat.state, candidates(seat.state)[0])?.cardCode).toBe(HEDGE_FUND);
    expect(seat.state.corp.rd).toEqual([]);
  });
});
