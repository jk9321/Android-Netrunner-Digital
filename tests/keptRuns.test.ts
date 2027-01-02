import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { type GameState, executeAction } from '../src/core';
import { createAgent } from '../src/ai';
import { RUNS, UNREAD, runCounts, runOnce } from '../src/ai/boards';
import { inDecision } from '../src/ai/handValues';
import { asSide, frameChecks } from '../src/ai/pricing';
import { runLine } from '../src/ai/runner/runLine';
import { askedFreeze, memo } from '../src/ai/valueModel';
import { walkWork } from '../src/ai/walk/traversal';
import { decisionWork, runnerDecisionView } from '../src/ai/turnPlanner';
import { evalCalls } from '../src/ai/workMeter';

/**
 * A run question's answer remembered for the rest of a decision (boards.ts runOnce): served only to a board that holds all
 * a run reads, with the work meter and the grains of later questions as if it had been asked again.
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const decides = <T>(s: GameState, fn: () => T): T => asSide('runner', () => inDecision(s, 'runner', fn));
const after = RUNS.after;
afterEach(() => {
  RUNS.after = after;
  askedFreeze.on = frameChecks.on = true;
});

const s = read('runner-draws-1001-t6.json');
const copy = (change: (b: GameState) => void = () => {}): GameState => {
  const b = structuredClone(s);
  change(b);
  return b;
};
const none = () => '';
/** A question that walks `n`, and how often it was asked. */
const question = (n = 1, also: () => void = () => {}) => {
  const q = { asked: 0, ask: () => (q.asked++, (walkWork.q += n), also(), { worth: 1 }) };
  return q;
};
/** Whether an answer given on the first board is served on the second, in one decision. */
const served = (a: GameState, b: GameState, { q = question(), names = ['hq', 'hq'], marks = none } = {}): boolean => {
  RUNS.after = 0;
  return decides(s, () => {
    runOnce(a, names[0], marks, q.ask);
    runOnce(b, names[1], marks, q.ask);
    return q.asked === 1;
  });
};

describe('a kept run', () => {
  // As in play: a hit is served, not checked
  const play = <T>(fn: () => T): T => {
    frameChecks.on = false;
    return fn();
  };

  it('is served to another board object that holds the same, its log, signals, random state and counters aside', () => {
    play(() => {
      expect(served(copy(), copy())).toBe(true);
      expect(served(copy(), { ...copy(), log: [], signals: undefined, rng: 7, nextInstanceId: 9999, nextPromptId: 9999 } as unknown as GameState)).toBe(true);
    });
  });

  it('is not served where an open prompt, what waits behind it, a copy in the stack or the heap, or the order of the heap differs', () => {
    const heap = s.runner.stack.slice(0, 2);
    const changes: ((b: GameState) => void)[] = [
      b => void (b.pendingPrompts = [{ id: 'p', side: 'runner', options: [] }] as unknown as GameState['pendingPrompts']),
      b => void ((b as unknown as { whenSettled: unknown }).whenSettled = [{ kind: 'x' }]),
      b => void (b.runner.stack[0].instanceId = 'another-copy'),
      b => void (b.runner.credits += 1),
    ];
    play(() => {
      for (const change of changes) expect(served(copy(), copy(change)), String(change)).toBe(false);
      const heaped = (cards: typeof heap) => copy(b => void (b.runner.heap = cards));
      expect(served(heaped(heap), heaped(heap))).toBe(true);
      expect(served(heaped(heap), heaped([...heap].reverse()))).toBe(false);
    });
  });

  it('is not served to another question, after a grain changed, or in another decision', () => {
    play(() => {
      expect(served(copy(), copy(), { names: ['hq', 'rd'] })).toBe(false);
      let n = 0;
      expect(served(copy(), copy(), { marks: () => `${n}`, q: question(1, () => n++) })).toBe(false);
      const q = question();
      for (let i = 0; i < 2; i++) decides(s, () => runOnce(copy(), 'hq', none, q.ask));
      expect(q.asked).toBe(2);
    });
  });

  it('is not kept where its work can differ on the next board: a board priced, an answer served that had walked, another run asked', () => {
    play(() => {
      expect(served(copy(), copy(), { q: question(1, () => evalCalls.n++) })).toBe(false);
      const walked = copy();
      decides(s, () => {
        memo(walked, 'test-walked', () => ++walkWork.q);
        const q = question(1, () => memo(walked, 'test-walked', () => 0));
        RUNS.after = 0;
        for (let i = 0; i < 2; i++) runOnce(copy(), 'hq', none, q.ask);
        expect(q.asked).toBe(2);
      });
      expect(served(copy(), copy(), { q: question(1, () => void runOnce(copy(), 'inside', none, () => ({}))) })).toBe(false);
    });
  });

  it('costs on the meter what the run cost, and is kept only once the runs of the decision have taken RUNS.after', () => {
    play(() => {
      RUNS.after = 10;
      decides(s, () => {
        const q = question(6);
        const meter = decisionWork();
        for (const [asked, work] of [[1, 6], [2, 12], [2, 18], [2, 24]]) {
          runOnce(copy(), 'hq', none, q.ask);
          expect([q.asked, meter()]).toEqual([asked, work]);
        }
      });
    });
  });

  it('is asked again under the frame checks, and one that differs, in its answer or its work, throws; nobody can write to it', () => {
    let n = 0;
    expect(() => served(copy(), copy(), { q: { asked: 0, ask: () => ({ worth: ++n }) } })).toThrow('differs from the run asked again');
    expect(() => served(copy(), copy(), { q: { asked: 0, ask: () => ((walkWork.q += ++n), { worth: 1 }) } })).toThrow('work differs');
    decides(s, () => expect(Object.isFrozen(runOnce(copy(), 'hq', none, () => ({ line: [] })))).toBe(true));
  });
});

