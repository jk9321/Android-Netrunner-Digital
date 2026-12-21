import { describe, expect, it } from 'vitest';
import '../src/ai';
import { HeuristicRunnerAI } from '../src/ai';
import { deadCopy, heldWorth } from '../src/ai/handValues';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { GameAction, GameState, cardDef, createCardInstance, executeAction } from '../src/core';
import { giveCard, newGame, runnerInstall, startRunnerTurn } from './helpers';

// R-416: a grip card whose install gains nothing (a unique card with a same-name copy active, rule 10.1.1 and the
// checkpoint 10.3.1d) is held at 0, below the hand floor, so a removal choice gives it up before a live card the floor
// also holds. A console of another name is not dead (installing it swaps the console, 3.8.5).
const CLASS_ACT = '26018';
const DREAMNET = '26095'; // unique resource
const BOOMERANG = '26075'; // unique hardware
const PINHOLE = '33013';
const CUPELLATION = '34080';
const MALANDRAGEM = '34081';
const BAHIA = '34030'; // Bahia Bands
const SURE_GAMBLE = '30030';
const HERMES = '34014'; // console
const BLING = '35006'; // console of another name

const ids = (a: GameAction): string[] => (a.type === 'RESOLVE_PROMPT' && 'cardInstanceIds' in a.choice ? a.choice.cardInstanceIds : []);
const titleOf = (s: GameState, id: string) => cardDef([...s.runner.grip, ...s.runner.stack].find(c => c.instanceId === id)!).title;

/** The Runner's turn with `installs` installed and the grip set to `grip`. */
function board(installs: string[], grip: string[]): GameState {
  let s: GameState = structuredClone(newGame(1));
  startRunnerTurn(s);
  for (const code of installs) s = structuredClone(runnerInstall(s, code)[0]);
  s.runner.grip = [];
  for (const code of grip) giveCard(s, 'runner', code);
  return s;
}

describe('R-416: a dead unique copy is held below the floor', () => {
  it('a hand-size discard throws the dead DreamNet, not a live card at the floor (700169 t10)', () => {
    const s = board([DREAMNET], [PINHOLE, BOOMERANG, CLASS_ACT, PINHOLE, DREAMNET, CUPELLATION]);
    s.runner.credits = 13;
    s.pendingPrompts = [{ id: 'r416-discard', kind: 'discard', side: 'runner', message: 'Discard down to hand size.', cards: [], count: 1 }] as never;
    const pick = ids(new HeuristicRunnerAI().chooseAction(s));
    expect(pick).toHaveLength(1);
    expect(titleOf(s, pick[0])).toBe('DreamNet');
  });

  it('The Class Act bottoms a dead copy it shows before a live card, in either order', () => {
    // its bottom prompt offers the cards the draw brought (the drawn one and the next): a second The Class Act is dead
    for (const order of [[CLASS_ACT, PINHOLE], [PINHOLE, CLASS_ACT], [CLASS_ACT, MALANDRAGEM], [BAHIA, CLASS_ACT], [DREAMNET, BOOMERANG], [BOOMERANG, DREAMNET]]) {
      const s = board([CLASS_ACT, DREAMNET], [PINHOLE, CUPELLATION]);
      const top = order.map(code => createCardInstance(s, code));
      s.runner.stack = [...top, ...s.runner.stack];
      s.runner.clicks = 3;
      s.runner.credits = 10;
      const a = executeAction(s, { type: 'DRAW_CARD', player: 'runner' });
      expect(a.pendingPrompts[0]?.kind).toBe('effect_cards');
      const dead = top.find(c => c.cardCode === CLASS_ACT || c.cardCode === DREAMNET)!;
      expect(ids(new HeuristicRunnerAI().chooseAction(a))).toEqual([dead.instanceId]);
    }
  });

  it('a live unique card keeps its floor; a dead copy is 0; a console of another name is not dead', () => {
    const s = board([DREAMNET, HERMES], [BOOMERANG, DREAMNET, BLING, HERMES]);
    const [boomerang, dreamnet, bling, hermes] = s.runner.grip;
    expect(deadCopy(s, boomerang)).toBe(false);
    expect(heldWorth(s, boomerang, 'runner')).toBeGreaterThanOrEqual(P(K.handFloor));
    expect(deadCopy(s, dreamnet)).toBe(true);
    expect(heldWorth(s, dreamnet, 'runner')).toBe(0);
    expect(deadCopy(s, hermes)).toBe(true);
    expect(deadCopy(s, bling)).toBe(false);
  });
});
