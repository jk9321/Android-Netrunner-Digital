/**
 * Installing a program at full memory from an effect's search prompt (Into the Depths): the Runner may trash
 * installed programs as part of the install, and must when the program would exceed their memory limit (rules
 * 8.5.6c). The seat answers from the player's own view, which has no `source.data`, so the trash-first answer must
 * still be offered there, and the plain answer must be refused with a reason instead of failing on Confirm.
 */
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, createCardInstance, executeAction, fromEngineAction, getLegalActions, newViewIds, stateFromView, viewFor } from '../src/core';
import { seatCan, seatReason } from '../src/ui/seatLegality';
import { answer, cont, giveCard, installIceForTest, keepGoing, newGame, play, startRunnerTurn } from './helpers';

const PROPELLER = '33027'; // 1 MU
const INTO_THE_DEPTHS = '33023';
const PALISADE = '30072';

const choose = (s: GameState, optionId: string) => keepGoing(answer(s, { kind: 'effect_choice', optionId }));

/** Into the Depths' search with 4 of 4 MU used and a program in the stack. */
function depthsSearchAtFullMemory(): { s: GameState; target: string; installed: string[] } {
  let s = newGame();
  s.corp.rd.push(...s.corp.hq.splice(0));
  installIceForTest(s, PALISADE, 'archives', false);
  startRunnerTurn(s);
  s.runner.credits = 20;
  const installed: string[] = [];
  for (let i = 0; i < 4; i++) {
    const c = createCardInstance(s, PROPELLER);
    c.isRezzed = true;
    s.runner.rig.programs.push(c);
    installed.push(c.instanceId);
  }
  s.runner.memoryUnitsUsed = 4;
  const target = createCardInstance(s, PROPELLER);
  s.runner.stack.unshift(target);
  s = play(s, 'runner', giveCard(s, 'runner', INTO_THE_DEPTHS));
  s = choose(s, 'archives');
  s = cont(cont(s));
  s = choose(s, 'search');
  return { s, target: target.instanceId, installed };
}

describe('Into the Depths: a program found at full memory installs by trashing programs first (rules 8.5.6c)', () => {
  it("the Runner's seat offers trashing first, refuses the plain install with a reason, and can always choose none", () => {
    const { s, target, installed } = depthsSearchAtFullMemory();
    const { view, ids } = viewFor(s, 'runner', newViewIds(), 'g');
    const seen = stateFromView(view);
    const legal = getLegalActions(s, 'runner').map(a => fromEngineAction(a, ids)).filter((a): a is GameAction => !!a);
    const p = seen.pendingPrompts[0];
    expect(p.kind).toBe('effect_cards');
    const vid = (id: string) => fromEngineAction({ type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_cards', cardInstanceIds: [id] } }, ids)!;
    const pick = (trashFirst?: string[]): GameAction => {
      const a = vid(target);
      if (a.type !== 'RESOLVE_PROMPT' || a.choice.kind !== 'effect_cards') throw new Error('not a pick');
      const viewTrash = trashFirst?.map(id => (vid(id) as { choice: { cardInstanceIds: string[] } }).choice.cardInstanceIds[0]);
      return { ...a, choice: { ...a.choice, ...(viewTrash ? { trashFirst: viewTrash } : {}) } };
    };
    // The plain install is refused, with the engine's words and no rule citation
    expect(seatCan(legal, 'runner', seen, pick())).toBe(false);
    expect(seatReason(legal, 'runner', seen, pick())).toBe('Trash installed programs first to make room for Propeller');
    // Trashing one program (the listed answer) or all four (the panel's "free MU" check, any number may go) is offered
    expect(seatCan(legal, 'runner', seen, pick([installed[0]]))).toBe(true);
    expect(seatCan(legal, 'runner', seen, pick(installed))).toBe(true);
    // Choosing none is always open
    expect(seatCan(legal, 'runner', seen, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_cards', cardInstanceIds: [] } })).toBe(true);
  });

  it('the engine installs it trashing all four programs, and Into the Depths carries on', () => {
    const { s, target, installed } = depthsSearchAtFullMemory();
    const p = s.pendingPrompts[0];
    const next = executeAction(s, { type: 'RESOLVE_PROMPT', player: 'runner', promptId: p.id, choice: { kind: 'effect_cards', cardInstanceIds: [target], trashFirst: installed } });
    expect(next.runner.rig.programs.map(c => c.instanceId)).toEqual([target]);
    expect(next.runner.memoryUnitsUsed).toBe(1);
  });
});
