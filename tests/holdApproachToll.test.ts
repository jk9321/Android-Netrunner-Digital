/**
 * R-C1 W0b commit 2 (brief runner-rework/briefs/rc1-w0b-walk-misreads.md rev 1, row 106 a): the approach toll is read by
 * the hold walk at 6.9.4g, the Runner choosing among its `unless` alternatives (the encounter's toll code). Each pin is
 * judged by the engine (scripts/stage-d/hold-oracle.ts: the Runner's turn or run searched in the engine, Manegarm's own
 * script firing), with a twin where nothing changes; then where a live run stands (runStands, red team S1, M7): at
 * initiation on a server with no ice, at the 6.9.4e window before the approach, with the toll's prompt open, after it.
 *
 * Rules (Null Signal Games Netrunner Comprehensive Rules v26.03): 6.9.1 with no ice the run moves directly to the
 * Movement Phase; 6.9.4e the Corp may rez non-ice cards; 6.9.4g the Runner approaches the attacked server ("whenever the
 * Runner approaches this server" abilities); 1.16.11b a nested cost, the Runner pays one of its alternatives or the run
 * ends. Card: Manegarm Skunkworks 30042 "Whenever the Runner approaches this server, end the run unless they either spend
 * [click][click] or pay 5[credit]."
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { GameState, activePrompt, getLegalActions } from '../src/core';
import { runStands, serverHold, serverTolls } from '../src/ai/corp/hold';
import { approachTolls } from '../src/ai/iceCosts';
import { CARDS } from '../src/ai/cards';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';
import { oracleGetsIn } from '../scripts/stage-d/hold-oracle';
import { installCorpForTest, newGame, run, startRunnerTurn } from './helpers';
import { drive, pick } from './blindRules/util';
import '../src/ai';
import { installCorpFloorCheck } from './helpers/corpFloor';

// F241: every Corp walk value on this file's boards is checked against the Corp reading's floor (tests/helpers/corpFloor.ts)
beforeAll(() => installCorpFloorCheck());

const MANEGARM = '30042';
const T = 120_000;

/** A Corp turn-7 board: remote1 with no ice and `copies` rezzed Manegarm in its root, the Runner at `credits` and `clicks` a turn. */
function board(copies: number, credits: number, clicks: number): GameState {
  const s = newGame(3);
  s.corp.hq = [];
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.credits = credits;
  s.runner.maxClicks = clicks;
  s.corp.credits = 5;
  s.turnNumber = 7;
  for (let k = 0; k < copies; k++) installCorpForTest(s, MANEGARM, 'remote1', true);
  return s;
}
const inCorp = <X>(s: GameState, f: () => X): X => asSide('corp', () => inDecision(s, 'corp', () => f()));
const holds = (s: GameState, when: 'runnerTurn' | 'thisRun') => inCorp(s, () => serverHold(s, 'remote1', { when })).holds;
const stands = (s: GameState) => inCorp(s, () => runStands(s, 'remote1')!.verdict());
const truth = (s: GameState, when: 'runnerTurn' | 'thisRun') => oracleGetsIn(s, 'remote1', when, [], undefined, undefined, when === 'runnerTurn').answer;
/** The Runner's turn begun on `s` with `clicks` and `credits`, a run on remote1 initiated (6.9.1). */
function runFrom(s0: GameState, clicks: number, credits: number): GameState {
  startRunnerTurn(s0);
  s0.runner.clicks = clicks;
  s0.runner.credits = credits;
  return run(s0, 'remote1');
}
/** The run driven to the first state where `until` holds, the toll's prompts answered by `answer` in order. */
function until(s: GameState, stop: (x: GameState) => boolean, answers: RegExp[] = []): GameState {
  const left = [...answers];
  return drive(s, p => (p.side === 'runner' && p.kind === 'effect_choice' ? pick(p, left.shift() ?? /end/) : undefined), stop);
}
const tollOpen = (x: GameState) => activePrompt(x)?.side === 'runner' && activePrompt(x)?.kind === 'effect_choice';

describe('the approach toll, the next turn (class 2: a rezzed approach toll)', () => {
  it('a rezzed Manegarm on a server with no ice, the Runner at $0 and 1 click: it holds (the engine stays out); twin at $5: it does not', { timeout: T }, () => {
    const s = board(1, 0, 1);
    expect(truth(s, 'runnerTurn')).toBe('holds');
    expect(holds(s, 'runnerTurn')).toBe(true);
    const twin = board(1, 5, 1);
    expect(truth(twin, 'runnerTurn')).toBe('getsIn');
    expect(holds(twin, 'runnerTurn')).toBe(false);
  });

  it('paid in clicks: 3 clicks get in (the run and 2 for the toll), 2 do not', { timeout: T }, () => {
    expect([truth(board(1, 0, 3), 'runnerTurn'), holds(board(1, 0, 3), 'runnerTurn')]).toEqual(['getsIn', false]);
    expect([truth(board(1, 0, 2), 'runnerTurn'), holds(board(1, 0, 2), 'runnerTurn')]).toEqual(['holds', true]);
  });

  // Both copies ask as the Runner approaches; since X-04 (beta 51173bd, rules 1.16.1, 1.16.11b) an option that can no
  // longer be paid in full is dropped when answered, so $5 pays one toll and the other ends the run, as the walk reads
  it('two copies, each its own toll: $5 and 3 clicks get in (one paid each way), $5 and 1 click do not, $10 and 1 click do', { timeout: T }, () => {
    expect([truth(board(2, 5, 3), 'runnerTurn'), holds(board(2, 5, 3), 'runnerTurn')]).toEqual(['getsIn', false]);
    expect([truth(board(2, 5, 1), 'runnerTurn'), holds(board(2, 5, 1), 'runnerTurn')]).toEqual(['holds', true]);
    expect([truth(board(2, 10, 1), 'runnerTurn'), holds(board(2, 10, 1), 'runnerTurn')]).toEqual(['getsIn', false]);
  });

  it('an unrezzed Manegarm is not read (V4 corpMay: a rez before the approach, 6.9.4e): no toll gathered', () => {
    const s = board(0, 0, 1);
    installCorpForTest(s, MANEGARM, 'remote1', false);
    expect(serverTolls(s, 'remote1', false)).toEqual([]);
    expect(holds(s, 'runnerTurn')).toBe(false);
  });
});

