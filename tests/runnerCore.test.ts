import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GameAction, GameState, activePrompt, createCardInstance, executeAction, findCardAnywhere } from '../src/core';
import { createAgent } from '../src/ai';
import { FreeActionGuard } from '../src/ai/agent';
import { HeuristicRunnerAI, readWriteFullShuffle } from '../src/ai/runnerAI';
import type { RunnerContext } from '../src/ai/runner/core';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { asSide, plan, pricing } from '../src/ai/pricing';
import { giveCard, installCorpForTest, installIceForTest, installProgramForTest, newGame, passTurn, putInHand, runIntoFirstIce, runnerInstall, startRunnerTurn } from './helpers';

/**
 * R-B B1 bar 3 (brief netrunner-ai/runner-rework/briefs/b1-core.md rev 1): what one decision of each Runner caller does,
 * counted, RECORDED ON THE BASE (beta ff04f60, before runner/core.ts existed) and equal on the branch. Per caller kind
 * (table (a) of the step 1 file): the calls of `remember`, the decision context (live, or skipped because frozen), the
 * loop guard's start and its note (notePlayed), and the ranking, each by the role of the Runner instance that made it.
 * The guard of a Corp agent is not counted.
 */
const calls = vi.hoisted(() => ({ live: 0, frozen: 0, pricing: null as null | (() => { frozen?: boolean }) }));
vi.mock('../src/ai/handValues', async importOriginal => {
  const m = await importOriginal<typeof import('../src/ai/handValues')>();
  return {
    ...m,
    inDecision: <T,>(...a: Parameters<typeof m.inDecision<T>>) => {
      if (calls.pricing?.().frozen) calls.frozen++;
      else calls.live++;
      return m.inDecision(...a);
    },
  };
});

// The branch half (added after the base record): every context the order is handed, as handed, with its memory's size then
const contexts = vi.hoisted(() => ({ on: false, seen: [] as { kind: 'decide' | 'off'; ctx: import('../src/ai/runner/core').RunnerContext; size: number }[] }));
vi.mock('../src/ai/runner/core', async importOriginal => {
  const m = await importOriginal<typeof import('../src/ai/runner/core')>();
  const keep = (kind: 'decide' | 'off', ctx: import('../src/ai/runner/core').RunnerContext) => contexts.on && contexts.seen.push({ kind, ctx, size: ctx.memory.size });
  return {
    ...m,
    runnerDecide: (...a: Parameters<typeof m.runnerDecide>) => (keep('decide', a[1]), m.runnerDecide(...a)),
    runnerOffTurn: (...a: Parameters<typeof m.runnerOffTurn>) => (keep('off', a[1]), m.runnerOffTurn(...a)),
  };
});

type Role = string;
type Count = { instances: number; remember: number; rank: number; start: number; played: number };
const seen = new Map<HeuristicRunnerAI, Role>();
const tally = new Map<HeuristicRunnerAI, Omit<Count, 'instances'>>();
let roleOf: (r: HeuristicRunnerAI) => Role = () => 'other';
const bump = (r: HeuristicRunnerAI, k: keyof Omit<Count, 'instances'>) => {
  if (!seen.has(r)) seen.set(r, roleOf(r));
  const t = tally.get(r) ?? { remember: 0, rank: 0, start: 0, played: 0 };
  t[k]++;
  tally.set(r, t);
};
const P = HeuristicRunnerAI.prototype as unknown as Record<string, (...a: unknown[]) => unknown>;
const originals: Record<string, (...a: unknown[]) => unknown> = {};
const guardStart = FreeActionGuard.prototype.start;

beforeAll(() => {
  calls.pricing = pricing;
  for (const [name, k] of [['remember', 'remember'], ['rankMainActions', 'rank'], ['notePlayed', 'played']] as const) {
    originals[name] = P[name];
    P[name] = function (this: HeuristicRunnerAI, ...a: unknown[]) {
      bump(this, k);
      return originals[name].apply(this, a);
    };
  }
  FreeActionGuard.prototype.start = function (this: FreeActionGuard, ...a: Parameters<FreeActionGuard['start']>) {
    for (const r of seen.keys()) if ((r as unknown as { freeActions: FreeActionGuard }).freeActions === this) bump(r, 'start');
    return guardStart.apply(this, a);
  };
});
afterAll(() => {
  for (const name of Object.keys(originals)) P[name] = originals[name];
  FreeActionGuard.prototype.start = guardStart;
});

/** One decision: `ask` runs it; `role` names each Runner instance met (the asked one is 'decider'). */
function count(decider: unknown, ask: () => unknown, role: (r: HeuristicRunnerAI) => Role) {
  seen.clear();
  tally.clear();
  calls.live = calls.frozen = 0;
  roleOf = r => (r === decider ? 'decider' : role(r));
  // the asked instance is seen first, so a guard start before its first counted method is attributed
  if (decider instanceof HeuristicRunnerAI) seen.set(decider, 'decider');
  const answer = ask();
  const byRole: Record<Role, Count> = {};
  for (const [r, role] of seen) {
    const t = tally.get(r);
    if (!t) continue;
    const c = (byRole[role] ??= { instances: 0, remember: 0, rank: 0, start: 0, played: 0 });
    c.instances++;
    for (const k of ['remember', 'rank', 'start', 'played'] as const) c[k] += t[k];
  }
  return { answer: JSON.stringify(answer), live: calls.live, frozen: calls.frozen, byRole };
}
const planOf = (r: HeuristicRunnerAI) => ((r as unknown as { planner: boolean }).planner ? 'plannerOn' : 'plannerOff');

