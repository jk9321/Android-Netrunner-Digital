import { describe, expect, it } from 'vitest';
import { GameAction, GameState, executeAction, getLegalActions } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { rezCandidates } from '../src/ai/playout';
import { installCorpForTest, newGame } from './helpers';

// Charlotte Caçador (34107): "When your turn begins, you may remove 1 hosted advancement counter to gain 4[credit] and draw
// 1 card." / "[trash], hosted advancement counter: Gain 3[credit]." Trash cost 2.
const CHARLOTTE = '34107';

function board(): { s: GameState; charlotte: string } {
  const s = newGame();
  s.corp.hq = [];
  s.turnNumber = 5;
  s.corp.credits = 12;
  const charlotte = installCorpForTest(s, CHARLOTTE, 'remote-9', true);
  s.corp.servers['remote-9'].root[0].advancementCounters = 1;
  return { s, charlotte };
}
const isCash = (a: GameAction | null, id: string) => a?.type === 'USE_ABILITY' && a.cardInstanceId === id;

/** The board where the Runner, on `credits`, has reached Charlotte's server and the Corp holds the last window before the breach. */
function atServer(credits: number): { s: GameState; charlotte: string } {
  const { s: start, charlotte } = board();
  let s = start;
  s.runner.credits = credits;
  s.corp.clicks = 0;
  s = executeAction(s, { type: 'END_TURN', player: 'corp' });
  for (let i = 0; i < 40 && !(s.activeRun && s.priority?.holder === 'corp' && s.priority.step === 'approach_server'); i++) {
    const side = s.pendingPrompts[0]?.side ?? s.priority?.holder ?? s.activePlayer;
    const legal = getLegalActions(s, side);
    s = executeAction(s, legal.find(a => a.type === 'INITIATE_RUN' && a.targetServerId === 'remote-9') ?? legal.find(a => a.type === 'PASS') ?? legal.find(a => a.type !== 'JACK_OUT')!);
  }
  return { s, charlotte };
}

describe('SimpleCorpAI: an asset that pays each turn is not cashed for less', () => {
  it('keeps Charlotte Caçador and her counter through its own turn', () => {
    const { s: start, charlotte } = board();
    const ai = new SimpleCorpAI({ search: false });
    const actions: GameAction[] = [];
    for (let s = start; s.activePlayer === 'corp' && actions.length < 20; s = executeAction(s, actions[actions.length - 1])) actions.push(ai.chooseAction(s));
    expect(getLegalActions(start, 'corp').some(a => isCash(a, charlotte))).toBe(true);
    expect(actions.some(a => isCash(a, charlotte))).toBe(false);
  });

  it('cashes her in the last window before the breach when the Runner can pay her trash cost', () => {
    const { s, charlotte } = atServer(5);
    expect(s.priority?.step).toBe('approach_server');
    expect(isCash(new SimpleCorpAI().chooseRez(s, rezCandidates(s, 'approach_server')), charlotte)).toBe(true);
  });

  it('keeps her when the Runner cannot pay', () => {
    const { s, charlotte } = atServer(1);
    expect(s.priority?.step).toBe('approach_server');
    expect(isCash(new SimpleCorpAI().chooseRez(s, rezCandidates(s, 'approach_server')), charlotte)).toBe(false);
  });
});
