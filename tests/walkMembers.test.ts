/**
 * R-C1 W1 commit 1: the traversal's members W0 left (brief rc1-w1-runner-question.md rev 1, commit 1; cut table
 * r-c1/w0/cut-table.md rows 2, 9, 14, 14b, 17, 18, 19, 21; rulings S2, S4, M1-M3). Each member's other branch is pinned
 * here with a test reading (the Runner's own reading is commit 2's); the Corp's reading keeps every value as before W1,
 * which the four hold test files and bars 2a and 2b pin.
 *
 * Two test readings over the same traversal: `ends` lists every way's end (no fold: the Runner's and the Corp's choices
 * both keep all ways), so a test reads which ends are reachable and from which state; `worth` is a number (the Runner's
 * max, the Corp's min) for the members whose value is a fold or a chance.
 */
import { describe, expect, it } from 'vitest';
import type { SubFacts } from '../src/ai/subroutineCosts';
import { Traversal } from '../src/ai/walk/traversal';
import type { BoardMark, Reading, RunBegin, SearchIce, SearchTarget, TrashWhat, WalkBoard, WalkPlan, WalkState } from '../src/ai/walk/traversal';
import type { TollFacts } from '../src/ai/cards/types';

interface TS extends WalkState {
  pool: number;
  marks: string[];
}

const markText = (m: BoardMark): string =>
  m.kind === 'damage' ? `${m.type}${m.n}` : m.kind === 'discard' ? `discard${m.n}` : m.kind === 'bounced' ? `bounced${m.idx}` : m.kind === 'label' ? `label:${m.effect.kind}@${m.ice}` : 'noSteal';

interface Opts {
  leavesOut?: boolean;
  jackOut?: boolean;
  orEndTakesEnd?: boolean;
  noStealEnds?: boolean;
  trashForCostBound?: boolean;
  trashable?: (what: TrashWhat) => number[];
}

/** The Runner's side of each member (unless set), the pool carried. */
function base<V>(o: Opts): Pick<Reading<V, TS>, 'cutsEnding' | 'keysClicks' | 'keyTail' | 'leavesOut' | 'jackOut' | 'orEndTakesEnd' | 'noStealEnds' | 'trashForCostBound' | 'trashable' | 'mark'> {
  return {
    cutsEnding: false,
    keysClicks: true,
    keyTail: ws => `|${ws.pool}|${ws.marks}`,
    leavesOut: o.leavesOut ?? false,
    jackOut: o.jackOut ?? true,
    orEndTakesEnd: o.orEndTakesEnd ?? false,
    noStealEnds: o.noStealEnds ?? false,
    trashForCostBound: o.trashForCostBound ?? false,
    trashable: o.trashable ?? (() => []),
    mark: (ws, m) => ({ ...ws, marks: [...ws.marks, markText(m)].sort() }),
  };
}

const endText = (kind: string, ws: TS) => `${kind}:t${ws.tags}:g${ws.grip}:p${ws.pool}:c${ws.clicks}:gone${ws.gone.join('.')}${ws.marks.length ? `:${ws.marks.join(',')}` : ''}`;

/** Every way's end, unfolded. */
function ends(o: Opts = {}): Reading<string[], TS> {
  return {
    ...base<string[]>(o),
    fail: [],
    flatline: ['flatline'],
    runner: (a, b) => [...a, ...b],
    corp: (a, b) => [...a, ...b],
    payPool: (ws, n, then) => (n <= ws.pool ? then({ ...ws, pool: ws.pool - n }) : []),
    lose: (ws, n, then) => then({ ...ws, pool: Math.max(0, ws.pool - n) }),
    gain: (ws, n, then) => then({ ...ws, pool: ws.pool + n }),
    creditsAtMost: (ws, n, next, end) => (ws.pool <= n ? end() : next(ws)),
    corpRicher: (ws, next, end) => (ws.corp > ws.pool ? end() : next(ws)),
    breach: ws => [endText('breach', ws)],
    end: (ws, kind) => [endText(kind, ws)],
    chance: (p, yes, no) => [...yes().map(x => `${p}?${x}`), ...no()],
  };
}

