/**
 * R-C1 W1 commit 2: the Runner's reading of the walk and its question (src/ai/runner/runLine.ts, walkView.ts,
 * walkWorth.ts; brief rc1-w1-runner-question.md rev 1, reading rule 1 with S3, S5, S6, M11, Q4).
 *
 * Reading rule 1, the comparable (S3): on boards where nothing is hidden (every ice rezzed, so the rez set is fixed the
 * same for both: none), a reach reading (yes or no, the pool carried; the Runner's choice any, the Corp's all) with the
 * Corp's member values equals "the Corp reading's need is at most the pool" for every pool 0 to 30, and the outside model
 * (tests/helpers/bruteWalk.ts: forward, the pool a number, no memo) agrees, so a bug in the shared step rules shows too.
 * With the Runner's member values each difference is attributed by switching one member back at a time (rows 2, 17,
 * 19, 21; rows 9 and 18), and none is left unexplained.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, cardDef, createCardInstance } from '../src/core';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { Walk, firstState, searchTarget, serverHold, walkBoard, walkIce, walkStart, type Hold } from '../src/ai/corp/hold';
import { Traversal, type Reading, type TrashWhat, type WalkState } from '../src/ai/walk/traversal';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { breakerCodes, iceCodes } from '../scripts/stage-d/golden-prices';
import { bruteWith, type WalkFacts } from './helpers/bruteWalk';
import { runLine } from '../src/ai/runner/runLine';
import { bestServer, runCeiling, runWorth } from '../src/ai/runner/read';
import * as planner from '../src/ai/turnPlanner';

const Brute = bruteWith((s, start, targets) => new Walk(walkBoard(s, start, targets), targets.map(searchTarget)) as unknown as WalkFacts);
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true, plannerSeed: true } }, () => asSide('runner', f));

function rng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ICE = iceCodes();
const BREAKERS = breakerCodes();

/** A random server with every ice rezzed (nothing hidden): 1 to 3 ice, 0 to 2 breakers, the Runner's means at random. */
function openBoard(r: () => number): GameState {
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const s = newGame(3);
  s.turnNumber = 7;
  s.corp.hq = s.corp.hq.slice(0, Math.floor(r() * 4));
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.tags = r() < 0.3 ? Math.floor(r() * 3) : 0;
  s.runner.grip = s.runner.grip.slice(0, Math.floor(r() * 6));
  s.corp.credits = Math.floor(r() * 12);
  s.corp.badPublicity = r() < 0.15 ? 1 : 0;
  for (let k = 1 + Math.floor(r() * 3); k > 0; k--) installIceForTest(s, pick(ICE), 'remote1', true);
  for (let k = Math.floor(r() * 3); k > 0; k--) installProgramForTest(s, pick(BREAKERS));
  return s;
}

type RS = WalkState & { pool: number };
interface Members {
  leavesOut: boolean;
  orEndTakesEnd: boolean;
  noStealEnds: boolean;
  trashForCostBound: boolean;
  /** Row 17: the run going on (the Corp's) or both ways (the chance, as the Corp's choice of the two). */
  goesOn: boolean;
}
const CORP: Members = { leavesOut: true, orEndTakesEnd: true, noStealEnds: true, trashForCostBound: true, goesOn: true };
const RUNNER: Members = { leavesOut: false, orEndTakesEnd: false, noStealEnds: false, trashForCostBound: false, goesOn: false };

/** The reach reading (rule 1): does some line of the Runner's get in, every Corp choice taken, the pool carried. */
function reach(m: Members, trashable: (what: TrashWhat) => number[]): Reading<boolean, RS> {
  return {
    fail: false,
    flatline: false,
    runner: (a, b) => a || b,
    corp: (a, b) => a && b,
    payPool: (ws, n, then) => (n <= 0 ? then(ws) : n <= ws.pool ? then({ ...ws, pool: ws.pool - n }) : false),
    lose: (ws, n, then) => then({ ...ws, pool: Math.max(0, ws.pool - n) }),
    gain: (ws, n, then) => then({ ...ws, pool: ws.pool + n }),
    creditsAtMost: (ws, n, next, end) => (ws.pool <= n ? end() : next(ws)),
    corpRicher: (ws, next, end) => (ws.corp > ws.pool ? end() : next(ws)),
    breach: () => true,
    end: () => false,
    cutsEnding: true,
    keysClicks: true,
    keyTail: ws => `|${ws.pool}`,
    leavesOut: m.leavesOut,
    trashable,
    jackOut: !m.leavesOut,
    orEndTakesEnd: m.orEndTakesEnd,
    noStealEnds: m.noStealEnds,
    trashForCostBound: m.trashForCostBound,
    chance: (_p, yes, no) => (m.goesOn ? no() : yes() && no()),
    mark: ws => ws,
  };
}

function trashableOf(s: GameState): (what: TrashWhat) => number[] {
  const rig = walkStart(s, true, false).rig;
  return what =>
    rig.flatMap((c, i) => {
      const t = cardDef(c).type_code as string;
      const dfk = /\b(decoder|fracter|killer)\b/i.test(cardDef(c).keywords ?? '');
      return what === 'card' || (what === 'resourceOrHardware' ? t !== 'program' : what === 'nonBreakerProgram' ? t === 'program' && !dfk : t === what) ? [i] : [];
    });
}

