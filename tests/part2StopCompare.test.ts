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
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameAction, GameState, activePrompt, cardDef, createCardInstance, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
 // corpPortOwners.ts fills the Corp ports the stop readings' simulations read
import { rezCandidates } from '../src/ai/playout';
import { letInValue, stopReadings } from '../src/ai/corp/rez';
import { runLine } from '../src/ai/runner/runLine';
import { clearHandCaches } from '../src/ai/handValues';
import { runLoss } from '../src/ai/corp/pools';
import { evaluate } from '../src/ai/evaluate';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { installCorpForTest, installIceForTest, newGame, setIdentity, startRunnerTurn } from './helpers';

const C = { SAM: '30069', HEDGE_FUND: '30075', RED_ROOM: '36045', LEO: '35035', BRAN: '30039', OFFWORLD: '30067', PALISADE: '30072', EVENT_HORIZON: '36058' };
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
    s = executeAction(s, pay ?? la.find(x => x.type === 'BIOROID_BREAK') ?? la.find(x => x.type === 'CONTINUE_RUN') ?? la.find(x => x.type === 'PASS') ?? la[0]);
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

/** The reviewPins board: Brân 1.0 rezzed on HQ (broken with the Runner's clicks), The Red Room on R&D with `rr` counters. */
function hqBoard(hq: string[], o: { clicks?: number; rr?: number; leo?: boolean; bran?: boolean; horizon?: boolean } = {}): GameState {
  return atApproach('hq', st => {
    if (o.leo ?? true) setIdentity(st, 'corp', C.LEO);
    if (o.clicks !== undefined) st.runner.maxClicks = o.clicks;
    if (o.bran ?? true) installIceForTest(st, C.BRAN, 'hq', true);
    if ((o.rr ?? 1) > 0) {
      const id = installCorpForTest(st, C.RED_ROOM, 'rd', true);
      st.corp.servers.rd.root.find(c => c.instanceId === id)!.tokens = { power: o.rr ?? 1 };
    }
    st.corp.hq = hq.map(code => createCardInstance(st, code));
  }, st => {
    // Event Horizon rezzed on HQ at the window, outermost (the Runner paid its subroutines)
    if (o.horizon) st.corp.servers.hq.ice.push(Object.assign(createCardInstance(st, C.EVENT_HORIZON), { isRezzed: true }));
  });
}
const codeOf = (s: GameState, a: GameAction | null) => (a?.type === 'USE_ABILITY' ? findCardAnywhere(s, a.cardInstanceId)?.cardCode ?? null : a?.type ?? null);
/** The Corp's answer at the window (chooseRez with the window's rez candidates). */
const stop = (s: GameState) => codeOf(s, new SimpleCorpAI().chooseRez!(structuredClone(s), rezCandidates(s, 'approach_server')));
const readings = (s: GameState) => Object.fromEntries(corpFrame(s, () => stopReadings(s)).map(r => [codeOf(s, r.action), r]));
const REPORT_HQ = [C.OFFWORLD, C.OFFWORLD, C.PALISADE, C.PALISADE, C.PALISADE, C.PALISADE];