/** A worth: 10 for a breach less 1 a tag, 0 for an end, the Runner's max, the Corp's min. */
function worth(o: Opts = {}): Reading<number, TS> {
  return {
    ...base<number>(o),
    fail: -Infinity,
    flatline: -100,
    runner: Math.max,
    corp: Math.min,
    payPool: (ws, n, then) => (n <= ws.pool ? then({ ...ws, pool: ws.pool - n }) : -Infinity),
    lose: (ws, n, then) => then({ ...ws, pool: Math.max(0, ws.pool - n) }),
    gain: (ws, n, then) => then({ ...ws, pool: ws.pool + n }),
    creditsAtMost: (ws, n, next, end) => (ws.pool <= n ? end() : next(ws)),
    corpRicher: (ws, next, end) => (ws.corp > ws.pool ? end() : next(ws)),
    breach: ws => 10 - ws.tags,
    end: () => 0,
    chance: (p, yes, no) => p! * yes() + (1 - p!) * no(),
  };
}

const board = (b: Partial<WalkBoard> = {}): WalkBoard => ({ badPublicity: 0, threat: 0, hq: 5, tags: 0, grip: 5, rig: [], lenders: [], plans: {}, types: {}, bypasses: [], firstDraw: 1, runBegins: [], ...b });
const ice = (id: string, subs: SubFacts[], x: Partial<SearchIce> = {}): SearchIce => ({ id, rezzed: true, rezCost: 0, inS: false, subs, types: ['barrier'], botulus: [], bypassers: [], bioroid: false, breakClicks: [], anyBreaker: false, granters: [], liability: false, rezPays: [], ...x });
const tag: SubFacts = { does: [{ kind: 'tags', n: 1 }] };
const start = (x: Partial<TS> = {}): TS => ({ clicks: 3, tags: 0, grip: 5, stack: 10, drew: false, chose: [], corp: 5, fund: 0, bp: 0, hosted: 0, stealth: 0, programs: 0, virus: [0, 0, 0], power: [0, 0, 0], gone: [], up: [], spike: true, mayfly: [], trashed: [], moved: false, runs: 0, used: [], usedRun: [], enc: 3, pool: 5, marks: [], ...x });
const rig3 = [0, 1, 2].map(() => ({ trojan: false, purgeTrash: false, counted: false }));
const plan1 = (x: Partial<WalkPlan> = {}): WalkPlan => ({ breaker: 0, credits: 1, stealth: 0, grip: 0, mayfly: false, spike: false, ...x });

function run<V>(r: Reading<V, TS>, b: WalkBoard, server: SearchIce[], ws = start(), approach?: TollFacts[]): V {
  const t: SearchTarget = { server: 'hq', ice: server, ...(approach ? { approach } : {}) };
  return new Traversal<V, TS>(r, b, [t]).fromRunStart(ws);
}
const sorted = (x: string[]) => [...x].sort();

describe('R-C1 W1 commit 1: fromRunStart (S2)', () => {
  it('keeps the caller\'s clicks and fund, and starts the run\'s own uses again', () => {
    // No run click taken here (R-14k: the caller's), the fund as given (10.6.3a), Pressure Spike's use reset
    const spikePlan = plan1({ spike: true, credits: 0 });
    const b = board({ plans: { 'a|1||': [spikePlan] } });
    const out = run(ends({ jackOut: false }), b, [ice('a', [{ does: [{ kind: 'endRun' }] }])], start({ clicks: 2, fund: 2, spike: true }));
    // The end resolves (out) or the spike plan breaks it, which needs `spike` reset
    expect(sorted(out)).toEqual(['breach:t0:g5:p5:c2:gone', 'out:t0:g5:p5:c2:gone']);
  });

  it('runs the run-begin cards first (6.9.1c)', () => {
    const rb: RunBegin = { idx: 0, credits: { hosted: 2, place: 1, takeAllAt: 3, draw: 0 } };
    const out = run(ends({ jackOut: false }), board({ runBegins: [rb], rig: rig3 }), [], start({ runs: 0 }));
    expect(out).toEqual(['breach:t0:g5:p8:c3:gone0']);
  });
});