// ---------------------------------------------------------------------------------------------- unit states
const mainState = () => {
  const s = newGame(1);
  startRunnerTurn(s);
  return s;
};
/** The Runner at the end of its turn over its hand size: the discard prompt. */
const promptState = () => {
  let s = mainState();
  for (let i = 0; i < 4; i++) s.runner.grip.push(s.runner.stack.shift()!);
  s.runner.clicks = 0;
  s = executeAction(s, { type: 'END_TURN', player: 'runner' });
  return s;
};
const runState = () => {
  const s = newGame(1);
  installIceForTest(s, '30047', 'hq', true);
  return runIntoFirstIce(s, 'hq');
};
const READ_WRITE_SHARE = '36022';
const fullShare = (s: GameState) => {
  const id = installProgramForTest(s, READ_WRITE_SHARE);
  s.runner.rig.programs.find(p => p.instanceId === id)!.hostedCards = s.runner.stack.splice(0, 4);
  return id;
};
/** A Corp turn out of clicks with Madani hosting a Cleaver the Runner can afford (tests/aiOffTurn.test.ts): the off-turn window. */
const offTurnState = () => {
  let [s, madani] = runnerInstall(newGame(), '35028');
  const cleaver = giveCard(s, 'runner', '30006');
  const card = s.runner.grip.find(c => c.instanceId === cleaver)!;
  s.runner.grip = s.runner.grip.filter(c => c !== card);
  findCardAnywhere(s, madani)!.hostedCards = [card];
  s = passTurn(s);
  s.runner.credits = 5;
  s.corp.clicks = 0;
  return executeAction(s, { type: 'END_TURN', player: 'corp' });
};
const corpMain = () => newGame(1);

describe('one decision of each Runner caller (bar 3, recorded on the base)', () => {
  it('the Normal Runner, main phase (the planner rollout inside it)', () => {
    const ai = createAgent('runner', 'normal');
    const got = count(ai, () => ai.chooseAction(mainState()), () => 'rollout');
    check('normalMain', got);
  });
  it('the Normal Runner, a prompt', () => {
    const ai = createAgent('runner', 'normal');
    const s = promptState();
    expect(activePrompt(s)?.kind).toBe('discard');
    check('normalPrompt', count(ai, () => ai.chooseAction(s), () => 'rollout'));
  });
  it('the Normal Runner, a run under way', () => {
    const ai = createAgent('runner', 'normal');
    const s = runState();
    expect(s.activeRun).toBeTruthy();
    check('normalRun', count(ai, () => ai.chooseAction(s), () => 'rollout'));
  });
  it('the Normal Runner, off-turn (chooseOffTurn)', () => {
    const ai = createAgent('runner', 'normal');
    const s = offTurnState();
    expect(s.priority).toMatchObject({ step: 'corp_action', holder: 'runner' });
    check('normalOff', count(ai, () => ai.chooseOffTurn!(s), () => 'rollout'));
  });
  it('the Normal Runner, a full Read-Write Share (noted)', () => {
    const ai = createAgent('runner', 'normal');
    const s = mainState();
    fullShare(s);
    check('normalShare', count(ai, () => ai.chooseAction(s), () => 'rollout'));
  });
  it('a full Read-Write Share with a run under way is not answered with its ability (finding 1)', () => {
    const s0 = newGame(1);
    installIceForTest(s0, '30047', 'hq', true);
    const id = fullShare(s0);
    const s = runIntoFirstIce(s0, 'hq');
    expect(s.activeRun).toBeTruthy();
    for (const ai of [createAgent('runner', 'normal'), createAgent('runner', 'hard', { seed: 1, samples: 1, candidates: 2 })]) {
      const a = ai.chooseAction(s) as GameAction;
      expect(a.type === 'USE_ABILITY' && a.cardInstanceId === id).toBe(false);
    }
  });
  it('the Hard Runner, main phase (its search playouts inside it)', () => {
    const ai = createAgent('runner', 'hard', { seed: 1, samples: 1, candidates: 2 });
    const base = (ai as unknown as { base: HeuristicRunnerAI }).base;
    const got = count(ai, () => ai.chooseAction(mainState()), r => (r === base ? 'base' : 'playout'));
    check('hardMain', got);
  });
  it('the Hard Runner, a prompt and a run under way (the base answers them)', () => {
    for (const [s, key] of [[promptState(), 'hardPrompt'], [runState(), 'hardRun']] as const) {
      const ai = createAgent('runner', 'hard', { seed: 1, samples: 1, candidates: 2 });
      const base = (ai as unknown as { base: HeuristicRunnerAI }).base;
      check(key, count(ai, () => ai.chooseAction(s), r => (r === base ? 'base' : 'playout')));
    }
  });
  it('the Hard Runner, a full Read-Write Share (not noted)', () => {
    const ai = createAgent('runner', 'hard', { seed: 1, samples: 1, candidates: 2 });
    const base = (ai as unknown as { base: HeuristicRunnerAI }).base;
    const s = mainState();
    fullShare(s);
    check('hardShare', count(ai, () => ai.chooseAction(s), r => (r === base ? 'base' : 'playout')));
  });
  it('the Hard Runner, off-turn', () => {
    const ai = createAgent('runner', 'hard', { seed: 1, samples: 1, candidates: 2 });
    const base = (ai as unknown as { base: HeuristicRunnerAI }).base;
    check('hardOff', count(ai, () => ai.chooseOffTurn!(offTurnState()), r => (r === base ? 'base' : 'playout')));
  });
  it("the Hard Corp's search playout Runners (no memory)", () => {
    const ai = createAgent('corp', 'hard', { seed: 1, samples: 1, candidates: 2 });
    check('hardCorp', count(ai, () => ai.chooseAction(corpMain()), () => 'playout'));
  });
  it("the Normal Corp's reply Runners", () => {
    const ai = createAgent('corp', 'normal');
    check('reply', count(ai, () => ai.chooseAction(corpMain()), r => `reply.${planOf(r)}`));
  });
  it("the oracle playout's Runner (plan.oracle.safestRemote on)", { timeout: 15_000 }, () => {
    const was = tuning.plan;
    try {
      applyPlanOff('+oracle.safestRemote');
      const s = corpMain();
      // an agenda in HQ and one click: a line that installs it in a remote ends the turn, and the oracle is asked about it
      putInHand(s, 'corp', 'agenda');
      s.corp.clicks = 1;
      const ai = createAgent('corp', 'normal');
      check('oracle', count(ai, () => ai.chooseAction(s), r => `nested.${planOf(r)}`));
    } finally {
      tuning.plan = was;
    }
  });
});