describe('part 2: the hybrid (brief rev 2): LEO and Event Horizon priced, the others gated, the higher gain fires', () => {
  // Rev 1 S3's probe 2(b): The Red Room with 2 counters, an iceless HQ of three Send a Message, 1 click left. Its gate
  // (importance 12) fires, and the price is not asked to fire it
  it('probe 2(b): The Red Room with 2 counters, an iceless HQ, 1 click left: The Red Room fires', { timeout: T }, () => {
    const s = hqBoard([C.SAM, C.SAM, C.SAM], { clicks: 2, rr: 2, leo: false, bran: false });
    expect(s.runner.clicks).toBe(1);
    expect(stop(s)).toBe(C.RED_ROOM);
  });

  // Rev 1 M6 (F192): Brân and Event Horizon on HQ, the report's HQ, no click left: LEO (+1.91) against Event Horizon (its
  // ice and its later stops, stopCardKept) and The Red Room left out (no counter): LEO fires
  it('F192: Brân and Event Horizon on the report\'s HQ, 0 clicks: LEO against Event Horizon, LEO fires', { timeout: T }, () => {
    const s = hqBoard(REPORT_HQ, { rr: 0, horizon: true });
    expect(s.runner.clicks).toBe(0);
    const r = readings(s);
    expect(r[C.LEO].gain).toBeGreaterThan(Math.max(0, r[C.EVENT_HORIZON].gain));
    expect(stop(s)).toBe(C.LEO);
  });

  // Rev 1 S4 (iii), pin 4 rewritten: the built Event Horizon board (R-240), HQ with no agenda and the Runner out of
  // clicks (so the price decides, not the rerun gate): nothing to stop, the Corp keeps Event Horizon. The walk's line on
  // this board is reported, not pinned (R-240 and F198 stay open)
  it('pin 4: the built Event Horizon board, no agenda in HQ: the Corp keeps Event Horizon', { timeout: T }, () => {
    // R-240's built board (the red team's probe 3): Event Horizon rezzed on HQ, the Runner with 3 clicks and $13 pays its
    // two subroutines
    const s = atApproach('hq', st => {
      st.runner.maxClicks = 3;
      installIceForTest(st, C.EVENT_HORIZON, 'hq', true);
      st.corp.hq = [C.PALISADE, C.PALISADE].map(code => createCardInstance(st, code));
      st.runner.credits = 13;
    }, st => {
      st.runner.clicks = 0;
    });
    expect(readings(s)[C.EVENT_HORIZON].gain).toBeLessThanOrEqual(0);
    expect(stop(s)).toBe(null);
  });

  // Pin 7 (REV 2 ruling): a winning root set fires the stop. Wanted play for the gated cards (The Red Room's gate fires
  // at any importance a winning agenda gives); for LEO and Event Horizon a known residual under the rerun gate (F195):
  // with Runner clicks left, the remote open and no other stopper use, the priced use is kept though the steal wins
  const winning = (o: { leo?: boolean; rr?: number; horizon?: boolean }) =>
    atApproach('remote1', st => {
      if (o.leo) setIdentity(st, 'corp', C.LEO);
      installCorpForTest(st, C.SAM, 'remote1', false);
      st.runner.score = 7 - (cardDef(st.corp.servers.remote1.root[0]).agenda_points ?? 0);
      if (o.horizon) installIceForTest(st, C.EVENT_HORIZON, 'remote1', true);
      if (o.rr) {
        const id = installCorpForTest(st, C.RED_ROOM, 'hq', true);
        st.corp.servers.hq.root.find(c => c.instanceId === id)!.tokens = { power: o.rr };
      }
      st.runner.credits = 10;
    }, st => {
      if (o.leo) installIceForTest(st, C.BRAN, 'remote1', true);
    });
  it('pin 7: a winning root set, The Red Room (gated): it fires', { timeout: T }, () => {
    expect(stop(winning({ rr: 1 }))).toBe(C.RED_ROOM);
  });
  it.fails('pin 7, known residual (F195): a winning root set, LEO alone with Runner clicks left: LEO is kept', { timeout: T }, () => {
    const s = winning({ leo: true });
    expect(s.runner.clicks).toBeGreaterThan(0);
    expect(stop(s)).toBe(C.LEO);
  });
  it.fails('pin 7, known residual (F195): a winning root set, Event Horizon alone with Runner clicks left: it is kept', { timeout: T }, () => {
    const s = winning({ horizon: true });
    expect(s.runner.clicks).toBeGreaterThan(0);
    expect(stop(s)).toBe(C.EVENT_HORIZON);
  });
});

describe('part 2: the walk reads the stop costs (rev 1 S4 (i), C1, C2)', () => {
  // C2: a cold-cache gather on an Event Horizon board ends, and reads the trashed card's later stops (K.stopCardKept)
  it('C2: the Runner\'s walk on HQ behind a rezzed Event Horizon, cold caches: the line comes back', { timeout: T }, () => {
    const s0 = newGame(3);
    s0.runner.credits = 13;
    installIceForTest(s0, C.EVENT_HORIZON, 'hq', true);
    s0.corp.hq = [createCardInstance(s0, C.OFFWORLD), createCardInstance(s0, C.PALISADE)];
    startRunnerTurn(s0);
    clearHandCaches();
    const line = asSide('runner', () => inDecision(s0, 'runner', () => runLine(s0, 'hq', {})));
    expect(line).toBeTruthy();
    expect(typeof line.worth).toBe('number');
  });
});