describe('R-C1 W1 commit 1: jacking out (rows 14, 14b; M1 windows)', () => {
  it('is offered after each ice passed, rezzed or unrezzed, the innermost before the approach tolls (6.9.4c, 6.1.5a, 6.9.4g)', () => {
    // Outer rezzed (a tag), middle unrezzed and not rezzed (passed), inner rezzed (a tag); the server's toll a tag
    const server = [ice('inner', [tag]), ice('middle', [tag], { rezzed: false }), ice('outer', [tag])];
    const toll: TollFacts = { toll: { tags: 1 } };
    const out = run(ends(), board(), server, start(), [toll]);
    expect(sorted(out)).toEqual(sorted(['jack:t1:g5:p5:c3:gone', 'jack:t1:g5:p5:c3:gone', 'jack:t2:g5:p5:c3:gone', 'breach:t3:g5:p5:c3:gone']));
  });

  it('is offered after a bypassed ice (6.5.8a: passed with no subroutine resolved)', () => {
    const b = board({ rig: rig3 });
    const out = run(ends(), b, [ice('a', [tag], { bypassers: [{ idx: 0, per: 0, unless: 'sentry', program: true }] })]);
    expect(sorted(out)).toEqual(sorted(['jack:t0:g5:p5:c3:gone', 'breach:t0:g5:p5:c3:gone', 'jack:t1:g5:p5:c3:gone', 'breach:t1:g5:p5:c3:gone']));
  });

  it('is offered with no ice before the server is approached (6.1.5b, 6.9.1f), from the run start and from a turn', () => {
    expect(sorted(run(ends(), board(), []))).toEqual(['breach:t0:g5:p5:c3:gone', 'jack:t0:g5:p5:c3:gone']);
    const turn = new Traversal<string[], TS>(ends(), board(), [{ server: 'hq', ice: [] }]).turn(start({ clicks: 1 }));
    expect(sorted(turn)).toEqual(['breach:t0:g5:p5:c0:gone', 'jack:t0:g5:p5:c0:gone']);
  });

  it('is not offered before the outermost ice (the run starts at its approach, 6.9.1d, f) nor from the approach fromIce starts at', () => {
    const out = run(ends(), board(), [ice('a', [tag])]);
    expect(out.filter(x => x.startsWith('jack')).every(x => x.includes(':t1:'))).toBe(true);
    const from = new Traversal<string[], TS>(ends(), board(), [{ server: 'hq', ice: [ice('a', [tag])] }]).fromIce(start(), 0);
    expect(sorted(from)).toEqual(['breach:t1:g5:p5:c3:gone', 'jack:t1:g5:p5:c3:gone']);
  });

  it('answers "unless the Runner jacks out" (row 14b) and Karuna\'s "The Runner may jack out"', () => {
    const unless: SubFacts = { does: [{ kind: 'tags', n: 2 }], unless: { jackOut: true } };
    expect(sorted(run(ends(), board(), [ice('a', [unless])]))).toEqual(sorted(['jack:t0:g5:p5:c3:gone', 'jack:t2:g5:p5:c3:gone', 'breach:t2:g5:p5:c3:gone']));
    const karuna: SubFacts = { does: [{ kind: 'damage', type: 'net', n: 1 }, { kind: 'mayJackOut' }] };
    expect(sorted(run(ends(), board(), [ice('a', [karuna])]))).toEqual(sorted(['jack:t0:g4:p5:c3:gone:net1', 'jack:t0:g4:p5:c3:gone:net1', 'breach:t0:g4:p5:c3:gone:net1']));
  });

  it('is not offered where the reading does not jack out (the Corp\'s)', () => {
    const unless: SubFacts = { does: [{ kind: 'tags', n: 2 }], unless: { jackOut: true } };
    expect(run(ends({ jackOut: false }), board(), [ice('b', [tag]), ice('a', [unless])])).toEqual(['breach:t3:g5:p5:c3:gone']);
  });

  it('trashes Mayfly as the run ends, by a jack-out, an end or a breach (S4)', () => {
    const b = board({ plans: { 'a|1||': [plan1({ mayfly: true, credits: 1 })] }, rig: rig3 });
    const out = run(ends(), b, [ice('a', [{ does: [{ kind: 'endRun' }] }])]);
    expect(sorted(out)).toEqual(sorted(['out:t0:g5:p5:c3:gone', 'jack:t0:g5:p4:c3:gone0', 'breach:t0:g5:p4:c3:gone0']));
  });
});

