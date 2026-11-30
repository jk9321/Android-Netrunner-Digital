import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, executeAction } from '../src/core';
import { Agent, HeuristicCorpAI, createAgent } from '../src/ai';

/**
 * A pin of the look-ahead (bug report #15's shape: the spare click goes to the held agenda, not to Hedge Fund). Position
 * from M0: deal 1001 turn 1, The Syndicate, 5 credits, 3 clicks, Hedge Fund in HQ (play 5, gain 9). The held line installs
 * Palisade and Superconducting Hub. The money step M1 (incomeLine.ts moneyPick, the counted pick for an econ operation that
 * netted credits) was deleted in untangle U3-del (Jeff 2026-11-30: a quiet override is deleted, not parked); econ
 * operations are now ordinary candidates of the order, weighed by the look-ahead.
 */
const position = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/money-1001-t1.json', import.meta.url), 'utf8'));

function turn(ai: Agent): { picks: string[]; credits: number } {
  const s0 = position();
  let s = s0;
  const picks: string[] = [];
  for (let i = 0; i < 12 && s.activePlayer === 'corp' && s.turnNumber === s0.turnNumber; i++) {
    const a: GameAction = ai.chooseAction(s);
    const id = (a as { cardInstanceId?: string }).cardInstanceId;
    const c = id ? s.corp.hq.find(x => x.instanceId === id) ?? Object.values(s.corp.servers).flatMap(v => v.root).find(x => x.instanceId === id) : undefined;
    picks.push(c ? `${a.type}:${cardDef(c).title}` : a.type);
    s = executeAction(s, a);
  }
  return { picks, credits: s.corp.credits };
}

// Under the order (Step 4 Stage C7, c3-tests-both.md A) the spare click advances Superconducting Hub (line 3, an agenda
// behind a server that holds, above line 4's operation)
describe('the spare click goes to the held agenda, not to Hedge Fund (bug report #15)', () => {
  it('the Normal Corp gives the spare click to the held agenda', { timeout: 120_000 }, () => {
    const t = turn(new HeuristicCorpAI({ synergy: true }));
    expect(t.picks.slice(0, 3)).toEqual(['INSTALL_CARD:Palisade', 'INSTALL_CARD:Superconducting Hub', 'ADVANCE_CARD:Superconducting Hub']);
    expect(t.picks).not.toContain('PLAY_OPERATION_OR_EVENT:Hedge Fund');
  });
  // The Hard Corp (search.ts, off in play): its spare click advanced the Hub before U3-del commit 1 and clicks for a credit
  // after it (4 and 6 credits at the turn's end); only the two installs are pinned
  it('the Hard Corp installs the same two cards first', { timeout: 120_000 }, () => {
    expect(turn(createAgent('corp', 'hard')).picks.slice(0, 2)).toEqual(['INSTALL_CARD:Palisade', 'INSTALL_CARD:Superconducting Hub']);
  });
});