/** One run on remote1 from its start, the rest of this turn, no clicks left after the run's own. */
function setup(s: GameState) {
  const start = walkStart(s, true, false);
  const targets = [{ server: 'remote1', ice: walkIce(s, start, s.corp.servers.remote1.ice) }];
  const board = walkBoard(s, start, targets);
  const first = { ...firstState(s, start, 0, s.corp.credits), fund: s.corp.badPublicity };
  return { start, targets, board, first, search: targets.map(searchTarget) };
}

describe('reading rule 1, the comparable (S3): nothing hidden, every pool 0 to 30', () => {
  it("(a) the reach reading with the Corp's member values equals \"need <= pool\", and the outside model agrees (300 boards, seed 20261129)", () => {
    const r = rng(20261129);
    let boards = 0;
    let both = 0;
    for (let n = 0; n < 300; n++) {
      const s = openBoard(r);
      const { start, targets, board, first, search } = setup(s);
      const need = asSide('corp', () => new Walk(board, search).fromRunStart(first));
      const reader = reach(CORP, trashableOf(s));
      const brute = new Brute(s, start, targets, false);
      for (let pool = 0; pool <= 30; pool++) {
        const got = new Traversal<boolean, RS>(reader, board, search).fromRunStart({ ...first, pool });
        expect(got, `board ${n} pool ${pool} need ${need}`).toBe(need <= pool);
        if (pool <= 12) expect(brute.beforeRun({ ...first, clicks: 1, pool }, 0), `brute board ${n} pool ${pool}`).toBe(got);
        if (got) both++;
      }
      boards++;
    }
    expect(boards).toBe(300);
    expect(both).toBeGreaterThan(0);
  }, 120_000);

  it("(b) with the Runner's member values, every difference is closed by one member switched back (rows 2, 17, 19, 21; 9 and 18)", () => {
    const r = rng(20261130);
    const rows: Record<string, number> = {};
    let differ = 0;
    for (let n = 0; n < 300; n++) {
      const s = openBoard(r);
      const { board, first, search } = setup(s);
      const t = trashableOf(s);
      for (const pool of [0, 2, 5, 9, 15]) {
        const at = (m: Members) => new Traversal<boolean, RS>(reach(m, t), board, search).fromRunStart({ ...first, pool });
        const corp = at(CORP);
        if (at(RUNNER) === corp) continue;
        differ++;
        const row = (Object.keys(CORP) as (keyof Members)[]).find(k => at({ ...RUNNER, [k]: CORP[k] }) === corp);
        expect(row, `board ${n} pool ${pool}: unexplained`).toBeDefined();
        rows[row!] = (rows[row!] ?? 0) + 1;
      }
    }
    // The count is reported, not barred (log.md reads it); the bar is "none unexplained"
    expect(differ).toBe(Object.values(rows).reduce((a, b) => a + b, 0));
  }, 120_000);
});

