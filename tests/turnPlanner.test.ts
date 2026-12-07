import { describe, expect, it } from 'vitest';
import { HeuristicCorpAI, HeuristicRunnerAI } from '../src/ai';
import { inDecision, ownHandValue } from '../src/ai/handValues';
import { PLANNER, planTurn } from '../src/ai/turnPlanner';
import { withDiagnostics } from '../src/ai/diagnostics';
import { isLegalAction } from '../src/core';
import { simulate } from '../src/ai/prompts';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';

describe('the whole-turn planner (Jeff, 2026-10-28; plan.turnPlanner)', () => {
  it('picks a legal move for each side from the rule-based AI’s best few', () => {
    const corp = newGame();
    const corpAI = new HeuristicCorpAI();
    const a = corpAI.chooseAction(corp);
    expect(isLegalAction(corp, a)).toBe(true);
    const runner = newGame();
    startRunnerTurn(runner);
    const r = new HeuristicRunnerAI().chooseAction(runner);
    expect(isLegalAction(runner, r)).toBe(true);
  });

  it('only chooses among the candidates it played out (the top few; the order adds its agenda and build slots only through the Corp agent\'s intake), and passes with one or none', () => {
    const s = newGame();
    const ai = new HeuristicCorpAI({ planner: false });
    const ranked = ai.rankMainActions(s);
    let played: string[] = [];
    const choice = withDiagnostics(d => {
      d.onCandidates = (_side, _values, actions) => { played = actions.map(a => JSON.stringify(a)); };
      // In the Corp's decision, as the agent asks it (corp/core.ts): the look-ahead's boards read the decision's root
      // (an ice's install servers are asked there once: handValues.ts iceServers)
      return inDecision(s, 'corp', () => planTurn(s, 'corp', ranked, { rank: x => ai.rankMainActions(x), answer: x => ai.chooseAction(x) }));
    });
    const top = ranked.filter(r => r.score > -Infinity && r.action.type !== 'END_TURN').slice(0, PLANNER.candidates).map(r => JSON.stringify(r.action));
    // The top few are always played; without an intake (passed by the Corp agent, corp/candidates.ts plannerIntake) nothing
    // is added: the planner's own builders went with the ranking (Step 4 Stage C7)
    for (const t of top) expect(played).toContain(t);
    expect(played.length).toBeLessThanOrEqual(PLANNER.candidates);
    expect(played).toContain(JSON.stringify(choice));
    expect(inDecision(s, 'corp', () => planTurn(s, 'corp', ranked.slice(0, 1), { rank: x => ai.rankMainActions(x), answer: x => ai.chooseAction(x) }))).toBeNull();
  });

  it('never learns a card it would draw in a playout', () => {
    const s = newGame();
    startRunnerTurn(s);
    const before = inDecision(s, 'runner', () => ownHandValue(s, 'runner'));
    new HeuristicRunnerAI().chooseAction(s);
    // The hand it knows is the same after planning: cards drawn in playouts were never noted as seen
    expect(inDecision(s, 'runner', () => ownHandValue(s, 'runner'))).toBeCloseTo(before);
  });
});

describe('the planner never clicks for 1 credit while a money card pays more for the click (Jeff, 2026-10-30)', () => {
  it('Regolith Mining License: three takes, not a click for a credit first', () => {
    let s = newGame();
    s.activePlayer = 'corp';
    s.corp.credits = 3; // with 3 credits and an empty HQ it used to click for a credit, then take twice
    s.corp.hq = [];
    const id = installCorpForTest(s, '30071', 'remote-1');
    const regolith = s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!;
    regolith.isRezzed = true;
    regolith.tokens.credit = 15;
    const ai = new HeuristicCorpAI();
    const turn: string[] = [];
    while (s.corp.clicks > 0 && turn.length < 4) {
      const action = ai.chooseAction(s);
      turn.push(action.type);
      const next = simulate(s, action);
      if (!next) break;
      s = next;
    }
    expect(turn).not.toContain('GAIN_CREDIT');
    expect(turn[0]).toBe('USE_ABILITY');
  });
});