describe('R-C1 W1 commit 1: row 2, what the Corp\'s reading leaves out', () => {
  it('opens every subroutine to break where the reading does not leave the inert ones out', () => {
    const trash: SubFacts = { does: [{ kind: 'trashInstalled', what: 'program' }] };
    const b = board({ plans: { 'a|1||': [plan1()] }, rig: rig3 });
    const runner = run(ends({ jackOut: false, trashable: () => [1] }), b, [ice('a', [trash])]);
    // Broken (1 credit) or resolved (the Corp trashes rig card 1)
    expect(sorted(runner)).toEqual(['breach:t0:g5:p4:c3:gone', 'breach:t0:g5:p5:c3:gone1']);
  });

  it('makes "trash 1 installed X" the Corp\'s choice over the eligible cards, those gone dropped, nothing with none', () => {
    const trash: SubFacts = { does: [{ kind: 'trashInstalled', what: 'program' }] };
    const r = ends({ jackOut: false, trashable: what => (what === 'program' ? [0, 2] : []) });
    expect(sorted(run(r, board({ rig: rig3 }), [ice('a', [trash])]))).toEqual(['breach:t0:g5:p5:c3:gone0', 'breach:t0:g5:p5:c3:gone2']);
    expect(run(r, board({ rig: rig3 }), [ice('a', [trash])], start({ gone: [0] }))).toEqual(['breach:t0:g5:p5:c3:gone0.2']);
    expect(run(r, board({ rig: rig3 }), [ice('a', [trash])], start({ gone: [0, 2] }))).toEqual(['breach:t0:g5:p5:c3:gone0.2']);
    // The Runner's worth: the Corp's choice is the worse card (here both equal, the fold is the Corp's)
    const w = worth({ jackOut: false, trashable: () => [0, 2] });
    expect(run(w, board({ rig: rig3 }), [ice('a', [trash])])).toBe(10);
  });

  it('bounces a card to the grip: gone from the rig, the grip +1, marked (S4)', () => {
    const bounce: SubFacts = { does: [{ kind: 'toGrip' }] };
    const r = ends({ jackOut: false, trashable: what => (what === 'card' ? [1] : []) });
    expect(run(r, board({ rig: rig3 }), [ice('a', [bounce])])).toEqual(['breach:t0:g6:p5:c3:gone1:bounced1']);
  });

  it('marks what the walk cannot carry as labels on the end board', () => {
    const side: SubFacts = { does: [{ kind: 'corpSide', text: 'Gain 1 [credit].' }, { kind: 'iceStrengthThisRun', n: 2 }] };
    expect(run(ends({ jackOut: false }), board(), [ice('a', [side])])).toEqual(['breach:t0:g5:p5:c3:gone:label:corpSide@a,label:iceStrengthThisRun@a']);
  });

  it('leaves them out where the reading does (the Corp\'s cut)', () => {
    const side: SubFacts = { does: [{ kind: 'corpSide', text: 'Gain 1 [credit].' }] };
    const trash: SubFacts = { does: [{ kind: 'damage', type: 'net', n: 1 }, { kind: 'trashInstalled', what: 'card' }] };
    const out = run(ends({ jackOut: false, leavesOut: true, trashable: () => [0] }), board({ rig: rig3 }), [ice('a', [side, trash])]);
    expect(out).toEqual(['breach:t0:g4:p5:c3:gone:net1']);
  });

  it('refuses a reading that walks row 2 or 19 with no end board', () => {
    const r = { ...worth(), mark: undefined };
    expect(() => new Traversal<number, TS>(r, board(), [])).toThrow(/end board/);
    expect(() => new Traversal<number, TS>({ ...worth(), trashable: undefined }, board(), [])).toThrow(/end board/);
    expect(() => new Traversal<number, TS>({ ...worth({ leavesOut: true, noStealEnds: true }), mark: undefined, trashable: undefined }, board(), [])).not.toThrow();
  });
});