describe("the Runner's question (runLine)", () => {
  const view = () => honest(() => planner.runnerDecisionView(read('runner-draws-1001-t6.json')));

  it('answers every server of the T6 fixture, its line pass equal to its search (S5), from the Runner view', () => {
    honest(() => {
      const v = view();
      for (const server of Object.keys(v.corp.servers)) {
        const a = runLine(v, server);
        expect(a.refused).toBeUndefined();
        expect(Number.isFinite(a.worth) || a.worth === -Infinity).toBe(true);
        expect(runLine(v, server, {}, { line: false }).worth).toBe(a.worth);
        if (a.reaches) expect(a.end?.kind).toBe('breach');
      }
    });
  });

  it('refuses a mid-resolution position (S6): the subroutines resolving, or a Runner prompt inside one', () => {
    honest(() => {
      const v = structuredClone(view());
      const server = Object.keys(v.corp.servers).find(id => v.corp.servers[id].ice.some(c => c.isRezzed))!;
      const sv = v.corp.servers[server];
      const pos = sv.ice.findIndex(c => c.isRezzed);
      v.activeRun = { ...(v.activeRun ?? {}), server, phase: 'encounter_ice', icePosition: pos, encounter: { iceId: sv.ice[pos].instanceId, broken: [], resolvingIndex: 0, onEncounterPending: false } } as unknown as GameState['activeRun'];
      expect(runLine(v, server).refused).toBe('midResolution');
      expect(runLine(v, Object.keys(v.corp.servers).find(id => id !== server)!).refused).toBe('otherServer');
    });
  });

  // R-C1 W2 commit 3: W1's bestRun is gone (unread in play), replaced by reader 1's bestServer and its ceiling (S6)
  it('gives the same best server with the server-order bound on and off (M11; S6)', () => {
    honest(() => {
      for (const name of ['runner-draws-1001-t6.json', 'hidden-draws-1001-t10.json', 'ice-redirect-1411-t6.json']) {
        const v = planner.runnerDecisionView(read(name));
        const servers = Object.keys(v.corp.servers);
        const on = bestServer(v, servers, () => ({}));
        const off = servers.reduce<{ server: string | null; worth: number }>((b, id) => {
          const w = runWorth(v, id, {});
          return w > b.worth ? { server: id, worth: w } : b;
        }, { server: null, worth: -Infinity });
        // the same worth; on a tie (the jack-out line's worth on several servers) the bound's order picks among them
        expect(on.worth, name).toBe(off.worth);
        expect(runWorth(v, on.server!, {}), name).toBe(off.worth);
        for (const id of servers) expect(runCeiling(v, id, {}), `${name} ${id}`).toBeGreaterThanOrEqual(runWorth(v, id, {}) - 1e-9);
      }
    });
  });

  it('asks the walk only for one run from its start or where it stands, never the turn or a retry (Q4)', () => {
    const files = ['runLine.ts', 'walkView.ts', 'walkWorth.ts'].map(f => readFileSync(new URL(`../src/ai/runner/${f}`, import.meta.url), 'utf8'));
    const code = files.map(t => t.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')).join('\n');
    expect(code).not.toMatch(/\.turn\(|beforeRun|retries/);
    // One target, no retries argument (the traversal's default: off)
    const made = code.split('\n').filter(l => l.includes('new Traversal'));
    expect(made.length).toBeGreaterThan(0);
    for (const l of made) expect(l, l).toMatch(/, \[q\.target\]\);$/);
    expect([...code.matchAll(/walk\.(\w+)\(/g)].map(m => m[1]).sort()).toEqual(['fromIce', 'fromMovement', 'fromRunStart']);
  });
});

describe("S9: the Runner's own gathering leaves the Corp's answers on a shared board unmoved", () => {
  const holds = (s: GameState): Hold[] => Object.keys(s.corp.servers).map(server => serverHold(s, server, { when: 'runnerTurn', corpCredits: s.corp.credits }));
  it("runLine asked in the Corp's frame before the Corp asks, on the true board: every serverHold equal to a fresh copy's", () => {
    for (const name of ['runner-draws-1001-t6.json', 'hidden-draws-1001-t10.json', 'ice-redirect-1411-t6.json']) {
      const board = read(name);
      const fresh = asSide('corp', () => holds(structuredClone(board)));
      const shared = asSide('corp', () => {
        for (const server of Object.keys(board.corp.servers)) runLine(board, server);
        return holds(board);
      });
      expect(shared, name).toEqual(fresh);
    }
  });

  it('and on the Runner\'s dealt view, asked by the Runner, then the Corp on it', () => {
    const v = honest(() => planner.runnerDecisionView(read('runner-draws-1001-t6.json')));
    const fresh = asSide('corp', () => holds(structuredClone(v)));
    honest(() => Object.keys(v.corp.servers).forEach(server => runLine(v, server)));
    expect(asSide('corp', () => holds(v))).toEqual(fresh);
  });
});

describe('R-72 (reading rule 6): a once-per-turn fact the walk reads, used this turn, is not offered', () => {
  /** HQ behind a rezzed Palisade the rig cannot break; the Runner's turn, a click and 5 credits. */
  const shut = () => {
    const s = newGame(1);
    startRunnerTurn(s);
    s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
    installIceForTest(s, '30072', 'hq');
    s.runner.credits = 5;
    return s;
  };

  it("Malandragem's bypass (once per turn, its flag `once:<instance>:0`): offered, then not once the flag is set", () => {
    const s = shut();
    const m = installProgramForTest(s, '34081');
    s.runner.rig.programs.find(c => c.instanceId === m)!.tokens.power = 2;
    const fresh = honest(() => runLine(s, 'hq'));
    expect(fresh.reaches, JSON.stringify({ w: fresh.worth, line: fresh.line, end: fresh.end })).toBe(true);
    expect(fresh.line.some(st => st.kind === 'bypass' && st.card === fresh.rig.indexOf(m))).toBe(true);
    const used = structuredClone(s);
    used.turnFlags[`once:${m}:0`] = 1;
    const again = honest(() => runLine(used, 'hq'));
    expect(again.line.some(st => st.kind === 'bypass')).toBe(false);
    expect(again.reaches).toBe(false);
  });

  it("Knickknack's first run of the turn (the turn's runs, the engine's firstEachTurn count): offered, then not after a run", () => {
    const s = shut();
    s.corp.servers.hq.ice = [];
    const k = installProgramForTest(s, '34081'); // a card to trash for its cost (Malandragem, 4)
    const kk = createCardInstance(s, '35033');
    s.runner.rig.resources.push(kk);
    const fresh = honest(() => runLine(s, 'hq'));
    expect(fresh.line.some(st => st.kind === 'trashForCost' && st.card === fresh.rig.indexOf(k))).toBe(true);
    const ran = structuredClone(s);
    ran.runsThisTurn = [{ server: 'rd', successful: false }];
    const again = honest(() => runLine(ran, 'hq'));
    expect(again.line.some(st => st.kind === 'trashForCost' && st.card !== null)).toBe(false);
  });
});
