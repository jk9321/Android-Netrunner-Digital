import { getCardDefinition, type GameAction, type GameState } from '../../core';
import { certainRdMarks } from '../../core/engine/rdKnowledge';
import { pricing } from '../pricing';
import { stealEnd } from './read';
import type { EndBoard } from './walkWorth';

/**
 * MEASUREMENT ONLY, a scratch branch: Burner first when HQ, and R&D after it, can be got into. "Can" is the walk's own yes or
 * no (read.ts stealEnd's `reaches`), no number and no cut.
 */
export const BURNER = '34085';

/** The deciding Runner's own run on Burner: its walk is asked to get there first (inRun.ts). */
export const carry = { on: false };
export const carried = (state: GameState): boolean => carry.on && pricing().rootSide === 'runner' && state.activeRun?.eventCode === BURNER;
/** stealEnd's order of a run's lines (read.ts stealFirst) for a run with no breach: there first, then the most left. */
export const GOT_IN = 1000;
export const thereFirst = (e: EndBoard): number => (e.kind === 'breach' ? GOT_IN : 0) + e.pool + e.clicks + e.grip - e.tags;

const agenda = (code: string) => !!code && getCardDefinition(code).type_code === 'agenda';

/** An agenda the Runner knows sits where a run reaches it: the top of R&D by its marks, or a root card it has seen. */
function sureSteal(view: GameState, memory: ReadonlyMap<string, string>): boolean {
  const top = view.corp.rd.length > 0 && certainRdMarks(view).some(e => !e.n0 && e.lo === 0 && e.hi === 0 && agenda(e.code));
  if (top && stealEnd(view, 'rd').reaches) return true;
  return Object.entries(view.corp.servers).some(([id, sv]) => sv.root.some(c => agenda(memory.get(c.instanceId) ?? (c.isRezzed || c.faceUp || c.runnerKnows ? c.cardCode : '')) && stealEnd(view, id).reaches));
}

/** Why the rule plays or not at a main decision (the replay reads it). */
export function burnerFirst(view: GameState, legal: GameAction[], memory: ReadonlyMap<string, string>, lineUnderWay: () => boolean, paidPlay: (a: GameAction) => GameState | null): { play?: GameAction; why: string } {
  const action = legal.find(a => a.type === 'PLAY_OPERATION_OR_EVENT' && view.runner.grip.some(c => c.instanceId === a.cardInstanceId && c.cardCode === BURNER));
  if (!action || !view.corp.hq.length) return { why: action ? 'emptyHq' : 'none' };
  if (lineUnderWay()) return { why: 'stealLine' };
  if (sureSteal(view, memory)) return { why: 'sureSteal' };
  const paid = paidPlay(action);
  if (!paid) return { why: 'notPlayed' };
  const hq = stealEnd(paid, 'hq');
  if (!hq.reaches || !hq.end) return { why: 'hqClosed' };
  const after: GameState = { ...paid, runner: { ...paid.runner, credits: Math.min(paid.runner.credits, hq.end.pool) } };
  return stealEnd(after, 'rd').reaches ? { play: action, why: 'play' } : { why: 'rdClosed' };
}