describe('the Runner agent as callers and scripts see it', () => {
  // Red team finding 11 (a), the pin of the agent's own fields: moved to tests/codeHealth.test.ts (brief point 7)
  it("a fresh instance's state is its own", () => {
    // R-C2 Part 3 F4 and F6 deleted savingFor and digForBreakers: no off-turn state is carried; the memory is the instance's
    const [a, b] = [new HeuristicRunnerAI(), new HeuristicRunnerAI()] as unknown as { memory: Map<string, string> }[];
    expect(a.memory).not.toBe(b.memory);
  });
  it('knownCards() is the live map: a write through it is read by the next ranking (search.ts:117)', () => {
    const s = mainState();
    const agenda = createCardInstance(s, '30066'); // an agenda, facedown in a new remote
    s.corp.servers['remote-x'] = { id: 'remote-x', name: 'Remote X', isRemote: true, ice: [], root: [agenda] } as GameState['corp']['servers'][string];
    const runScoreOf = (ai: HeuristicRunnerAI) => asSide('runner', () => ai.rankMainActions(s)).find(r => r.action.type === 'INITIATE_RUN' && r.action.targetServerId === 'remote-x')!.score;
    const plain = new HeuristicRunnerAI({ planner: false });
    const told = new HeuristicRunnerAI({ planner: false });
    told.knownCards().set(agenda.instanceId, agenda.cardCode);
    expect(told.knownCards()).toBe(told.knownCards());
    expect(runScoreOf(told)).not.toBe(runScoreOf(plain));
  });
  it('the ranking outside asSide reads tuning.plan; inside asSide the Runner plan (red team finding 4)', () => {
    const plans: unknown[] = [];
    const scoreMain = P.scoreMain;
    P.scoreMain = function (this: HeuristicRunnerAI, ...a: unknown[]) {
      plans.push(plan());
      return scoreMain.apply(this, a);
    };
    try {
      const ai = new HeuristicRunnerAI({ planner: false });
      ai.rankMainActions(mainState());
      expect(plans.length).toBeGreaterThan(0);
      expect(plans.every(p => p === tuning.plan)).toBe(true);
      plans.length = 0;
      asSide('runner', () => ai.rankMainActions(mainState()));
      expect(plans.every(p => p !== tuning.plan)).toBe(true);
    } finally {
      P.scoreMain = scoreMain;
    }
  });
});

/**
 * The context each caller builds (step 1 table (a), the branch half of bar 3): its fields, read off the context the
 * order was handed, against the caller's own fields. B2 deleted the four context fields no src code read (synergy,
 * guard, planMemory, offTurnState) and the run callback (runAction is called directly); the two it kept, view and memory,
 * are checked here: read by B3's prompt answer, and until then this table's handle. The agent's own fields the deleted
 * ones copied are read off the agent itself.
 */
describe('the context each caller hands the order (table (a))', () => {
  const own = (r: unknown) => r as { planner: boolean; memory: Map<string, string>; freeActions: FreeActionGuard; planMemory: unknown };
  const record = (ask: () => unknown) => {
    contexts.seen.length = 0;
    contexts.on = true;
    try {
      ask();
    } finally {
      contexts.on = false;
    }
    return [...contexts.seen];
  };
  /** The context an agent builds is the agent's own fields, not copies. */
  const isOwn = (ctx: RunnerContext, r: HeuristicRunnerAI) => {
    const o = own(r);
    expect(ctx.view).toBe(o.planner ? 'dealt' : 'given');
    expect(ctx.memory).toBe(r.knownCards());
    expect(ctx.counted).toBe(readWriteFullShuffle);
    // R-C2 Part 3 F5: the agent no longer hands `debug` (its one reader, the nudge's log, is deleted); the field went in
    // cleanup lane 1 (2026-12-03)
    expect('debug' in ctx).toBe(false);
  };

  it('the Normal Runner: dealt view, the planner, notes the counted pick; its rollout: given view, no look-ahead, no debug, a copy of the map', () => {
    const ai = new HeuristicRunnerAI();
    const seen = record(() => ai.chooseAction(mainState()));
    const mine = seen.filter(x => x.ctx.memory === ai.knownCards());
    expect(mine).toHaveLength(1);
    isOwn(mine[0].ctx, ai);
    expect([mine[0].ctx.view, !!mine[0].ctx.lookahead, mine[0].ctx.noteCounted, !!mine[0].ctx.base]).toEqual(['dealt', true, true, false]);
    // the rollout answers prompts only, so on this state it is never handed the order; its context is built the same way
    const rollout = new HeuristicRunnerAI({ planner: false });
    const ctx = rollout.runnerContext();
    isOwn(ctx, rollout);
    expect([ctx.view, !!ctx.lookahead]).toEqual(['given', false]);
  });
  it('the Normal Runner off-turn: the same context (fresh: false)', () => {
    const ai = new HeuristicRunnerAI();
    const seen = record(() => ai.chooseOffTurn(offTurnState()));
    expect(seen.map(x => x.kind)).toEqual(['off']);
    isOwn(seen[0].ctx, ai);
  });
  it("the Hard Runner: the base's context with base, observe, an un-noted counted pick and the search; its playouts: fresh agents holding the Hard Runner's map", () => {
    const ai = createAgent('runner', 'hard', { seed: 1, samples: 1, candidates: 2 });
    const base = (ai as unknown as { base: HeuristicRunnerAI }).base;
    base.knownCards().set('inst-zz', '30066');
    const seen = record(() => ai.chooseAction(mainState()));
    const hard = seen.filter(x => x.ctx.memory === base.knownCards());
    expect(hard).toHaveLength(1);
    const ctx = hard[0].ctx;
    expect([ctx.view, ctx.noteCounted, !!ctx.base, !!ctx.lookahead, 'debug' in ctx]).toEqual(['given', false, true, true, false]);
    const playouts = seen.filter(x => x !== hard[0]);
    expect(playouts.length).toBeGreaterThan(0);
    for (const p of playouts) {
      expect([p.ctx.view, !!p.ctx.lookahead, p.ctx.noteCounted, !!p.ctx.base, p.ctx.memory === base.knownCards()]).toEqual(['given', false, true, false, false]);
      expect(p.ctx.memory.get('inst-zz')).toBe('30066');
    }
  });
  it("the Hard Corp's playout Runners: an empty map at their first decision", () => {
    const ai = createAgent('corp', 'hard', { seed: 1, samples: 1, candidates: 2 });
    const seen = record(() => ai.chooseAction(corpMain()));
    const firsts = new Map<unknown, number>();
    for (const x of seen) if (!firsts.has(x.ctx.memory)) firsts.set(x.ctx.memory, x.size);
    expect(firsts.size).toBeGreaterThan(0);
    expect([...firsts.values()].every(n => n === 0)).toBe(true);
    expect(seen.every(x => x.ctx.view === 'given' && !x.ctx.lookahead)).toBe(true);
  });
  it("the reply's Runners: given view, no look-ahead, one map per sample starting empty", () => {
    const seen = record(() => createAgent('corp', 'normal').chooseAction(corpMain()));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(x => x.ctx.view === 'given' && !x.ctx.lookahead && x.ctx.noteCounted && !('debug' in x.ctx))).toBe(true);
    const firsts = new Map<unknown, number>();
    for (const x of seen) if (!firsts.has(x.ctx.memory)) firsts.set(x.ctx.memory, x.size);
    expect(firsts.size).toBeGreaterThan(1);
    expect([...firsts.values()].every(n => n === 0)).toBe(true);
  });
  it("the oracle playout's Runner: the dealt view and the planner", () => {
    const was = tuning.plan;
    try {
      applyPlanOff('+oracle.safestRemote');
      const s = newGame(2); // not the position the call-count test played out: oracle.ts keeps played-out positions
      putInHand(s, 'corp', 'agenda');
      s.corp.clicks = 1;
      const seen = record(() => createAgent('corp', 'normal').chooseAction(s));
      const oracle = seen.filter(x => x.ctx.view === 'dealt');
      expect(oracle.length).toBeGreaterThan(0);
      expect(oracle.every(x => !!x.ctx.lookahead && x.ctx.noteCounted && !x.ctx.base)).toBe(true);
    } finally {
      tuning.plan = was;
    }
  }, 30_000); // plays oracle playouts: about 4.8 s locally, past 5 s on loaded CI runners
});