describe('R-C1 W1 commit 1: the Corp\'s choices and the facts its reading folds into the end (rows 9, 17, 18, 19)', () => {
  it('row 9: "X or end the run" is the Corp\'s choice of the two where the reading does not take the end', () => {
    const orEnd: SubFacts = { does: [{ kind: 'tags', n: 1 }], orEndRun: true };
    expect(sorted(run(ends({ jackOut: false }), board(), [ice('a', [orEnd])]))).toEqual(['breach:t1:g5:p5:c3:gone', 'out:t0:g5:p5:c3:gone']);
    expect(run(ends({ jackOut: false, orEndTakesEnd: true }), board(), [ice('a', [orEnd])])).toEqual(['out:t0:g5:p5:c3:gone']);
    // The Corp's min of the worth: the end (0) under a breach with a tag (9)
    expect(run(worth({ jackOut: false }), board(), [ice('a', [orEnd])])).toBe(0);
  });

  it('row 9 with row 3b: a subroutine after an "or end" one is still worth breaking where the Corp may choose X', () => {
    // Sub 0 "X or end", sub 1 two tags. Under the end taken, breaking sub 1 with sub 0 unbroken buys nothing (3b)
    const orEnd: SubFacts = { does: [{ kind: 'tags', n: 1 }], orEndRun: true };
    const two: SubFacts = { does: [{ kind: 'tags', n: 2 }] };
    const b = board({ plans: { 'a|1||': [plan1()], 'a|2||': [plan1({ credits: 2 })] } });
    const walked = run(ends({ jackOut: false }), b, [ice('a', [orEnd, two])]);
    expect(walked).toContain('breach:t1:g5:p4:c3:gone');
    const cut = run(ends({ jackOut: false, orEndTakesEnd: true }), b, [ice('a', [orEnd, two])]);
    expect(cut).not.toContain('breach:t1:g5:p4:c3:gone');
  });

  it('row 18: Boto\'s "trash 1 card from HQ to end the run" is the Corp\'s choice of the two (HQ not empty)', () => {
    const boto: SubFacts = { does: [{ kind: 'corpMayTrashHqToEndRun' }] };
    expect(sorted(run(ends({ jackOut: false }), board(), [ice('a', [boto])]))).toEqual(['breach:t0:g5:p5:c3:gone', 'out:t0:g5:p5:c3:gone']);
    expect(run(ends({ jackOut: false, orEndTakesEnd: true }), board(), [ice('a', [boto])])).toEqual(['out:t0:g5:p5:c3:gone']);
    expect(run(ends({ jackOut: false }), board({ hq: 0 }), [ice('a', [boto])])).toEqual(['breach:t0:g5:p5:c3:gone']);
  });

  it('row 17: Diviner\'s odd cost by its chance (M3), the board\'s share', () => {
    const diviner: SubFacts = { does: [{ kind: 'damage', type: 'net', n: 1 }, { kind: 'endRun', if: { kind: 'trashedOddCost' } }] };
    expect(sorted(run(ends({ jackOut: false }), board({ oddCost: 0.25 }), [ice('a', [diviner])]))).toEqual(['0.25?out:t0:g4:p5:c3:gone:net1', 'breach:t0:g4:p5:c3:gone:net1']);
    expect(run(worth({ jackOut: false }), board({ oddCost: 0.25 }), [ice('a', [diviner])])).toBeCloseTo(7.5, 12);
  });

  it('row 19: "cannot steal or trash" lets the run go on, marked, where the reading does not end it', () => {
    const noSteal: SubFacts = { does: [{ kind: 'cannotStealOrTrash' }] };
    expect(run(ends({ jackOut: false }), board(), [ice('a', [noSteal])])).toEqual(['breach:t0:g5:p5:c3:gone:noSteal']);
    expect(run(ends({ jackOut: false, noStealEnds: true }), board(), [ice('a', [noSteal])])).toEqual(['out:t0:g5:p5:c3:gone']);
  });
});

