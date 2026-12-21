/**
 * R-C1 W0b commit 1 (brief runner-rework/briefs/rc1-w0b-walk-misreads.md rev 1, row 88a, cut row 13): the Runner's bypass
 * is an option of the hold walk with its true spends, never a price. One pin per class of the commit, each against the
 * engine (scripts/stage-d/hold-oracle.ts: the Runner's turn or run searched in the engine, every card's own text firing),
 * each with a twin where nothing changes; then the walk's own rules on hand-built boards (the encounter count, the keys
 * of two rez sets, the once-per-turn and once-per-run uses).
 *
 * Rules (Null Signal Games Netrunner Comprehensive Rules v26.03): 6.5.8a a bypassed ice is passed, no subroutine resolves
 * and no further "when encountered" ability; 6.5.8b a bypass "when you encounter" is used as the encounter begins; 6.9.3a
 * the encounter begins; 6.9.2b-c an unrezzed ice is rezzed on approach or passed (an ice passed unrezzed is not
 * encountered); 9.1.6 once-per-turn abilities.
 * Cards: Fransofia Ward 35021 "Whenever you encounter a piece of ice, if the Corp has 15 credits or more, you may trash this
 * resource to bypass that ice."; Laser Pointer 34016 "Whenever you encounter a piece of AP, destroyer, or observer ice, you
 * may trash this program to bypass that ice."; Curupira 34015 "Whenever you encounter a barrier, you may spend 3 hosted
 * power counters to bypass it."; Malandragem 34081 "Once per turn -> When you encounter a piece of ice, if its strength is
 * 3 or less, you may remove 1 hosted power counter to bypass it. Threat 4 -> When you encounter a piece of ice, you may
 * remove this program from the game to bypass it."; S-Dobrado 34012 "Run a central server. The first time you encounter a
 * piece of ice during that run, bypass it. Threat 4 -> The second time you encounter a piece of ice during that run, you
 * may spend [click] to bypass it."; Alarm Clock 34078 "When your turn begins, you may run HQ. The first time you encounter
 * a piece of ice during that run, you may spend [click][click] to bypass it."
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { GameState, activePrompt, createCardInstance, executeAction, getLegalActions } from '../src/core';
import { BypassCard, SearchIce, Walk, WalkBoard, WalkState, runStands, serverHold } from '../src/ai/corp/hold';
import { subroutineFacts } from '../src/ai/subroutineCosts';
import { CARDS } from '../src/ai/cards';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { oracleGetsIn } from '../scripts/stage-d/hold-oracle';
import { giveCard, installIceForTest, installProgramForTest, newGame, passTurn, startRunnerTurn } from './helpers';
import '../src/ai';
import { installCorpFloorCheck } from './helpers/corpFloor';

// F241: every Corp walk value on this file's boards is checked against the Corp reading's floor (tests/helpers/corpFloor.ts)
beforeAll(() => installCorpFloorCheck());

const C = { PALISADE: '30072', PHAROS: '30063', LAMP: '35080', FRANSOFIA: '35021', LASER: '34016', CURUPIRA: '34015', MALANDRAGEM: '34081', SDOBRADO: '34012', ALARM: '34078' };
const T = 120_000;

/** A Corp turn-7 board: empty rig and HQ, the Runner at $0 and 1 click a turn (no money to earn), the Corp at $20. */
function board(setup: (s: GameState) => void): GameState {
  const s = newGame(3);
  s.corp.hq = [];
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = 0;
  s.runner.maxClicks = 1;
  s.corp.credits = 20;
  s.turnNumber = 7;
  setup(s);
  return s;
}
const inCorp = <X>(s: GameState, f: () => X): X => asSide('corp', () => inDecision(s, 'corp', () => f()));
const holds = (s: GameState, server: string) => inCorp(s, () => serverHold(s, server, { when: 'runnerTurn', corpCredits: s.corp.credits })).holds;
/** The engine's whole turn: does some affordable set hold (nothing to rez on these boards: the empty set). */
const turnTruth = (s: GameState, server: string) => oracleGetsIn(s, server, 'runnerTurn', [], undefined, undefined, true).answer;
const stands = (s: GameState, server: string) => inCorp(s, () => runStands(s, server)!.verdict());
const runTruth = (s: GameState, server: string, rez: string[] = []) => oracleGetsIn(s, server, 'thisRun', rez).answer;
const card = (s: GameState, code: string, zone: 'programs' | 'hardware' | 'resources', tokens: Record<string, number> = {}) => {
  const c = createCardInstance(s, code);
  c.isRezzed = true;
  c.tokens = tokens;
  s.runner.rig[zone].push(c);
  return c.instanceId;
};
/** The engine's answer `id` to the open prompt. */
const choose = (s: GameState, id: string): GameState => {
  const p = activePrompt(s)!;
  const a = getLegalActions(s, p.side).find(x => x.type === 'RESOLVE_PROMPT' && 'optionId' in x.choice && x.choice.optionId === id);
  expect(a).toBeDefined();
  return executeAction(s, a!);
};
/** S-Dobrado played on HQ: the run stands at the approach of HQ's outermost ice. */
const sDobradoRun = (s0: GameState): GameState => {
  startRunnerTurn(s0);
  // Its play cost (2), so the run starts at the board's credits
  s0.runner.credits += 2;
  const id = giveCard(s0, 'runner', C.SDOBRADO);
  const s = choose(executeAction(s0, { type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: id }), 'hq');
  expect([s.activeRun?.phase, s.activeRun?.eventCode, s.runner.credits]).toEqual(['approach_ice', C.SDOBRADO, s0.runner.credits - 2]);
  return s;
};