describe('the approach toll in a live run (runStands, red team S1, M7)', () => {
  it('at initiation on a server with no ice, broke at 1 click: "out", as the engine; twin at $5: "in"', { timeout: T }, () => {
    const s = runFrom(board(1, 0, 1), 1, 0);
    expect(s.activeRun?.serverApproached).toBe(false);
    expect(truth(s, 'thisRun')).toBe('holds');
    expect(stands(s)).toBe('out');
    expect(holds(s, 'thisRun')).toBe(true);
    const twin = runFrom(board(1, 5, 1), 1, 5);
    expect(truth(twin, 'thisRun')).toBe('getsIn');
    expect(stands(twin)).toBe('in');
    expect(holds(twin, 'thisRun')).toBe(false);
  });

  it('at the server before its approach (6.9.4e window, approach_server not yet approached): "out"', { timeout: T }, () => {
    const s = until(runFrom(board(1, 0, 1), 1, 0), x => x.activeRun?.phase === 'approach_server' && !x.activeRun.serverApproached);
    expect(s.activeRun?.icePosition).toBeNull();
    expect(stands(s)).toBe('out');
    expect(holds(s, 'thisRun')).toBe(true);
  });

  it("with the toll's prompt open and only \"end\" to pick: \"out\"; paid, the run is in", { timeout: T }, () => {
    const s = until(runFrom(board(1, 0, 1), 1, 0), tollOpen);
    expect(s.activeRun?.serverApproached).toBe(true);
    expect(serverTolls(s, 'remote1', true)).toHaveLength(1);
    expect(stands(s)).toBe('out');
    const paid = until(runFrom(board(1, 5, 1), 1, 5), x => !x.activeRun || x.activeRun.phase === 'access' || !!x.activeRun.isSuccessful, [/pay/]);
    expect(stands(paid)).toBe('in');
  });

  it('two copies, one paid: the second still ahead reads "out" with nothing left to pay, "in" with $5 left', { timeout: T }, () => {
    // 3 clicks: the run's, then 2 for the first toll; the second has $0 or $5 to pay with
    const broke = until(runFrom(board(2, 0, 3), 3, 0), tollOpen);
    const one = until(broke, x => tollOpen(x) && x.runner.clicks === 0, [/click/]);
    expect(serverTolls(one, 'remote1', true)).toHaveLength(1);
    // the engine (X-04, rule 1.16.1) lets the second copy be answered only by `end`: nothing left to pay either alternative with
    const answers = getLegalActions(structuredClone(one), 'runner').flatMap(a => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_choice' ? [a.choice.optionId] : []));
    expect(answers).toEqual(['end']);
    expect(stands(one)).toBe('out');
    const rich = until(runFrom(board(2, 5, 3), 3, 5), tollOpen);
    const left = until(rich, x => tollOpen(x) && x.runner.clicks === 0, [/click/]);
    expect(serverTolls(left, 'remote1', true)).toHaveLength(1);
    expect(stands(left)).toBe('in');
  });

  // R-C1 W2 commit 1 (R-139, Rev 1 M4): one collector (walk/tolls.ts) for both sides. Past the approach a paid toll is
  // dropped for the run under way only; the Corp's planning call (thisRun false: a later run pays again, X-04b's 1.16.1
  // note) keeps it, and so does a new run's price on the Runner's side
  it('one paid of two: the run under way reads one toll (both sides), the planning call and a new run\'s price read two', { timeout: T }, () => {
    const one = until(until(runFrom(board(2, 5, 3), 3, 5), tollOpen), x => tollOpen(x) && x.runner.clicks === 0, [/click/]);
    expect(serverTolls(one, 'remote1', true)).toHaveLength(1);
    expect(serverTolls(one, 'remote1', false)).toHaveLength(2);
    expect(approachTolls(one, 'remote1', true)).toEqual([{ clicks: 2, credits: 5 }]);
    expect(approachTolls(one, 'remote1')).toHaveLength(2);
    // (run.ts's click reserve read the toll left here; deleted with its encounter code, R-C1 CP2 O B1: 0 fires in play)
  });

  // R-C1 CP2 O (B1): its reader, run.ts's click reserve (never Infinity clicks kept back), is deleted; the toll's read stays
  it('a toll with only a credit alternative reads Infinity clicks, its credits the only way to pay', { timeout: T }, () => {
    const entry = CARDS[MANEGARM]!.holdFacts!;
    const kept = entry.approach;
    entry.approach = { toll: { endRun: true }, unless: { credits: 5 } };
    try {
      const s = until(runFrom(board(1, 0, 3), 3, 0), x => x.activeRun?.phase === 'approach_server' || tollOpen(x));
      expect(approachTolls(s, 'remote1', true)).toEqual([{ clicks: Infinity, credits: 5 }]);
    } finally {
      entry.approach = kept;
    }
  });
});