/**
 * Bar 2 (red team finding 7): each fault planted by scripts/runner-rework/core-faults.ts, emulated here on a unit state,
 * changes what the order or a body reads, before the lockstep is asked whether it shows.
 */
describe('bar 2: each planted fault changes its input', () => {
  const guardOf = (r: HeuristicRunnerAI) => (r as unknown as { freeActions: { count: number; key: string } }).freeActions;
  it("rolloutGuard: a rollout ranking with the decider's guard resets the decider's count", () => {
    const s = mainState();
    const run = (shared: boolean) => {
      const ai = new HeuristicRunnerAI();
      asSide('runner', () => ai.rankMainActions(s)); // starts the guard at this turn and click count
      for (let i = 0; i < 3; i++) ai.notePlayed({ type: 'GAIN_CREDIT', player: 'runner' });
      const rollout = new HeuristicRunnerAI({ planner: false });
      if (shared) (rollout as unknown as { freeActions: unknown }).freeActions = guardOf(ai);
      const later = { ...s, runner: { ...s.runner, clicks: s.runner.clicks - 1 } }; // a playout state, a click on
      asSide('runner', () => rollout.rankMainActions(later));
      return guardOf(ai).count;
    };
    expect([run(false), run(true)]).toEqual([3, 0]);
  });
  it("replyMemory: a reply Runner's map keeps a card it saw that is no longer installed, so a shared map carries it to the next sample", () => {
    const s = mainState();
    const asset = createCardInstance(s, '30054');
    asset.isRezzed = true;
    s.corp.servers['remote-x'] = { id: 'remote-x', name: 'Remote X', isRemote: true, ice: [], root: [asset] } as GameState['corp']['servers'][string];
    const ai = new HeuristicRunnerAI({ planner: false });
    ai.observe(s);
    const gone = structuredClone(s);
    delete gone.corp.servers['remote-x'];
    ai.observe(gone);
    expect(ai.knownCards().get(asset.instanceId)).toBe('30054');
    expect(new HeuristicRunnerAI({ planner: false }).knownCards().size).toBe(0);
  });
  it("playoutMemory: the Hard search's playout Runners hold the Hard Runner's map (see the table (a) test), which the fault drops", () => {
    const ai = createAgent('runner', 'hard', { seed: 1, samples: 1, candidates: 2 });
    (ai as unknown as { base: HeuristicRunnerAI }).base.knownCards().set('inst-zz', '30066');
    contexts.seen.length = 0;
    contexts.on = true;
    try {
      ai.chooseAction(mainState());
    } finally {
      contexts.on = false;
    }
    const playouts = contexts.seen.filter(x => !x.ctx.base);
    expect(playouts.length).toBeGreaterThan(0);
    expect(playouts.every(x => x.ctx.memory.has('inst-zz'))).toBe(true);
  });
  // offTurnHolder's input test went with savingFor (R-C2 Part 3 F4; tracker R-77 closes): the off-turn scores read no carried
  // field (F6 deleted digForBreakers, the last)
  it("oraclePlanner: the oracle's Runner with its planner off reads the given state and has no look-ahead", () => {
    const on = new HeuristicRunnerAI({}).runnerContext();
    const off = new HeuristicRunnerAI({ planner: false }).runnerContext();
    expect([on.view, !!on.lookahead]).toEqual(['dealt', true]);
    expect([off.view, !!off.lookahead]).toEqual(['given', false]);
  });
});

/**
 * Bar 2 (b), the coordinator's ruling of 2026-11-24 23:03Z: for a fault the lockstep's pools cannot show (the count arm,
 * core-faults.ts `count`, says why), a built state on which the fault does change a rank list, RECORDED ON THE BASE
 * (ff04f60, with base APIs only: rankMainActions, chooseOffTurn, knownCards, the agent's fields) and equal on the
 * branch, so the difference between callers the lockstep cannot see is held here. Each fault is simulated as in the
 * input tests above (the field it changes is set by hand).
 */