describe('the rig bypass cards, the next turn (class 1: a bypass option, no price)', () => {
  // Rezzed Pharos on remote1 (barrier: "Give the Runner 1 tag. / End the run. / End the run."), no breaker
  it('Fransofia Ward, the Corp at $20: remote1 does not hold (the engine gets in); twin at $14: it holds', { timeout: T }, () => {
    const at = (credits: number) =>
      board(s => {
        installIceForTest(s, C.PHAROS, 'remote1', true);
        card(s, C.FRANSOFIA, 'resources');
        s.corp.credits = credits;
      });
    for (const [credits, want] of [[20, false], [14, true]] as const) {
      const s = at(credits);
      expect([holds(s, 'remote1'), turnTruth(s, 'remote1')]).toEqual([want, want ? 'holds' : 'getsIn']);
    }
  });

  // Lamplighter (sentry - observer: "Give the Runner 1 tag unless they pay 3 credits. / End the run if the Runner is
  // tagged."); its twin Palisade (barrier: "End the run."), which Laser Pointer does not fit
  it('Laser Pointer and a rezzed observer: does not hold (the engine gets in); twin, a barrier: holds', { timeout: T }, () => {
    for (const [ice, want] of [[C.LAMP, false], [C.PALISADE, true]] as const) {
      const s = board(st => {
        installIceForTest(st, ice, 'remote1', true);
        installProgramForTest(st, C.LASER);
      });
      expect([holds(s, 'remote1'), turnTruth(s, 'remote1')]).toEqual([want, want ? 'holds' : 'getsIn']);
    }
  });

  // Palisade on HQ (strength 2; Curupira's break costs credits the Runner has none of)
  it('Curupira with 3 power counters: HQ does not hold (the engine gets in); twin with 2: it holds', { timeout: T }, () => {
    for (const [n, want] of [[3, false], [2, true]] as const) {
      const s = board(st => {
        installIceForTest(st, C.PALISADE, 'hq', true);
        card(st, C.CURUPIRA, 'programs', { power: n });
      });
      expect([holds(s, 'hq'), turnTruth(s, 'hq')]).toEqual([want, want ? 'holds' : 'getsIn']);
    }
  });

  // Two Palisades on HQ (strength 2 each), Malandragem with 2 counters: its counter's use once a turn, so the inner one is
  // not bypassed by it again; at threat 4 its second mode (removal) is offered after the first is spent (the first mode
  // that applies on the carried state, then its fit), at threat 3 not
  it('Malandragem once per turn: two Palisades hold at threat 3; at threat 4 its removal follows its counter, and HQ does not hold', { timeout: T }, () => {
    for (const [threat, want] of [[3, true], [4, false]] as const) {
      const s = board(st => {
        installIceForTest(st, C.PALISADE, 'hq', true);
        installIceForTest(st, C.PALISADE, 'hq', true);
        card(st, C.MALANDRAGEM, 'programs', { power: 2 });
        st.corp.score = threat;
      });
      expect([holds(s, 'hq'), turnTruth(s, 'hq')]).toEqual([want, want ? 'holds' : 'getsIn']);
    }
  });
});

