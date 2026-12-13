import { afterEach, describe, expect, it } from 'vitest';
import type { GameAction, GameState } from '../src/core';
import { cardDef } from '../src/core';
import type { Agent } from '../src/ai/agent';
import { HeuristicCorpAI } from '../src/ai/corpAI';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { CORP_REPLY_O, CORP_REPLY_O0, STAGE0, imaginedRunner } from '../src/ai/runnerReply';
import { PLANNER, planTurn, runnerDecisionView } from '../src/ai/turnPlanner';
import { agentDecision, imaginedDecision, plan, pricing, withPricing } from '../src/ai/pricing';
import { withDiagnostics } from '../src/ai/diagnostics';
import { inDecision } from './helpers/pricing';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';

/**
 * Tree search stage 0 arm O (netrunner-ai/tree-search/stage0-brief.md rev 1.2): the imagined Runner with its planner on,
 * each of its decisions in its own frame (pricing imagined), its deals salted, R-270's cap in its planner, its view of
 * the Corp's hidden cards its own deal. Branch ai-tree-stage0 only (never merges).
 */

const cap = PLANNER.workCap.runner;
afterEach(() => {
  PLANNER.workCap.runner = cap;
  Object.assign(STAGE0, { mult: 1, arm: 'S' });
});

/** A Runner turn start (newGame, then the Runner's clicks) inside the Corp's frozen look-ahead frame when `inCorp`. */
const runnerBoard = (): GameState => {
  const s: GameState = structuredClone(newGame(1));
  startRunnerTurn(s);
  return s;
};
const inCorpLookahead = <T>(fn: () => T): T => inDecision(newGame(1), 'corp', () => withPricing({ frozen: true, decisionSeed: 99, leaves: [{ side: 'corp', plan: plan() }] }, fn));
const key = (s: GameState) => ({ hq: s.corp.hq.map(c => c.cardCode), rd: s.corp.rd.map(c => c.cardCode), stack: s.runner.stack.map(c => c.cardCode) });

describe('stage 0 arm O: the imagined Runner', () => {
  it("each Runner decision runs in its own frame (imagined, not frozen, no leaves, no seed); the sample's Corp is not wrapped", () => {
    const seen: unknown[] = [];
    const stub: Agent = {
      side: 'runner',
      chooseAction: () => {
        const p = pricing();
        seen.push({ imagined: p.imagined, frozen: p.frozen, leaves: p.leaves.length, seed: p.decisionSeed, root: p.rootSide, known: p.known.corp });
        return { type: 'END_TURN', player: 'runner' } as GameAction;
      },
    };
    inCorpLookahead(() => imaginedRunner(stub, 3).chooseAction(runnerBoard()));
    expect(seen).toEqual([{ imagined: 3, frozen: false, leaves: 0, seed: null, root: null, known: null }]);
    for (const side of [CORP_REPLY_O, CORP_REPLY_O0]) {
      const players = side.players({}, 0);
      expect(players.corp).toBeInstanceOf(HeuristicCorpAI);
      expect(players.runner).not.toBeInstanceOf(HeuristicRunnerAI);
    }
  });

  it("the nested ranking equals a top-level Runner's ranking on the same view", () => {
    const s = runnerBoard();
    const view = runnerDecisionView(s);
    // The agent's own entry (runnerAI.ts chooseAction: agentDecision), as GameRunner reaches it
    const rank = () => agentDecision('runner', () => new HeuristicRunnerAI({ planner: false }).rankMainActions(view).map(r => [JSON.stringify(r.action), r.score]));
    const top = rank();
    const nested = inCorpLookahead(() => imaginedDecision(0, rank));
    expect(nested).toEqual(top);
  }, 60000);

  it("its deals are its own: the imagined Runner's view deals other Corp cards and another stack than the real Runner's next view", () => {
    const s = runnerBoard();
    expect(s.corp.rd.length + s.corp.hq.length).toBeGreaterThan(20);
    const real = key(runnerDecisionView(s));
    const deal = () => key(runnerDecisionView(structuredClone(s)));
    const imagined = (k: number | null) => inCorpLookahead(() => (k === null ? deal() : imaginedDecision(k, deal)));
    const k0 = imagined(0);
    expect(k0.hq.join() !== real.hq.join() || k0.rd.join() !== real.rd.join()).toBe(true);
    expect(k0.stack.join()).not.toBe(real.stack.join());
    // Another sample, another deal; no flag, no salt
    expect(imagined(1)).not.toEqual(k0);
    expect(imagined(null)).toEqual(real);
  });

  it("masks the Corp's hidden cards: two boards differing only in which hidden card is in HQ and which in R&D get the same imagined decision", () => {
    const a = runnerBoard();
    const b = structuredClone(a);
    const h = b.corp.hq.findIndex(c => !c.runnerKnows);
    const r = b.corp.rd.findIndex(c => cardDef(c).type_code !== cardDef(b.corp.hq[h]).type_code);
    [b.corp.hq[h], b.corp.rd[r]] = [b.corp.rd[r], b.corp.hq[h]];
    expect(key(b).hq).not.toEqual(key(a).hq);
    // The pin that bites (R-D co-read S1): the view the planner-on path decides on deals the same Corp cards from both boards
    const view = (s: GameState) => inCorpLookahead(() => imaginedDecision(0, () => key(runnerDecisionView(structuredClone(s)))));
    expect(view(b)).toEqual(view(a));
    const decide = (s: GameState) => inCorpLookahead(() => JSON.stringify(imaginedRunner(new HeuristicRunnerAI({ planner: true }), 0).chooseAction(s)));
    expect(decide(b)).toBe(decide(a));
  }, 120000);

  it('rebuilds its memory from the engine marks at its first decision (an open root card is known)', () => {
    const s = runnerBoard();
    const code = [...s.corp.rd, ...s.corp.hq].map(c => c.cardCode).find(c => cardDef({ cardCode: c } as never).type_code === 'asset')!;
    const id = installCorpForTest(s, code, 'remote-9', true);
    const runner = new HeuristicRunnerAI({ planner: true });
    inCorpLookahead(() => imaginedRunner(runner, 0).chooseAction(s));
    expect(runner.knownCards().get(id)).toBe(code);
  }, 120000);

  it("R-270's cap holds in its planner: the Runner's meter opens in the imagined frame", () => {
    PLANNER.workCap.runner = 1;
    const s = runnerBoard();
    const ai = new HeuristicRunnerAI({ planner: false });
    const works: { side: string; capped: boolean }[] = [];
    withDiagnostics(d => {
      d.onWork = (_w, capped, side) => works.push({ side, capped });
      inCorpLookahead(() =>
        imaginedDecision(0, () =>
          agentDecision('runner', () => inDecision(s, 'runner', () => planTurn(s, 'runner', ai.rankMainActions(s), { rank: x => ai.rankMainActions(x), answer: x => ai.chooseAction(x), memory: { line: [] } }))),
        ),
      );
    });
    expect(works).toEqual([{ side: 'runner', capped: true }]);
  }, 60000);
});