describe('bar 2 (b): a built state on which each unseen fault changes a rank list (recorded on the base)', () => {
  type Ranked = { action: GameAction; score: number }[];
  const listOf = (r: Ranked) => r.map(x => [JSON.stringify(x.action), x.score === -Infinity ? '-Inf' : +x.score.toFixed(6)]);
  /** Madani hosting a Cleaver: its install ability (1) costs no click, so the loop guard and the free-action floor read it. */
  const madaniBoard = () => {
    const [s, madani] = runnerInstall(newGame(), '35028');
    const id = giveCard(s, 'runner', '30006');
    const card = s.runner.grip.find(c => c.instanceId === id)!;
    s.runner.grip = s.runner.grip.filter(c => c !== card);
    findCardAnywhere(s, madani)!.hostedCards = [card];
    return s;
  };
  it("rolloutGuard: after 6 free plays at this click count, a rollout ranking with the decider's guard lifts the decider's free-action floor", () => {
    const s = madaniBoard();
    s.runner.credits = 9;
    const lists = (shared: boolean) => {
      const ai = new HeuristicRunnerAI();
      asSide('runner', () => ai.rankMainActions(s));
      for (let i = 0; i < 6; i++) ai.notePlayed({ type: 'USE_ABILITY', player: 'runner' } as GameAction);
      const rollout = new HeuristicRunnerAI({ planner: false });
      if (shared) (rollout as unknown as { freeActions: unknown }).freeActions = (ai as unknown as { freeActions: unknown }).freeActions;
      asSide('runner', () => rollout.rankMainActions({ ...s, runner: { ...s.runner, clicks: s.runner.clicks - 1 } }));
      return listOf(asSide('runner', () => ai.rankMainActions(s)));
    };
    const today = lists(false);
    check('bar2RolloutGuard', today);
    expect(lists(true)).not.toEqual(today);
  });
  // B4a 7(d) (brief b4-hidden-zones): unseenTraps reads HQ, R&D and facedown Archives from the engine's marks, not the map,
  // so a carried entry for an R&D card no longer changes the list; the fault's door left is an installed card's entry.
  it("replyMemory: a reply Runner's map carrying another sample's entry for an installed card changes its rank list (runs.ts unseenTraps); one for an R&D card no longer does", () => {
    const s = newGame(1);
    startRunnerTurn(s);
    const root = installCorpForTest(s, '30045', 'remote-1', false);
    const trap = s.corp.rd.find(c => c.cardCode === '30061')!;
    const lists = (carried: 'none' | 'rd' | 'root') => {
      const ai = new HeuristicRunnerAI({ planner: false });
      if (carried === 'rd') ai.knownCards().set(trap.instanceId, trap.cardCode);
      if (carried === 'root') ai.knownCards().set(root, trap.cardCode);
      return listOf(asSide('runner', () => ai.rankMainActions(s)));
    };
    const today = lists('none');
    check('bar2ReplyMemory', today);
    expect(lists('rd')).toEqual(today);
    expect(lists('root')).not.toEqual(today);
  });
  // offTurnHolder's built state went with savingFor (R-C2 Part 3 F4)
});