describe("the run's first-ice uses (class 1: S-Dobrado's rule, Alarm Clock's option)", () => {
  it('S-Dobrado on HQ with a rezzed Palisade, $0: the run stands "in" (bypassed, no choice); twin, a plain run: "out"', { timeout: T }, () => {
    const s = sDobradoRun(board(st => installIceForTest(st, C.PALISADE, 'hq', true)));
    expect([stands(s, 'hq'), runTruth(s, 'hq')]).toEqual(['in', 'getsIn']);
    const p0 = board(st => installIceForTest(st, C.PALISADE, 'hq', true));
    startRunnerTurn(p0);
    const p = executeAction(p0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' });
    expect([stands(p, 'hq'), runTruth(p, 'hq')]).toEqual(['out', 'holds']);
  });

  // The encounter count follows the engine (beginEncounter): an ice rezzed on approach is encountered (the first), an ice
  // passed unrezzed is not. HQ: an unrezzed Palisade outside a rezzed one. Rezzed, the outer takes the first-encounter
  // bypass and the inner is the second (threat 3: no click use): the Corp rezzes it and the run stands "out", as the engine
  // holds with that rez; at threat 4 the second encounter's click use gets the Runner in
  it('S-Dobrado and an ice rezzed on approach: the rez makes it the first encounter ("out" at threat 3, "in" at threat 4)', { timeout: T }, () => {
    for (const [threat, want] of [[3, 'out'], [4, 'in']] as const) {
      let outer = '';
      const s = sDobradoRun(
        board(st => {
          installIceForTest(st, C.PALISADE, 'hq', true);
          outer = installIceForTest(st, C.PALISADE, 'hq', false);
          st.corp.score = threat;
          st.runner.maxClicks = 3;
        }),
      );
      expect([stands(s, 'hq'), runTruth(s, 'hq', [outer]), runTruth(s, 'hq')]).toEqual([want, want === 'out' ? 'holds' : 'getsIn', 'getsIn']);
    }
  });

  // Alarm Clock's run (its turn-start prompt answered yes): the first encounter may be bypassed for 2 clicks
  it('Alarm Clock: its HQ run with 2 clicks left stands "in"; twin with 1 click a turn: "out"', { timeout: T }, () => {
    for (const [clicks, want] of [[4, 'in'], [1, 'out']] as const) {
      const s0 = board(st => {
        installIceForTest(st, C.PALISADE, 'hq', true);
        card(st, C.ALARM, 'hardware');
        st.runner.maxClicks = clicks;
      });
      let s = passTurn(s0);
      s = choose(s, 'yes');
      expect([s.activeRun?.server, s.activeRun?.runEffects.some(r => r.cardCode === C.ALARM)]).toEqual(['hq', true]);
      expect([stands(s, 'hq'), runTruth(s, 'hq')]).toEqual([want, want === 'in' ? 'getsIn' : 'holds']);
    }
  });

  // The use's spend is carried (before W0b the bypassed ice was a gathered flag and its clicks were never spent): HQ has
  // Brân 1.0 inside a Palisade (30039, bioroid: "Lose [click]: Break 1 subroutine on this ice."; two "End the run."). With
  // 4 clicks the Runner bypasses the Palisade for 2 and breaks both with the other 2; with 3 it has 1 left: "out"
  it('Alarm Clock: the 2 clicks its bypass spends are not there for the bioroid behind (4 clicks "in", 3 "out")', { timeout: T }, () => {
    for (const [clicks, want] of [[4, 'in'], [3, 'out']] as const) {
      const s0 = board(st => {
        installIceForTest(st, '30039', 'hq', true);
        installIceForTest(st, C.PALISADE, 'hq', true);
        card(st, C.ALARM, 'hardware');
        st.runner.maxClicks = clicks;
      });
      const s = choose(passTurn(s0), 'yes');
      expect([stands(s, 'hq'), runTruth(s, 'hq')]).toEqual([want, want === 'in' ? 'getsIn' : 'holds']);
    }
  });
});

// ------------------------------------------------------------------------------------------------ the walk's own rules
const ETR = subroutineFacts('End the run.');
const BOARD: WalkBoard = { badPublicity: 0, threat: 0, hq: 0, tags: 0, grip: 5, rig: [], lenders: [], plans: {}, types: {}, firstDraw: 1, runBegins: [], bypasses: [] };
const WS: WalkState = { clicks: 1, tags: 0, grip: 5, stack: 10, drew: false, chose: [], corp: 0, fund: 0, bp: 0, hosted: 0, stealth: 0, programs: 0, virus: [], power: [], gone: [], up: [], spike: false, mayfly: [], trashed: [], moved: false, runs: 0, used: [], usedRun: [], enc: 0 };
/** A rezzed ice that ends the run, nothing breaks it; `fits` the bypass modes that fit it. */
const wall = (id: string, fits?: number, more: Partial<SearchIce> = {}): SearchIce =>
  ({ id, rezzed: true, rezCost: 0, inS: false, subs: [ETR], types: ['barrier'], botulus: [], bypassers: [], bioroid: false, breakClicks: [], anyBreaker: true, granters: [], liability: false, rezPays: [], ...(fits !== undefined ? { fits } : {}), ...more }) as unknown as SearchIce;
const OK = 0;

describe('the encounter count (beginEncounter), the run under way', () => {
  // S-Dobrado's run: the first encounter is bypassed
  const sDobrado: WalkBoard = { ...BOARD, firstIce: { uses: [{ at: 1, clicks: 0, forced: true }], cap: 2 } };
  const need = (ice: SearchIce[], ws: Partial<WalkState>, pos = ice.length - 1) => new Walk(sDobrado, [{ server: 'hq', ice }], undefined, false).fromIce({ ...WS, ...ws }, pos);
  it('the first ice met is bypassed, the second is not', () => {
    expect(need([wall('a')], {})).toBe(OK);
    expect(need([wall('in'), wall('out')], {})).toBe(Infinity);
  });
  it('an ice trashed earlier is not encountered: the next one is the first', () => {
    expect(need([wall('in'), wall('out')], { trashed: ['out'] })).toBe(OK);
  });
  it('the encounter under way is counted already (the first state carries the engine\'s count)', () => {
    // At the inner ice's approach with one encounter behind (the outer one, bypassed): the inner is the second
    expect(need([wall('in'), wall('out')], { enc: 1 }, 0)).toBe(Infinity);
    // Under way (its subroutines not yet broken, the encounter's beginning still open) and counted: the first, bypassed
    expect(need([wall('in', undefined, { broken: [false] })], { enc: 1 }, 0)).toBe(OK);
    // Past its beginning (WalkIce.begun): no bypass is offered there any more (6.5.8b)
    expect(need([wall('in', undefined, { broken: [false], begun: true })], { enc: 1 }, 0)).toBe(Infinity);
  });
});

describe('the bypass uses on the carried state', () => {
  const once = (per: 'run' | 'turn'): BypassCard[] => [{ idx: 0, modes: [{ met: true, once: per, free: true, spent: false }] }];
  const turn = (b: BypassCard[], runs: number, clicks = runs) => {
    const ice = [wall('w', 1)];
    return new Walk({ ...BOARD, bypasses: b }, Array.from({ length: runs }, () => ({ server: 'hq', ice }))).turn({ ...WS, clicks });
  };
  it('a once-per-turn use spent on one run is not offered on the next', () => {
    expect([turn(once('turn'), 1), turn(once('turn'), 2)]).toEqual([OK, Infinity]);
  });
  it('a once-per-run use starts again with the next run', () => {
    expect([turn(once('run'), 1), turn(once('run'), 2)]).toEqual([OK, OK]);
  });
  it('a counter use takes the counters from the next run (a card with 3, a use of 3: one run)', () => {
    const b: BypassCard[] = [{ idx: 0, modes: [{ met: true, counter: { kind: 'power', n: 3 }, free: true, spent: false }] }];
    const walk = (n: number, runs: number) =>
      new Walk({ ...BOARD, bypasses: b, rig: [{ counted: true } as WalkBoard['rig'][number]] }, Array.from({ length: runs }, () => ({ server: 'hq', ice: [wall('w', 1)] }))).turn({ ...WS, clicks: runs, power: [n] });
    expect([walk(3, 1), walk(3, 2), walk(6, 2)]).toEqual([OK, Infinity, OK]);
  });

  // Two rez sets of one question share the walk's memo (solveTurn): the fit masks are in the keys, so a set's answer is
  // its fresh walk's
  it('two rez sets with different fits, one memo: each answers as its fresh walk', () => {
    const b = once('turn');
    const memo = new Map<string, number>();
    const set = (fits: number) => [{ server: 'hq', ice: [wall('w', fits)] }];
    const shared = [1, 0].map(f => new Walk({ ...BOARD, bypasses: b }, set(f), memo).turn({ ...WS }));
    const fresh = [1, 0].map(f => new Walk({ ...BOARD, bypasses: b }, set(f)).turn({ ...WS }));
    expect(shared).toEqual(fresh);
    expect(fresh).toEqual([OK, Infinity]);
  });
});

describe('R-C1 S fault R-24: each mode that applies and fits is its own option of the walk (rules 1.17.1a, 6.5.8a, 9.3.6f)', () => {
  // The Corp side's pin: Malandragem holding a counter at threat 4, HQ's only ice a rezzed Pharos (strength 5): the
  // counter mode applies but does not fit; the removal fits. The base walk took the first mode that applied (the
  // counter), found no fit and read HQ as holding; the engine gets in
  it('Malandragem with a counter at threat 4 before a strength-5 Pharos: HQ does not hold (removal); at threat 3 it holds', { timeout: T }, () => {
    for (const [threat, want] of [[3, true], [4, false]] as const) {
      const s = board(st => {
        installIceForTest(st, C.PHAROS, 'hq', true);
        card(st, C.MALANDRAGEM, 'programs', { power: 1 });
        st.corp.score = threat;
      });
      expect([holds(s, 'hq'), turnTruth(s, 'hq')]).toEqual([want, want ? 'holds' : 'getsIn']);
    }
  });

  // Two fitting modes, the second the better one: the pool has no such card (Malandragem's counter mode, first, is never
  // worse than its removal where both fit), so its entry's modes are swapped for this pin: removal first. Two Palisades
  // (strength 2) on HQ, one counter, threat 4: taking the first mode (removal) at the outer Palisade leaves nothing for the
  // inner; the counter there and the removal at the inner gets in. The base walk read HQ as holding
  it('swapped Malandragem modes, two Palisades at threat 4: the walk takes the second mode first and HQ does not hold', { timeout: T }, () => {
    const entry = CARDS[C.MALANDRAGEM]!.runFacts!;
    const modes = entry.bypass!;
    entry.bypass = [modes[1], modes[0]];
    try {
      const s = board(st => {
        installIceForTest(st, C.PALISADE, 'hq', true);
        installIceForTest(st, C.PALISADE, 'hq', true);
        card(st, C.MALANDRAGEM, 'programs', { power: 1 });
        st.corp.score = 4;
      });
      expect(holds(s, 'hq')).toBe(false);
    } finally {
      entry.bypass = modes;
    }
  });
});
