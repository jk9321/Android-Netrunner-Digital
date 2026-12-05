/**
 * Learned round 1 part 2 (Corp): the run stoppers' priced compare, narrow form (brief
 * netrunner-ai/learned-round-1/part2-corp-stop-compare-brief.md, rev 1 and the REV 2 rulings, the hybrid). Boards are
 * played in the engine to the Corp's window at the approach to the server (6.9.4e), as tests/runStopperEntries.test.ts
 * does, then edited on a structuredClone (RULE-NO-MUTATE-AFTER-LEGALITY).
 *
 * Card text (Comprehensive Rules v26.03 1.13 paid abilities, 9.2.8 hosted counters as a cost):
 *  - Perfect Recall (36035): "Hosted power counter: Reveal 1 card in HQ. The Runner cannot steal or trash copies of that
 *    card for the remainder of this run."
 */
import { describe, expect, it } from 'vitest';
import { GameState, activePrompt, cardDef, createCardInstance, executeAction, getLegalActions } from '../src/core';
import '../src/ai'; // corpAI.ts fills the Corp ports decideRez's simulations read
import { letInValue } from '../src/ai/corp/rez';
import { runLoss } from '../src/ai/corp/pools';
import { evaluate } from '../src/ai/evaluate';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';

const C = { SAM: '30069', HEDGE_FUND: '30075', RED_ROOM: '36045' };
const T = 60_000;

/** The Corp's window at the approach to `target` (6.9.4e) on a bare turn-7 board (runStopperEntries.test.ts's atApproach). */
function atApproach(target: string, before: (s: GameState) => void, after: (s: GameState) => void = () => {}): GameState {
  const s0 = newGame(3);
  s0.corp.hq = [];
  s0.runner.rig = { ...s0.runner.rig, programs: [], hardware: [], resources: [] };
  s0.runner.credits = 0;
  s0.corp.credits = 20;
  s0.turnNumber = 7;
  before(s0);
  startRunnerTurn(s0);
  let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: target });
  for (let i = 0; i < 30 && s.activeRun && !(s.activeRun.phase === 'approach_server' && s.priority?.holder === 'corp'); i++) {
    const p = activePrompt(s);
    const la = getLegalActions(s, p ? p.side : s.priority?.holder ?? 'runner');
    const pay = la.find(x => x.type === 'RESOLVE_PROMPT' && 'optionId' in x.choice && x.choice.optionId === 'pay');
    s = executeAction(s, pay ?? la.find(x => x.type === 'CONTINUE_RUN') ?? la.find(x => x.type === 'PASS') ?? la[0]);
  }
  expect([s.activeRun?.server, s.activeRun?.phase, s.priority?.holder]).toEqual([target, 'approach_server', 'corp']);
  const board = structuredClone(s);
  after(board);
  return board;
}

const corpFrame = <R>(s: GameState, f: () => R): R => asSide('corp', () => inDecision(s, 'corp', f));

describe('part 2: the let-in owner (letInValue)', () => {
  it('pin 6 (commit 2): a protected title is not stolen; runLoss reads its copies as a non-agenda (the pool keeps its size)', { timeout: T }, () => {
    const s = atApproach('remote1', st => {
      installCorpForTest(st, C.SAM, 'remote1', false);
      st.corp.hq = [createCardInstance(st, C.SAM), createCardInstance(st, C.HEDGE_FUND)];
    });
    const title = cardDef(s.corp.servers.remote1.root[0]).title;
    const open = corpFrame(s, () => letInValue(s))!;
    const prot = structuredClone(s);
    prot.activeRun!.protectedTitles = [title];
    const shut = corpFrame(prot, () => letInValue(prot))!;
    // Unprotected, the root agenda is stolen; protected, the run takes only what runLoss reads with no SAM anywhere
    expect(shut).toBeGreaterThan(open);
    const swapped = structuredClone(prot);
    for (const c of [...swapped.corp.hq, ...swapped.corp.servers.remote1.root]) if (c.cardCode === C.SAM) c.cardCode = C.HEDGE_FUND;
    const want = corpFrame(prot, () => evaluate(prot, 'corp') - runLoss(swapped));
    expect(shut).toBeCloseTo(want, 6);
    expect(prot.corp.hq.map(c => c.cardCode)).toEqual([C.SAM, C.HEDGE_FUND]); // the board itself is not touched
  });

  it('F184 (commit 3): a central run is valued with the run over and the turn handed on, as a stop after-board is', { timeout: T }, () => {
    // A Red Room with a counter on another server gives the Corp a window at the approach (6.9.4e)
    const s = atApproach('hq', st => {
      st.corp.hq = [createCardInstance(st, C.SAM), createCardInstance(st, C.HEDGE_FUND)];
      const id = installCorpForTest(st, C.RED_ROOM, 'remote2', true);
      st.corp.servers.remote2.root.find(c => c.instanceId === id)!.tokens = { power: 1 };
    });
    for (const clicks of [0, 2]) {
      const b = structuredClone(s);
      b.runner.clicks = clicks;
      const over = { ...b, activeRun: null, ...(clicks === 0 ? { activePlayer: 'corp' as const } : {}) };
      expect(corpFrame(b, () => letInValue(b))).toBeCloseTo(corpFrame(b, () => evaluate(over, 'corp') - runLoss(b)), 6);
    }
  });
});