// Recorded on the base (beta ff04f60) by this file with RECORD=1, unchanged since; reply's frozen 232 to 229 and remember 126 to 123 with F108
// (2026-11-25: a reply playout reaches a tagged board, where a Runner card is now priced at the untagged rate)
// B1b (2026-11-26): hardMain's live 45 to 44 and hardCorp's 55 to 54: the search's re-note after its look-ahead is gone
// (search.ts; the brief's N2: one frame per decision); the answers and every other count are unchanged
const RECORDED: Record<string, unknown> = {
  // R-C1 W2 (reader 1, the bound): the rollout's rankings read the walk; the answer is the same, its rollout answers 3 prompts (0 before) and 15 frozen frames (12)
  // Learned round 1 part 7 (pin-gate triage V #30-35): under the Runner's shipped round 1 table the decider installs inst-46
  // in place of the click for a credit (hand group x1.41: the install's card is worth more against a credit); the counts are the same
  // Learned round 2 (triage V): under the Runner's round 2 table the decider clicks for a credit again (round 0's answer);
  // the counts are the same
  // R1 of the Runner card pass (plan.runnerIntake, 2 slots): the look-ahead also plays out the two best-ranked held kinds
  // behind its first four; Red Team's line (8.489) passes the credit click's (8.206), so the decider installs Red Team
  // (inst-48); the rollout ranks 6 more boards (12 -> 18, frozen 15 -> 23)
  normalMain: {"answer":"{\"type\":\"INSTALL_CARD\",\"player\":\"runner\",\"cardInstanceId\":\"inst-48\"}","live":2,"frozen":23,"byRole":{"decider":{"instances":1,"remember":1,"rank":1,"start":1,"played":1},"rollout":{"instances":1,"remember":5,"rank":18,"start":18,"played":0}}},
  // R-C1 CP2 O (A2): the Runner's discard is the prompt chain's; the answer moves (inst-55 kept, inst-48 discarded), the counts do not
  normalPrompt: {"answer": "{\"type\":\"RESOLVE_PROMPT\",\"player\":\"runner\",\"promptId\":\"prompt-3\",\"choice\":{\"kind\":\"discard\",\"cardInstanceIds\":[\"inst-48\",\"inst-50\",\"inst-43\",\"inst-42\"]}}", "live": 1, "frozen": 0, "byRole": {"decider": {"instances": 1, "remember": 1, "rank": 0, "start": 0, "played": 0}}},
  normalRun: {"answer": "{\"type\":\"CONTINUE_RUN\",\"player\":\"runner\"}", "live": 1, "frozen": 0, "byRole": {"decider": {"instances": 1, "remember": 1, "rank": 0, "start": 0, "played": 0}}},
  normalOff: {"answer": "{\"type\":\"USE_ABILITY\",\"player\":\"runner\",\"cardInstanceId\":\"inst-63\",\"abilityIndex\":1}", "live": 1, "frozen": 0, "byRole": {"decider": {"instances": 1, "remember": 1, "rank": 0, "start": 1, "played": 1}}},
  normalShare: {"answer": "{\"type\":\"USE_ABILITY\",\"player\":\"runner\",\"cardInstanceId\":\"inst-63\",\"abilityIndex\":0}", "live": 1, "frozen": 0, "byRole": {"decider": {"instances": 1, "remember": 1, "rank": 0, "start": 0, "played": 1}}},
  // R-D 2a commit 2 (the access answers read accessAnswer, not the margin): the playouts' Runners take other access answers,
  // live 44 to 48, playout remember 18 to 22; the answer is the same
  // Learned round 1 part 7 (triage V): under the shipped round 1 table the playouts' Runners play other lines (live 48 to 40,
  // playout remember 22 to 14); the answer is the same
  // R-336 (the damage clock reads the Corp's hand chance): the same answer; the playouts make 4 more memory reads
  hardMain: {"answer":"{\"type\":\"INSTALL_CARD\",\"player\":\"runner\",\"cardInstanceId\":\"inst-46\"}","live":44,"frozen":0,"byRole":{"base":{"instances":1,"remember":1,"rank":1,"start":1,"played":1},"playout":{"instances":2,"remember":18,"rank":8,"start":8,"played":8}}},
  // R-C1 CP2 O (A2): as normalPrompt
  hardPrompt: {"answer": "{\"type\":\"RESOLVE_PROMPT\",\"player\":\"runner\",\"promptId\":\"prompt-3\",\"choice\":{\"kind\":\"discard\",\"cardInstanceIds\":[\"inst-48\",\"inst-50\",\"inst-43\",\"inst-42\"]}}", "live": 2, "frozen": 0, "byRole": {"base": {"instances": 1, "remember": 1, "rank": 0, "start": 0, "played": 0}}},
  hardRun: {"answer": "{\"type\":\"CONTINUE_RUN\",\"player\":\"runner\"}", "live": 2, "frozen": 0, "byRole": {"base": {"instances": 1, "remember": 1, "rank": 0, "start": 0, "played": 0}}},
  hardShare: {"answer": "{\"type\":\"USE_ABILITY\",\"player\":\"runner\",\"cardInstanceId\":\"inst-63\",\"abilityIndex\":0}", "live": 1, "frozen": 0, "byRole": {"base": {"instances": 1, "remember": 1, "rank": 0, "start": 0, "played": 0}}},
  hardOff: {"answer": "{\"type\":\"USE_ABILITY\",\"player\":\"runner\",\"cardInstanceId\":\"inst-63\",\"abilityIndex\":1}", "live": 1, "frozen": 0, "byRole": {"base": {"instances": 1, "remember": 1, "rank": 0, "start": 1, "played": 1}}},
  // F229 (an ice not installed priced where the order offers its install, with its share of the money): the Hard Corp's
  // answer is the same; its playouts' Runners remember fewer boards (28 -> 22, live 54 -> 48)
  // Agenda-chance owner (Spin Doctor's Runner branch at the Archives agenda share): the playouts' Runners stop pricing a
  // spent Spin Doctor at the pool's odds, so the Hard Corp installs Spin Doctor in a new remote (inst-18), not Hansei
  // Review (inst-14); the call counts are the same
  // R-336 with beta's agenda-chance b2/b3 (for the Corp side): the Hard Corp's opening pick on newGame(1) moves from Spin
  // Doctor in a new remote to Hansei Review; the playouts read the same
  hardCorp: {"answer":"{\"type\":\"PLAY_OPERATION_OR_EVENT\",\"player\":\"corp\",\"cardInstanceId\":\"inst-14\"}","live":49,"frozen":0,"byRole":{"playout":{"instances":2,"remember":21,"rank":10,"start":10,"played":10}}},
  // Untangle U1c commit 1 (arm C): the reply's later rankings and runs read the walk; the answer is the same, frozen 229 to 230, remember 123 to 124
  // Untangle U-M commit 2 (placement proposals kept) moved frozen 230 to 228; back to 230 with plan.corpDebts.placementRules on
  // R-C2 Part 2a (run rows on the board's scale): the reply Runners' run rows move, so the Normal Corp's answer on this board
  // moves from an R&D ice install to a new remote (inst-27); frozen 230 to 226, remember 124 to 120
  // Untangle U5 V1-1 (merged over 2a): the reply Runners read the one hidden-card pool, and the answer goes back to the R&D
  // ice install (inst-13); frozen 226 to 229, remember 120 to 123; V1-3 (the Corp's card formulas read its own pool): 231, 125;
  // V1-5 (arm Ab, installed ice out of the central count): 234, 128; the answer is the same
  // F171a: one reply sample meets Anoetic Void at runLoss 0 and the Corp's answer there is priced on its paid board (no
  // in place of yes: stopperStats.paid 1 in this decision), so that run goes on: remember 128 to 129; the answer is the same
  // F139 (one scoring-remote owner, the planned stake on an upgrade-only root; the hand holds Anoetic Void, an upgrade, so a
  // planner line can found an upgrade-only remote, not traced further): the answer moves from the R&D ice install (inst-13) to
  // Pharos on a new remote (inst-27); frozen 234 to 226, remember 128 to 130; with F171a (merged in ai-untangle-cleanup-retry), 131
  // R-D 2a commit 2 (the reply Runners' access answers read accessAnswer, not two simulated boards): frozen 226 to 220, rank,
  // start and played 50 to 49, remember 131 to 126; the answer is the same
  // R-D 2g (R-225): a reply Runner that keeps an accessed R&D or HQ card plays one more line (rank 49 to 50, remember 126 to
  // 131, frozen 220 to 226); the answer is the same
  // Learned round 1 part 7 (triage V): the reply Runners read the Runner's shipped round 1 table (published = played): rank,
  // start and played 50 to 49, remember 131 to 123, frozen 226 to 217; the answer is the same
  // Under the shipped Corp table the deciding Corp's answer moves (a new remote for inst-27 to inst-13 on R&D): frozen
  // 217 to 234, remember 123 to 136, rank, start and played 49 to 50
  // F229: the same answer; the reply Runners remember fewer boards (136 -> 103, frozen 234 -> 193)
  // Learned round 2 (triage V): the reply Runners read the Runner's round 2 table: rank, start and played 49 to 50,
  // remember 122 to 127, frozen 215 to 221; the answer is the same
  // Level-up 4a (top 3 + 3 reply budget, Jeff 12-11): 1 sample on every line and 3 more on the top 3, so more reply Runners
  // (instances 10 to 14, rank, start and played 50 to 70, remember 127 to 163, frozen 221 to 289); the answer is the same
  // Zone odds (hiddenPool.ts zoneAgendas): the answers are the same; the reply Runners remember 7 more reads (frozen 289 -> 296)
  // Re-counted run pace (scripts/odds-recount.ts): the same answer; frozen 296 -> 298
  // The bare-remote belief (hiddenPool.ts rootAgendaBelief): the same answer; frozen 298 -> 307, live 2 -> 2
  // Build 1 support slot (plan.supportSlot), on the re-counted odds: one more Corp candidate played out, so one more reply Runner (instances 14 -> 15, frozen 307 -> 329); the answer is the same
  // plan.supportPickable: the support slot's line gets the top 3's extra samples (3 more reply Runners, frozen 329 -> 379); the answer is the same
  // F268 (an upgrade's slot reads its server's runs, effectValues.ts rootSlot): the same answer; 3 fewer reply Runners (instances 18 -> 15, frozen 379 -> 314)
  // No ice bump (R-325), on F268: the reply Runners' iced remote runs priced at the pool's share, 3 fewer remembers (frozen 314 -> 311, remember 182 -> 179); the same answer, the same instances
  // The played cards weighing in the HQ count (hiddenPool.ts PLAYED_CARDS_WEIGHT): the same answer, the same instances; 4 fewer remembers (frozen 311 -> 307, remember 179 -> 175)
  // R-336 (the damage clock reads the Corp's hand chance): the same answer; 12 more memory reads (frozen 307 -> 319, remember 175 -> 187)
  // F275 (lines that reach one end board are one reply line): the same answer; one repeated line's reply sample is not played (instances 15 -> 14, frozen 319 -> 298, remember 187 -> 173)
  // The run price reads an unseen unadvanced card behind unknown ice on a rich Corp given the Runner gets in (remoteAgendaOdds 'in'): the same answer, the same instances; 12 fewer remembers (frozen 298 -> 286, remember 173 -> 161)
  reply: {"answer":"{\"type\":\"INSTALL_CARD\",\"player\":\"corp\",\"cardInstanceId\":\"inst-27\",\"asNewRemote\":true}","live":2,"frozen":286,"byRole":{"reply.plannerOff":{"instances":14,"remember":161,"rank":70,"start":70,"played":70}}},
  // F117 (deck arrivals): the oracle playout's Runners answer more prompts' chains on the guessed boards (61/239 live/frozen before); the answer is the same
  // R-C1 W2: unchanged (the oracle's Runners are replies: on B+'s reply row their later rankings take the fenced path);
  // untangle U1c commit 1: unchanged on the walk too
  // Untangle U-M commit 2 (placement proposals kept) put Kessleroid on HQ here (frozen 278); with plan.corpDebts.placementRules
  // on (an L-48 debt since U-M's fail split), centralIce's destination alone again: R&D
  // R-C2 Part 1e (R-179): a planner line whose row begins a second run drops that row and goes on, so its planner-off ranker ranks 6 more boards
  // (rank and start 92 to 98, remember 125 to 131, frozen 247 to 259); the answer is the same
  // Untangle U5 V1-1: the oracle's playout Runner ranks twice more (98 -> 100) over the one hidden-card pool; the answer is the same.
  // V1-3 (the Corp's card formulas read its own pool): rank 96, played 47, frozen 255; the answer is the same
  // R-D 2g: the oracle's playout Runner ranks 4 more (rank and start 96 to 100, played 47 to 49, remember 129 to 131, frozen 255
  // to 261); the answer is the same
  // Learned round 1 part 7 (triage V): the oracle's playout Runners read the shipped round 1 table: plannerOff rank and start
  // 100 to 105, played 49 to 50, remember 131 to 125, plannerOn remember 34 to 31, live 58 to 55, frozen 261 to 260; the answer is the same
  // Under the shipped Corp table: frozen 260 to 264, plannerOff remember 125 to 127; the answer is the same
  // F229: with an agenda in HQ and one click, Karunā is held (priced on R&D with its share of the 5 credits) and Spin
  // Doctor goes to a new remote; the oracle is still asked (counts within one of the base's)
  // Learned round 2 (triage V): the oracle's playout Runners read the Runner's round 2 table: plannerOff instances 17 to
  // 16, rank and start 105 to 102, remember 130 to 132, plannerOn remember 31 to 33, live 55 to 57, frozen 265 to 264; the answer is the same
  // Level-up 4a (top 3 + 3 reply budget): the reply plays more samples (plannerOff played 50 to 70, instances 16 to 18,
  // remember 132 to 179, rank and start 102 to 106) and the oracle's planner-on playout Runner is asked on one fewer line
  // (instances 3 to 2; live 57 to 41, frozen 264 to 323); the answer is the same
  // Zone odds: the answer is the same; 2 fewer reads remembered (frozen 323 -> 321)
  // Re-counted run pace (scripts/odds-recount.ts) and the bare-remote belief (hiddenPool.ts rootAgendaBelief): the same
  // answer; frozen 321 -> 323, live 40 -> 40
  // Build 1 support slot, on the re-counted odds: one more Corp candidate played out (one more nested Runner, frozen 323 -> 347); the answer is the same
  // Agenda-chance owner (Spin Doctor's Runner branch): the answer moves from Spin Doctor in a new remote (inst-18) to
  // Karuna on R&D (inst-13); one fewer plannerOff board remembered (193 -> 179, frozen 347 -> 333)
  // R1 (plan.runnerIntake, 2 slots): the oracle's planner-on Runner plays out its slot lines too (plannerOff ranks 111 ->
  // 127, remember 179 -> 182, frozen 333 -> 352); the answer is the same
  oracle: {"answer":"{\"type\":\"INSTALL_CARD\",\"player\":\"corp\",\"cardInstanceId\":\"inst-13\",\"targetServerId\":\"rd\"}","live":40,"frozen":352,"byRole":{"nested.plannerOff":{"instances":19,"remember":182,"rank":127,"start":127,"played":75},"nested.plannerOn":{"instances":2,"remember":23,"rank":10,"start":10,"played":10}}},
  // R-C1 W2: the rollout's Archives run reads the walk's worth (-Inf before, runScore's); every other score is the same
  // W2 bar 9 (the ruling of 2026-11-30 00:14Z): the empty Archives run buys nothing over its click and is not offered (-Inf again)
  // Learned round 1 part 7 (triage V): every score re-recorded under the Runner's shipped round 1 table (the install leads
  // as before; runs fall under the point steps x0.667); the fault still changes the list
  // Learned round 2 (triage V): every score re-recorded under the Runner's round 2 table; the install still leads, the
  // fault still changes the list
  // Re-counted run pace (scripts/odds-recount.ts): scores move, the order moves (recorded)
  bar2RolloutGuard: [["{\"type\":\"INSTALL_CARD\",\"player\":\"runner\",\"cardInstanceId\":\"inst-46\"}",3.379997],["{\"type\":\"INITIATE_RUN\",\"player\":\"runner\",\"targetServerId\":\"hq\"}",0.842043],["{\"type\":\"INITIATE_RUN\",\"player\":\"runner\",\"targetServerId\":\"rd\"}",0.842043],["{\"type\":\"GAIN_CREDIT\",\"player\":\"runner\"}",-0.539808],["{\"type\":\"DRAW_CARD\",\"player\":\"runner\"}",-1.424977],["{\"type\":\"USE_ABILITY\",\"player\":\"runner\",\"cardInstanceId\":\"inst-63\",\"abilityIndex\":0}",-1.88094],["{\"type\":\"INSTALL_CARD\",\"player\":\"runner\",\"cardInstanceId\":\"inst-43\"}",-2.006198],["{\"type\":\"INSTALL_CARD\",\"player\":\"runner\",\"cardInstanceId\":\"inst-45\"}",-2.530846],["{\"type\":\"INSTALL_CARD\",\"player\":\"runner\",\"cardInstanceId\":\"inst-48\"}",-4.326],["{\"type\":\"PLAY_OPERATION_OR_EVENT\",\"player\":\"runner\",\"cardInstanceId\":\"inst-50\"}",-5.814411],["{\"type\":\"USE_ABILITY\",\"player\":\"runner\",\"cardInstanceId\":\"inst-63\",\"abilityIndex\":1}","-Inf"],["{\"type\":\"INITIATE_RUN\",\"player\":\"runner\",\"targetServerId\":\"archives\"}","-Inf"]],
  // R-C1 W2: as above, the Archives run reads the walk's worth (-2.03) in place of runScore's -Inf (S6's bound, gone since bar 4(b), marked it 0); every other score is the same
  // W2 bar 9: the empty Archives run buys nothing over its click and is not offered (-Inf); every other score is the same
  // R-C2 Part 2a: the run rows on the board's scale (remote-1 3.230573 to 3.4526, HQ and R&D 1.991889 to 2.213916: one click
  // on the board in place of runClick); every other score is the same, and the order is unchanged
  // Learned round 1 part 7 (triage V): every score re-recorded under the Runner's shipped round 1 table; the order of the
  // first four rows holds; the faults still change the list as before
  // Under the shipped Corp table (the reply Runners model it through published.corp): the scores re-recorded
  // Learned round 2 (triage V): every score re-recorded under the Runner's round 2 table; the order of the first four rows
  // holds; the faults still change the list as before
  // Learned round 2, Corp half (triage V): inst-48's install moves from -5.197076 to -5.198365 under the published Corp
  // round 2 table; every other score and the order are the same
  // Zone odds (hiddenPool.ts zoneAgendas): HQ and R&D read by the count, lean on this board (R&D -0.41, HQ -0.67, both
  // -0.36 at the pooled odds); every other score and the order of the first two rows are the same
  // Re-counted run pace (scripts/odds-recount.ts): scores move, the order moves (recorded)
  // The bare-remote belief (hiddenPool.ts rootAgendaBelief): scores move, the order moves (recorded). Agenda-chance owner
  // b1b (M5): Urtica Cipher's remote reads its trap share over the pool's assets and upgrades (one denominator), less than
  // traps over traps and agendas, so the remote-1 run moves up (the order holds)
  // R-336 (the damage clock reads the Corp's hand chance): the same order; the remote-1 run 1.527 -> 1.405, the installs and
  // the draw within 0.13
  bar2ReplyMemory: [["{\"type\":\"INSTALL_CARD\",\"player\":\"runner\",\"cardInstanceId\":\"inst-46\"}",5.055787],["{\"type\":\"INITIATE_RUN\",\"player\":\"runner\",\"targetServerId\":\"remote-1\"}",1.40475],["{\"type\":\"INITIATE_RUN\",\"player\":\"runner\",\"targetServerId\":\"hq\"}",0.007579],["{\"type\":\"INITIATE_RUN\",\"player\":\"runner\",\"targetServerId\":\"rd\"}",-0.368588],["{\"type\":\"GAIN_CREDIT\",\"player\":\"runner\"}",-1.46566],["{\"type\":\"DRAW_CARD\",\"player\":\"runner\"}",-2.122384],["{\"type\":\"INSTALL_CARD\",\"player\":\"runner\",\"cardInstanceId\":\"inst-45\"}",-2.668114],["{\"type\":\"INSTALL_CARD\",\"player\":\"runner\",\"cardInstanceId\":\"inst-43\"}",-3.321286],["{\"type\":\"INSTALL_CARD\",\"player\":\"runner\",\"cardInstanceId\":\"inst-48\"}",-5.17985],["{\"type\":\"PLAY_OPERATION_OR_EVENT\",\"player\":\"runner\",\"cardInstanceId\":\"inst-50\"}",-6.099307],["{\"type\":\"INITIATE_RUN\",\"player\":\"runner\",\"targetServerId\":\"archives\"}","-Inf"]],
};
function check(key: string, got: unknown) {
  if (process.env.RECORD) return void writeFileSync(`node_modules/.cache/runner-core-${key}.json`, JSON.stringify(got));
  expect(got).toEqual(RECORDED[key]);
}