describe('a run on a real board', () => {
  const view = () => decides(s, () => runnerDecisionView(s));

  it('is the same object on a board with the same content, and asked apart with a prompt open', () => {
    frameChecks.on = false;
    RUNS.after = 0;
    const v = view();
    decides(s, () => {
      const id = Object.keys(v.corp.servers).find(x => v.corp.servers[x].ice.some(c => c.isRezzed))!;
      const met = executeAction(v, { type: 'INITIATE_RUN', player: 'runner', targetServerId: id });
      expect(met.pendingPrompts).toEqual([]);
      const asked = runLine(met, id);
      expect(asked.refused).toBeUndefined();
      expect(runLine(structuredClone(met), id)).toBe(asked);
      const prompted = structuredClone(met);
      prompted.pendingPrompts = [{ id: 'p', side: 'runner', kind: 'choose', options: [] }] as unknown as GameState['pendingPrompts'];
      const open = runLine(prompted, id);
      expect(open).not.toBe(asked);
      expect(open.refused).toBe('prompt');
      expect(runLine(structuredClone(met), id, { memory: new Map([['an-ice', 'its-code']]) })).not.toBe(asked);
    });
  });

  it('reads none of the fields its key leaves out', () => {
    const thrower = () => {
      throw new Error('a run read a field left out of its key');
    };
    const poison = new Proxy({}, { get: thrower, has: thrower, ownKeys: thrower, getOwnPropertyDescriptor: thrower });
    const left = UNREAD.filter(f => f !== 'pendingPrompts' && f !== 'whenSettled');
    askedFreeze.on = frameChecks.on = false;
    const v = view();
    for (const id of Object.keys(v.corp.servers)) {
      const real = decides(s, () => runLine(v, id));
      const blind = { ...structuredClone(v), ...Object.fromEntries(left.map(f => [f, poison])) } as GameState;
      expect(decides(s, () => runLine(blind, id))).toEqual(real);
    }
  });
});

describe('a decision with kept runs', () => {
  const decision = (name: string, side: 'corp' | 'runner', keep: number, checks: boolean) => {
    RUNS.after = keep;
    frameChecks.on = checks;
    runCounts.hits = 0;
    const meter = decisionWork();
    const action = createAgent(side, 'normal').chooseAction(read(name));
    return { action, work: meter(), hits: runCounts.hits };
  };

  // The first passes the Runner's work cap (8,000); on the second B-1001 is live, whose denial is priced once a decision
  for (const [name, side] of [['rdF199/leo-1142-t13.json', 'runner'], ['issue-110-t16.json', 'runner']] as const)
    it(`${name}: the same pick and the same work as with every run asked again, and every hit is right`, () => {
      const asked = decision(name, side, Infinity, false);
      const kept = decision(name, side, 0, false);
      expect(asked.hits).toBe(0);
      expect(kept.hits).toBeGreaterThan(0);
      expect({ ...kept, hits: 0 }).toEqual(asked);
      expect(decision(name, side, 0, true).action).toEqual(asked.action);
    }, 240_000);
});
