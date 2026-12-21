/**
 * Pins for the external review of the Corp AI of 2026-11-19 (/mnt/project-files/audits/2026-11-19-gemini-corp-review/
 * report.md; the AI Coordinator's check beside it, coordinator-check.md; brief netrunner-ai/review-fixes-1119/
 * brief-pins.md). Each claim's board is built here, reproduced on our side, and pinned known-failing (`it.fails`, the
 * RIGHT outcome asserted last) with a mirror that passes today and must keep passing after the fix. The truth for a hold
 * question is the engine oracle (scripts/stage-d/hold-oracle.ts: the Runner's turn or run played in the engine) or a game
 * played by GameRunner. Where the report's own board does not reproduce, the test says so and what was seen.
 *
 * Bundles (coordinator-check.md, "Ruling"): H the hold count's inputs (corp/hold.ts, runs.ts), R rez and rez money
 * (corp/rez.ts, corp/rezMoney.ts), P placement wiring (corp/placement.ts, corp/candidates.ts; counted before any fix).
 *
 * Rules (Comprehensive Rules v26.03, each checked in the PDF): 1.2.2 a "cannot" wins; 3.9.5b an icebreaker's strength
 * boost lasts the current encounter; 5.2.7 the Runner's basic actions (credit, draw, remove a tag for a click and 2
 * credits); 5.6.3d the Corp's turn ends ("when a turn ends" triggers: Lycian's derez); 6.4.3 and 6.9.2b the Corp rezzes
 * ice as it is approached; 6.5.8a-b a bypass happens at the start of an encounter, and then the subroutines neither break
 * nor resolve; 6.8.5 durations "until the end of the run" expire at 6.9.6d (Tread Lightly's rez cost); 6.9.3a-c the
 * encounter begins, its paid ability window, then its subroutines resolve; 10.4.4 more damage than the grip flatlines.
 */
import { describe, expect, it, vi } from 'vitest';
import { GameAction, GameState, activePrompt, cardDef, createCardInstance, executeAction, findCardAnywhere, getLegalActions } from '../src/core';
import { createAgent } from '../src/ai';
import { rezCandidates } from '../src/ai/playout';
import { runStands, serverHold } from '../src/ai/corp/hold';
import { rezMoney } from '../src/ai/corp/rezMoney';
import { agendasUnseen } from '../src/ai/corp/pools';
import { stopReadings } from '../src/ai/corp/rez';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { oracleGetsIn } from '../scripts/stage-d/hold-oracle';
import { giveCard, installCorpForTest, installIceForTest, installProgramForTest, newGame, runIntoFirstIce, setIdentity, startRunnerTurn } from './helpers';
import { RunFlag, runFlag } from '../src/core/engine/flags';

/**
 * Every rest-of-turn keep spendsKept asks (rezMoney with `restOfTurn`) is recorded with the Runner's credits it was
 * handed (AI-SPENDS-KEPT-FLOOR-NEED). The wrapper only records: every call goes on to the real rezMoney unchanged.
 */
const restCredits: number[] = [];
vi.mock('../src/ai/corp/rezMoney', async orig => {
  const m = await orig<typeof import('../src/ai/corp/rezMoney')>();
  return {
    ...m,
    rezMoney: (s: GameState, o?: Parameters<typeof m.rezMoney>[1]) => {
      if (o?.restOfTurn) restCredits.push(o.restOfTurn.runnerCredits);
      return m.rezMoney(s, o);
    },
  };
});

const C = {
  PALISADE: '30072', CLEAVER: '30006', LAMP: '35080', KNICKKNACK: '35033', LOBISOMEM: '34090', AUDREY: '34004',
  MALANDRAGEM: '34081', TREAD: '30012', SACI: '34017', AIRCHECK: '36018', PHAROS: '30063', MYCOWEB: '35053', LYCIAN: '34100',
  BALLISTA: '30062', WHITESPACE: '30074', SLEIPNIR: '36030', UNITY: '30026', LEO: '35035', RED_ROOM: '36045', BRAN: '30039',
  OFFWORLD: '30067', SAM: '30069', REGOLITH: '30071', MANEGARM: '30042',
};
const T = 120_000;

