/**
 * Q6 inside a score turn (corp/core.ts, the scoreNow branch): where a line scores an agenda this turn (winNow.ts
 * scoreNowPlan), the money step's play (incomeLine.ts moneyPick) is the pick when the score still lands after it
 * (keepsScore), so the credits the line spends do not strand an econ operation the turn could cast first; where it would
 * cost the score, the line keeps the click.
 *
 * Rules (Comprehensive Rules v26.03): 5.2.6 playing an operation is a Corp action ([click]); 5.2.6f "[click], 1[credit]:
 * Advance 1 installed card"; 1.17.3a-c an agenda with advancement counters at or above its requirement may be scored,
 * which is not an action and costs no click. Hedge Fund: play 5[credit], gain 9[credit].
 */
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, actingSide, cardDef, executeAction } from '../src/core';
import { createAgent } from '../src/ai';
import { giveCard, installCorpForTest, installIceForTest, newGame } from './helpers';

/** Corp turn 1 of a starter game: R&D holds the hand, 3 clicks, 5 credits, Hedge Fund in HQ, Above the Law (3 to advance) in a remote behind two rezzed Palisades with `counters`. */
function position(counters: number): { s: GameState; agenda: string } {
  const s = structuredClone(newGame(1));
  s.corp.rd.push(...s.corp.hq.splice(0));
  s.corp.clicks = 3;
  s.corp.credits = 5;
  giveCard(s, 'corp', '30075'); // Hedge Fund
  const agenda = installCorpForTest(s, '30060', 'remote-1'); // Above the Law, 3 to advance, 2 points
  // Two rezzed Palisades: the remote holds, so the advance is the order's line 3, ahead of Hedge Fund's line 4
  installIceForTest(s, '30072', 'remote-1');
  installIceForTest(s, '30072', 'remote-1');
  s.corp.servers['remote-1'].root[0].advancementCounters = counters;
  return { s, agenda };
}

/** The Normal Corp plays out the rest of its turn: its picks (type and card) and the state at the end. */
function playTurn(start: GameState): { picks: string[]; end: GameState } {
  const corp = createAgent('corp', 'normal');
  let s = start;
  const picks: string[] = [];
  for (let i = 0; i < 30 && s.activePlayer === 'corp' && s.turnNumber === start.turnNumber && !s.winner && actingSide(s) === 'corp'; i++) {
    const a: GameAction = corp.chooseAction(s);
    const id = (a as { cardInstanceId?: string }).cardInstanceId;
    const c = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => v.root)].find(x => x.instanceId === id) : undefined;
    if (a.type !== 'RESOLVE_PROMPT') picks.push(c ? `${a.type}:${cardDef(c).title}` : a.type);
    s = executeAction(s, a);
  }
  return { picks, end: s };
}

describe('Q6 inside a score turn: the money play goes first where the score still lands', () => {
  it('two advances to score and a spare click: Hedge Fund first, then the score (ends on 7, not 3)', { timeout: 120_000 }, () => {
    const { s, agenda } = position(1);
    const { picks, end } = playTurn(s);
    expect(picks[0]).toBe('PLAY_OPERATION_OR_EVENT:Hedge Fund');
    expect(end.corp.scoreArea.some(c => c.instanceId === agenda)).toBe(true);
    expect(end.corp.credits).toBe(7);
  });

  it('three advances to score and three clicks: Hedge Fund would cost the score, so the line keeps every click', { timeout: 120_000 }, () => {
    const { s, agenda } = position(0);
    const { picks, end } = playTurn(s);
    expect(picks.slice(0, 3)).toEqual(['ADVANCE_CARD:Above the Law', 'ADVANCE_CARD:Above the Law', 'ADVANCE_CARD:Above the Law']);
    expect(end.corp.scoreArea.some(c => c.instanceId === agenda)).toBe(true);
  });
});