describe('R-C1 W1 commit 1: row 21, Knickknack\'s trash for its cost', () => {
  const rb: RunBegin = { idx: 0, trashForCost: { draw: 1, costs: [1, 3, 2], used: false } };
  it('is the Runner\'s choice of the other card, or none, where the reading does not take the bound', () => {
    const out = run(ends({ jackOut: false }), board({ runBegins: [rb], rig: rig3 }), []);
    expect(sorted(out)).toEqual(sorted(['breach:t0:g5:p5:c3:gone', 'breach:t0:g6:p8:c3:gone1', 'breach:t0:g6:p7:c3:gone2']));
  });

  it('is the bound where the reading takes it (the Corp\'s: the largest cost, the card kept)', () => {
    expect(run(ends({ jackOut: false, trashForCostBound: true }), board({ runBegins: [rb], rig: rig3 }), [])).toEqual(['breach:t0:g6:p8:c3:gone']);
  });

  it('only on the turn\'s first run, and not once used', () => {
    expect(run(ends({ jackOut: false }), board({ runBegins: [rb], rig: rig3 }), [], start({ runs: 1 }))).toEqual(['breach:t0:g5:p5:c3:gone']);
    const used: RunBegin = { idx: 0, trashForCost: { ...rb.trashForCost!, used: true } };
    expect(run(ends({ jackOut: false }), board({ runBegins: [used], rig: rig3 }), [])).toEqual(['breach:t0:g5:p5:c3:gone']);
  });
});

describe('R-C1 W1 commit 1: the end board\'s marks (S4)', () => {
  it('marks damage with its type, and the toll\'s and the subroutine\'s net damage paid instead', () => {
    const core: SubFacts = { does: [{ kind: 'damage', type: 'core', n: 1 }, { kind: 'damage', type: 'meat', n: 2 }] };
    expect(run(ends({ jackOut: false }), board(), [ice('a', [core])])).toEqual(['breach:t0:g2:p5:c3:gone:core1,meat2']);
    const seraph: TollFacts = { toll: { loses: 9 }, unless: { netDamage: 2 } };
    expect(run(ends({ jackOut: false }), board(), [ice('a', [], { encounterFacts: seraph })], start({ pool: 0 }))).toContain('breach:t0:g3:p0:c3:gone:net2');
    const unless: SubFacts = { does: [{ kind: 'endRun' }], unless: { netDamage: 1 } };
    expect(run(ends({ jackOut: false }), board(), [ice('a', [unless])])).toContain('breach:t0:g4:p5:c3:gone:net1');
  });

  it('marks a plan\'s grip discards apart from damage', () => {
    const b = board({ plans: { 'a|1||': [plan1({ grip: 1, credits: 0 })] } });
    expect(run(ends({ jackOut: false }), b, [ice('a', [{ does: [{ kind: 'endRun' }] }])])).toContain('breach:t0:g4:p5:c3:gone:discard1');
  });

  it('is a flatline past the grip, unmarked (10.4.4)', () => {
    const big: SubFacts = { does: [{ kind: 'damage', type: 'meat', n: 6 }] };
    expect(run(ends({ jackOut: false }), board(), [ice('a', [big])])).toEqual(['flatline']);
  });
});