/** A Corp turn-7 board (as tests/holdWalk.test.ts): empty rig and HQ, the Runner at $0 and 4 clicks, the Corp at $20. */
function board(setup: (s: GameState) => void): GameState {
  const s = newGame(3);
  s.corp.hq = [];
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = 0;
  s.corp.credits = 20;
  s.turnNumber = 7;
  setup(s);
  return s;
}
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));
const nextTurn = (s: GameState, server: string, corp = s.corp.credits) => inCorp(s, () => serverHold(s, server, { when: 'runnerTurn', corpCredits: corp }));
/** The oracle on the Runner's whole next turn (retries on: a failed run may be followed by another), rezzing `rez`. */
const turnTruth = (s: GameState, server: string, rez: string[] | null) => oracleGetsIn(s, server, 'runnerTurn', rez ?? [], undefined, undefined, true).answer;
const verdict = (s: GameState, server: string) => inCorp(s, () => runStands(s, server)!.verdict());
const resource = (s: GameState, code: string) => {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  s.runner.rig.resources.push(c);
};
/** The engine answers the open prompt with the option `id`. */
const choose = (s: GameState, id: string): GameState => {
  const p = activePrompt(s)!;
  const a = getLegalActions(s, p.side).find(x => x.type === 'RESOLVE_PROMPT' && 'optionId' in x.choice && x.choice.optionId === id);
  expect(a).toBeDefined();
  return executeAction(s, a!);
};

