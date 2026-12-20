import { describe, expect, it } from 'vitest';
import { GameAction, GameState, createCardInstance } from '../src/core';
import { SIMPLE, SimpleCorpAI } from '../src/ai/simpleCorp';
import { isTerminalPlay } from '../src/ai/bestClick';
import { installIceForTest, newGame } from './helpers';

// Jeff 12-20 (The Man Who Seeks Pleasure, his game report-119 T9): a terminal operation ("After you resolve this
// operation, your action phase ends": Oppo Research 34055, its script's terminal fact) is the turn's last play, not its
// first; SIMPLE.terminalLast holds it back while 2+ clicks remain and offers it first on the last click.
const OPPO = '34055';
const HEDGE = '30051'; // Hedge Fund: not terminal

function board(clicks: number): GameState {
  const s = newGame();
  installIceForTest(s, '30072', 'hq');
  installIceForTest(s, '30072', 'rd');
  s.corp.hq = [createCardInstance(s, OPPO), createCardInstance(s, '30072')];
  s.corp.credits = 8;
  s.corp.clicks = clicks;
  s.activePlayer = 'corp';
  s.turnStep = null as GameState['turnStep'];
  s.runnerLastTurnStoleOrTrashed = true;
  return s;
}
const decide = (s: GameState, on: boolean): GameAction => {
  const saved = SIMPLE.terminalLast;
  SIMPLE.terminalLast = on;
  try {
    return new SimpleCorpAI({ search: false }).chooseAction(structuredClone(s));
  } finally {
    SIMPLE.terminalLast = saved;
  }
};
const oppoId = (s: GameState) => s.corp.hq[0].instanceId;

describe('SimpleCorpAI plays a terminal operation on its last click (terminalLast)', () => {
  it('reads the card script fact: Oppo Research is terminal, Hedge Fund is not', () => {
    const s = board(3);
    s.corp.hq.push(createCardInstance(s, HEDGE));
    expect(isTerminalPlay(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: oppoId(s) })).toBe(true);
    expect(isTerminalPlay(s, { type: 'PLAY_OPERATION_OR_EVENT', player: 'corp', cardInstanceId: s.corp.hq[2].instanceId })).toBe(false);
  });

  it('3 clicks left, nothing else in HQ: not Oppo Research first (v1 played it and lost 2 clicks)', () => {
    const s = board(3);
    s.corp.hq = s.corp.hq.slice(0, 1);
    expect(decide(s, true)).not.toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT', cardInstanceId: oppoId(s) });
    expect(decide(s, false)).toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT', cardInstanceId: oppoId(s) });
  });

  it('1 click left: Oppo Research (v1 installed the ice instead)', () => {
    const s = board(1);
    expect(decide(s, true)).toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT', cardInstanceId: oppoId(s) });
    expect(decide(s, false)).not.toMatchObject({ type: 'PLAY_OPERATION_OR_EVENT', cardInstanceId: oppoId(s) });
  });
});