describe('bundle H: the hold count\'s inputs (known-failing until the bundle H fix)', () => {
  // AI-HOLD-KNICKKNACK-MOVED. "Knickknack" O'Brian (35033): "The first time each turn a run begins, you may trash 1 of
  // your other installed cards. If you do, gain credits equal to its printed install cost and draw 1 card." The walk's
  // runBegins (corp/hold.ts) gains the credits without setting `moved`, so ended() cuts the retry after a failed first
  // run that was paid by Knickknack. Lamplighter (35080, sentry): "Give the Runner 1 tag unless they pay 3. / End the run
  // if the Runner is tagged."
  const knick = (program: string, withKnick = true) =>
    board(st => {
      installIceForTest(st, C.LAMP, 'remote1', true);
      if (withKnick) resource(st, C.KNICKKNACK);
      installProgramForTest(st, program);
      st.runner.tags = 1;
      st.runner.maxClicks = 3;
    });
  // The report's board ($0, 1 tag, 3 clicks, Cleaver printed 3) does NOT reproduce: its line (run: +3, ended; clear the
  // tag: $1; run) reaches Lamplighter's first subroutine with $1 against 3, is tagged and ended (5.2.7, 9.8.7). The walk
  // says holds and the engine agrees: there the cut costs nothing.
  it("Knickknack, the report's board (Cleaver, printed 3): holds, and the engine agrees (not reproduced as written)", { timeout: T }, () => {
    const s = knick(C.CLEAVER);
    expect(nextTurn(s, 'remote1').holds).toBe(true);
    expect(turnTruth(s, 'remote1', [])).toBe('holds');
  });
  // Reproduced with a larger card to trash: Lobisomem (34090, printed 8, a code gate breaker that cannot touch
  // Lamplighter). Run 1: Knickknack trashes it for 8, tagged, ended. Click 2: clear the tag (8 -> 6). Click 3: run, pay 3,
  // untagged, in. No line without the retry exists (3 clicks: two credits and a tag clear leave no click to run).
  it('Knickknack with Lobisomem (printed 8), $0, 1 tag, 3 clicks: does not hold (the engine gets in)', { timeout: T }, () => {
    const s = knick(C.LOBISOMEM);
    expect(turnTruth(s, 'remote1', [])).toBe('getsIn');
    expect(nextTurn(s, 'remote1').holds).toBe(false);
  });
  it('Knickknack mirror: the same board without Knickknack holds, and the engine agrees', { timeout: T }, () => {
    const s = knick(C.LOBISOMEM, false);
    expect(nextTurn(s, 'remote1').holds).toBe(true);
    expect(turnTruth(s, 'remote1', [])).toBe('holds');
  });

  // AI-HOLD-AUDREY-EMPTY-GRIP. Audrey v2 (34004): "Hosted virus counter: Break up to 2 subroutines. / Trash 1 card from
  // your grip: +3 strength." breakPlans (runs.ts) drops Audrey's plan when the grip is short now, so the walk never sees a
  // draw (5.2.7) made before the run. Rezzed Palisade on HQ (strength 2: one grip card for +3), 2 virus counters, 4 clicks.
  const audrey = (grip: number, stack: number) =>
    board(st => {
      installIceForTest(st, C.PALISADE, 'hq', true);
      const id = installProgramForTest(st, C.AUDREY);
      st.runner.rig.programs.find(c => c.instanceId === id)!.tokens = { virus: 2 };
      const cards = [...st.runner.grip, ...st.runner.stack];
      st.runner.grip = cards.slice(0, grip);
      st.runner.stack = cards.slice(grip, grip + stack);
    });
  it('Audrey v2, grip 0, 25 cards in the stack, 4 clicks: HQ does not hold (draw, then run)', { timeout: T }, () => {
    const s = audrey(0, 25);
    expect(turnTruth(s, 'hq', [])).toBe('getsIn');
    expect(nextTurn(s, 'hq').holds).toBe(false);
  });
  it('Audrey mirror: grip 0 and nothing to draw holds; grip 1 does not (the walk and the engine agree)', { timeout: T }, () => {
    const empty = audrey(0, 0);
    expect(nextTurn(empty, 'hq').holds).toBe(true);
    expect(turnTruth(empty, 'hq', [])).toBe('holds');
    const one = audrey(1, 25);
    expect(nextTurn(one, 'hq').holds).toBe(false);
    expect(turnTruth(one, 'hq', [])).toBe('getsIn');
  });

  // AI-HOLD-BOOST-LEAK. walkBoard (corp/hold.ts) prices every ice with the board as it stands, so the encounter's boosts
  // (run.encounter.boosts, read by breakerStrength) price the ice further in too; a boost lasts the encounter only
  // (3.9.5b). Two rezzed Palisades on remote1 (strength 4), Cleaver (3), $4: the Runner boosts once (2) and breaks (1)
  // the outer one, $1 left; the inner one asks 2 + 1 = 3. The engine state is played, not edited.
  const boosted = () => {
    const s0 = board(st => {
      installIceForTest(st, C.PALISADE, 'remote1', true);
      installIceForTest(st, C.PALISADE, 'remote1', true);
      installProgramForTest(st, C.CLEAVER);
      st.runner.credits = 4;
    });
    let s = runIntoFirstIce(s0, 'remote1');
    const cleaver = s.runner.rig.programs[0].instanceId;
    s = executeAction(s, { type: 'BOOST_BREAKER', player: 'runner', breakerInstanceId: cleaver });
    s = executeAction(s, { type: 'BREAK_SUBROUTINE', player: 'runner', breakerInstanceId: cleaver, subroutineIndices: [0] });
    expect([s.activeRun?.phase, s.activeRun?.icePosition, s.runner.credits]).toEqual(['encounter_ice', 1, 1]);
    expect(s.activeRun!.encounter!.boosts).toEqual({ [cleaver]: 1 });
    return s;
  };
  it('boost leak: mid-encounter on the outer Palisade, boosted, $1 left: the run stands "out"', { timeout: T }, () => {
    const s = boosted();
    expect(oracleGetsIn(s, 'remote1', 'thisRun', []).answer).toBe('holds');
    expect(verdict(s, 'remote1')).toBe('out');
  });
  it('boost leak mirror: the same encounter with the boost taken off stands "out"', { timeout: T }, () => {
    const s = structuredClone(boosted());
    s.activeRun!.encounter!.boosts = {};
    expect(verdict(s, 'remote1')).toBe('out');
  });

  // AI-HOLD-RESOLVING-BYPASS. runQuestion (corp/hold.ts) asks bypassesAhead of the ice from the Runner's position inward,
  // the encountered ice included, so a rig bypass still on the table skips the ice being encountered. Malandragem
  // (34081): "Once per turn -> When you encounter a piece of ice, if its strength is 3 or less, you may remove 1 hosted
  // power counter to bypass it." It triggers as the encounter begins (6.9.3a; 6.5.8a-b: a bypass then means the
  // subroutines never break or resolve); declined, the encounter goes on to its paid ability window (6.9.3b) and its
  // subroutines (6.9.3c). Rezzed Palisade on HQ (strength 2), no breaker, $0. The engine state is played: the run, the
  // bypass prompt, "No".
  const declined = (withMalandragem = true) => {
    const s0 = board(st => {
      installIceForTest(st, C.PALISADE, 'hq', true);
      if (withMalandragem) installProgramForTest(st, C.MALANDRAGEM);
      st.runner.rig.programs.forEach(c => (c.tokens = { power: 2 }));
    });
    startRunnerTurn(s0);
    let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    s = executeAction(s, { type: 'CONTINUE_RUN', player: 'runner' });
    if (withMalandragem) {
      expect(JSON.stringify(activePrompt(s))).toContain(`"cardCode":"${C.MALANDRAGEM}"`);
      s = choose(s, 'no');
    }
    expect([s.activeRun?.phase, s.activeRun?.encounter?.resolvingIndex, activePrompt(s)]).toEqual(['encounter_ice', null, undefined]);
    return s;
  };
  it('resolving bypass: Malandragem declined, Palisade encountered and unbroken: the run stands "out"', { timeout: T }, () => {
    const s = declined();
    expect(oracleGetsIn(s, 'hq', 'thisRun', []).answer).toBe('holds');
    expect(verdict(s, 'hq')).toBe('out');
  });
  // The report's own state: the same, with the subroutine resolving (resolvingIndex 0, set by hand: Palisade's one
  // subroutine resolves at once in the engine, so the window is never open there)
  it("resolving bypass, the report's state (Palisade's subroutine resolving): \"out\"", { timeout: T }, () => {
    const s = structuredClone(declined());
    s.activeRun!.encounter!.resolvingIndex = 0;
    expect(verdict(s, 'hq')).toBe('out');
  });
  it('resolving bypass mirror: the same run without Malandragem stands "out"', { timeout: T }, () => {
    expect(verdict(declined(false), 'hq')).toBe('out');
  });

  // AI-HOLD-RUNNER-TURN-ACTIVERUN. serverHold strips the run under way (afterRun) for 'restOfTurn' only, so a
  // 'runnerTurn' question asked during a run reads this run's rez cost increase as next turn's. Tread Lightly (30012):
  // "Run any server. During that run, the rez cost of each piece of ice is increased by 3." (6.8.5: it expires with the
  // run.) Unrezzed Palisade on R&D (rez 3), a rezzed one on HQ; the Runner plays Tread Lightly on HQ.
  const treadRun = (tread: boolean) => {
    const s0 = board(st => {
      installIceForTest(st, C.PALISADE, 'rd', false);
      installIceForTest(st, C.PALISADE, 'hq', true);
      st.runner.credits = 1;
    });
    startRunnerTurn(s0);
    if (!tread) return executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    const id = giveCard(s0, 'runner', C.TREAD);
    return choose(executeAction(s0, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: id }), 'hq');
  };
  const nextTurnCosts = (s: GameState) => inCorp(s, () => [serverHold(s, 'rd', { when: 'runnerTurn', corpCredits: Infinity }).rezCost, rezMoney(s).keep]);
  it("run-turn rez cost: during Tread Lightly's run, next turn's R&D rez cost and keep are the board's after the run (3, 3)", { timeout: T }, () => {
    const s = treadRun(true);
    expect(runFlag(s, RunFlag.iceRezCostIncrease)).toBe(3);
    expect(nextTurnCosts({ ...s, activeRun: null })).toEqual([3, 3]);
    expect(nextTurnCosts(s)).toEqual([3, 3]);
  });
  it('run-turn rez cost mirror: during a plain run they are 3 and 3, as after it', { timeout: T }, () => {
    const s = treadRun(false);
    expect(runFlag(s, RunFlag.iceRezCostIncrease)).toBe(0);
    expect(nextTurnCosts(s)).toEqual([3, 3]);
    expect(nextTurnCosts({ ...s, activeRun: null })).toEqual([3, 3]);
  });

  // AI-HOLD-MINOR-GAPS (1), Saci with the pool locked. Saci (34017): "Whenever host ice is rezzed or derezzed, gain 3."
  // Aircheck (36018): "Place 4 on this event. While this event is active, you can spend hosted credits, and you cannot
  // lose or spend credits from your credit pool. Run HQ or R&D." (1.2.2: the "cannot" wins, so Saci's 3 go to a pool
  // that cannot be spent). Walk.approach subtracts Saci's pay from the need whatever the lock. Unrezzed Pharos on HQ
  // (strength 5; "Give the Runner 1 tag. / End the run. / End the run."; Cleaver 2 boosts for 4 and one break for 1 = 5
  // against Aircheck's 4), Saci on it; the Runner plays Aircheck on HQ and the Corp rezzes Pharos as it is approached.
  const aircheck = (withSaci: boolean) => {
    let pharos = '';
    const s0 = board(st => {
      pharos = installIceForTest(st, C.PHAROS, 'hq', false);
      installProgramForTest(st, C.CLEAVER);
      if (withSaci) {
        const c = createCardInstance(st, C.SACI);
        c.isRezzed = true;
        c.hostedOnId = pharos;
        st.runner.rig.programs.push(c);
      }
      st.runner.credits = 1;
    });
    startRunnerTurn(s0);
    const id = giveCard(s0, 'runner', C.AIRCHECK);
    const s = choose(executeAction(s0, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: id }), 'hq');
    expect([s.activeRun?.phase, runFlag(s, RunFlag.poolLocked), s.runner.credits]).toEqual(['approach_ice', 1, 0]);
    return { s, pharos };
  };
  const thisRunWith = (s: GameState, rez: string) => inCorp(s, () => serverHold(s, 'hq', { when: 'thisRun', mustRez: [rez], further: false }));
  it('Saci with the pool locked (Aircheck): Pharos rezzed holds this run', { timeout: T }, () => {
    const { s, pharos } = aircheck(true);
    expect(oracleGetsIn(s, 'hq', 'thisRun', [pharos]).answer).toBe('holds');
    expect(thisRunWith(s, pharos).holds).toBe(true);
  });
  it('Saci mirror: no Saci, Pharos rezzed holds this run (the walk and the engine agree)', { timeout: T }, () => {
    const { s, pharos } = aircheck(false);
    expect(thisRunWith(s, pharos).holds).toBe(true);
    expect(oracleGetsIn(s, 'hq', 'thisRun', [pharos]).answer).toBe('holds');
  });

  // AI-HOLD-MINOR-GAPS (3), a lender derezzed at the turn's end. Mycoweb (35053): "Resolve 1 subroutine on a rezzed
  // sentry." lenderViews (corp/hold.ts) counts a lender on a server it does not walk as rezzed as it stands now. Lycian
  // Multi-Munition (34100), rezzed as sentry and barrier on HQ: "[subroutine] If this ice is a barrier, gain 1 and end
  // the run." and "When a turn ends, derez this ice": it is derezzed as the Corp's turn ends (5.6.3d), so on the Runner's
  // turn Mycoweb has nothing to borrow. Rezzed Mycoweb alone on remote1, Archives empty, the Runner with no program.
  const lender = (code: string | null) =>
    board(st => {
      installIceForTest(st, C.MYCOWEB, 'remote1', true);
      if (code) {
        const id = installIceForTest(st, code, 'hq', true);
        if (code === C.LYCIAN) st.corp.servers.hq.ice.find(c => c.instanceId === id)!.chosenSubtypes = ['sentry', 'barrier'];
      }
      st.corp.archives.faceUp = [];
      st.corp.archives.faceDown = [];
    });
  it('lender: Lycian (sentry, barrier) on HQ is derezzed by the Runner\'s turn: Mycoweb does not hold', { timeout: T }, () => {
    const s = lender(C.LYCIAN);
    expect(turnTruth(s, 'remote1', [])).toBe('getsIn');
    expect(nextTurn(s, 'remote1').holds).toBe(false);
  });
  it('lender mirror: Ballista (stays rezzed; "Trash 1 installed program or end the run", no program) lends: holds, and the engine agrees', { timeout: T }, () => {
    const s = lender(C.BALLISTA);
    expect(nextTurn(s, 'remote1').holds).toBe(true);
    expect(turnTruth(s, 'remote1', [])).toBe('holds');
  });
});

describe('bundle R: rez and rez money (LEO and the empty R&D pass since ai-rez-fixes; the two Whitespace pins stay known-failing by Jeff\'s card of 2026-11-20 03:51Z)', () => {

  // AI-RUN-STOPPER-LEO-BLOCKS-OTHERS. runStopper (corp/rez.ts) returns null as soon as LEO's trash is legal and not worth
  // it, and never reaches The Red Room. LEO Construction (35035): "Once per turn -> Trash 1 rezzed bioroid card in the
  // root of or protecting the attacked server: End the run." The Red Room (36045): "Hosted power counter: End the run.
  // Use this ability only during a run against another server." Rezzed Brân 1.0 on HQ (the Runner breaks its three
  // subroutines with its three clicks, "Lose [click]"), The Red Room on R&D with 1 counter; the window is the Corp's at
  // the approach to HQ (6.9.4e). Played in the engine.
  const atHq = (leo: boolean, hq: string[], clicks?: number) => {
    const s0 = board(st => {
      if (leo) setIdentity(st, 'corp', C.LEO);
      if (clicks !== undefined) st.runner.maxClicks = clicks;
      installIceForTest(st, C.BRAN, 'hq', true);
      const rr = installCorpForTest(st, C.RED_ROOM, 'rd', true);
      st.corp.servers.rd.root.find(c => c.instanceId === rr)!.tokens = { power: 1 };
      st.corp.hq = hq.map(code => createCardInstance(st, code));
    });
    startRunnerTurn(s0);
    let s = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    for (let i = 0; i < 30 && s.activeRun && !(s.activeRun.phase === 'approach_server' && s.priority?.holder === 'corp'); i++) {
      const p = activePrompt(s);
      const la = getLegalActions(s, p ? p.side : s.priority?.holder ?? 'runner');
      s = executeAction(s, la.find(x => x.type === 'BIOROID_BREAK') ?? la.find(x => x.type === 'CONTINUE_RUN') ?? la.find(x => x.type === 'PASS') ?? la[0]);
    }
    expect([s.activeRun?.phase, s.priority?.holder]).toEqual(['approach_server', 'corp']);
    return s;
  };
  const stopper = (s: GameState) => {
    const a = createAgent('corp').chooseRez!(structuredClone(s), rezCandidates(s, 'approach_server')) as (GameAction & { cardInstanceId?: string }) | null;
    return a?.type === 'USE_ABILITY' ? findCardAnywhere(s, a.cardInstanceId!)?.cardCode ?? null : a?.type ?? null;
  };
  const REPORT_HQ = [C.OFFWORLD, C.OFFWORLD, C.PALISADE, C.PALISADE, C.PALISADE, C.PALISADE];
  const usableOn = (s: GameState) => getLegalActions(s, 'corp').flatMap(a => (a.type === 'USE_ABILITY' ? [findCardAnywhere(s, a.cardInstanceId)?.cardCode] : []));
  /** Each legal stopper's stopGain on the board (corp/rez.ts stopReadings, chooseStop's reading), by card code. */
  const gains = (s: GameState) =>
    Object.fromEntries(inCorp(s, () => stopReadings(s)).map(r => [r.action.type === 'USE_ABILITY' ? findCardAnywhere(s, r.action.cardInstanceId)?.cardCode : '?', r.gain]));
  // Learned round 1 part 2 (brief rev 2, the hybrid; Jeff 2026-12-05 "price them, LEO wins ties"): LEO is priced (stopGain
  // above 0), The Red Room keeps its gate (importance 6: the report's HQ is 7), and of those that fire the higher stopGain
  // fires. Pins 1-3 of rev 1 replace R-253's three (LEO's trash kept at 2 clicks; LEO on the report's board; LEO on 3 SAM).
  // Pin 2: the report's HQ, the Runner with 6 clicks, so 2 are left at the approach. HQ, with Brân trashed, holds nothing
  // for the rest of the turn, but The Red Room is another use left for HQ (S3), so LEO is priced (+0.59) and The Red Room's
  // higher gain fires
  it("part 2 pin 2: LEO with The Red Room, the report's HQ and 2 clicks left: The Red Room's higher gain fires", { timeout: T }, () => {
    const s = atHq(true, REPORT_HQ, 6);
    expect(s.runner.clicks).toBe(2);
    expect(usableOn(s).sort()).toEqual([C.LEO, C.RED_ROOM].sort());
    const g = gains(s);
    expect(g[C.RED_ROOM]).toBeGreaterThan(g[C.LEO]);
    expect(stopper(s)).toBe(C.RED_ROOM);
  });
  // Pin 1: the report's board itself (2 Offworld Office, 4 Palisade, no click left): both fire, The Red Room by 2.74 (its
  // spent counter at evaluate's own counterWorth, rev 1 S1: runLoss 5.33 less 2.00 is +3.33; LEO +0.59)
  it("part 2 pin 1: LEO with The Red Room, the report's HQ (2 Offworld Office, 4 Palisade): The Red Room by 2.74 (F171)", { timeout: T }, () => {
    const s = atHq(true, REPORT_HQ);
    expect(usableOn(s).sort()).toEqual([C.LEO, C.RED_ROOM].sort());
    const g = gains(s);
    expect(g[C.LEO]).toBeGreaterThan(0);
    expect(g[C.RED_ROOM] - g[C.LEO]).toBeCloseTo(2.74, 1);
    expect(stopper(s)).toBe(C.RED_ROOM);
  });
  // Pin 3: HQ of three Send a Message: LEO's trash is worth it (+20.25), The Red Room's end more (+23.00)
  it('part 2 pin 3: HQ of three Send a Message: both fire, the higher gain (The Red Room)', { timeout: T }, () => {
    const s = atHq(true, [C.SAM, C.SAM, C.SAM]);
    const g = gains(s);
    expect(g[C.LEO]).toBeGreaterThan(0);
    expect(g[C.RED_ROOM]).toBeGreaterThan(g[C.LEO]);
    expect(stopper(s)).toBe(C.RED_ROOM);
  });
  it('LEO mirror: another identity on the report\'s board fires The Red Room', { timeout: T }, () => {
    expect(stopper(atHq(false, REPORT_HQ))).toBe(C.RED_ROOM);
  });

  // AI-STAKED-SERVERS-EMPTY-RD. stakedServers (corp/rezMoney.ts) lists R&D always, so rez money is kept for an R&D with
  // no agenda left in it by the Corp's own deck list (agendasUnseen 0; R4 in corp/rez.ts reads the same count). Unrezzed
  // Palisade on R&D, the Runner with no program, every agenda of the deck in Archives (face up).
  // Can it come up in play: yes, late, when every agenda left is in HQ, a remote, Archives or a score area while R&D's
  // ice is unrezzed (or does not hold without a rez); the coordinator's 12 deals had 8 such decisions and none kept money
  // (R&D's ice was rezzed or already held: byServer 0). Rare and small.
  const emptyRd = (left: number) =>
    board(st => {
      installIceForTest(st, C.PALISADE, 'rd', false);
      const agendas = st.corp.rd.filter(c => cardDef(c).type_code === 'agenda');
      const out = new Set(agendas.slice(left).map(c => c.instanceId));
      st.corp.archives.faceUp.push(...st.corp.rd.filter(c => out.has(c.instanceId)));
      st.corp.rd = st.corp.rd.filter(c => !out.has(c.instanceId));
    });
  it('empty R&D: no money is kept for R&D when no agenda is left in it', { timeout: T }, () => {
    const s = emptyRd(0);
    expect(inCorp(s, () => agendasUnseen(s))).toBe(0);
    expect(inCorp(s, () => rezMoney(s)).byServer).not.toHaveProperty('rd');
  });
  it('empty R&D mirror: one agenda left in R&D keeps the Palisade\'s 3', { timeout: T }, () => {
    const s = emptyRd(1);
    expect(inCorp(s, () => agendasUnseen(s))).toBe(1);
    expect(inCorp(s, () => rezMoney(s))).toMatchObject({ keep: 3, byServer: { rd: 3 } });
  });
});
