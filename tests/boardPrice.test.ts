import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { GameState, executeAction, getLegalActions } from '../src/core';
import { createAgent } from '../src/ai';
import { GameRunner } from '../src/ai/playout';
import { PRICES_FIRST, UNREAD, priceAudit, priceOnce } from '../src/ai/boards';
import { evaluate } from '../src/ai/evaluate';
import { asSide, frameChecks, pricing } from '../src/ai/pricing';
import { inDecision, withKnownCards } from '../src/ai/handValues';
import { askedFreeze, memo } from '../src/ai/valueModel';
import { walkWork } from '../src/ai/walk/traversal';
import { evalCalls } from '../src/ai/workMeter';
import { PLANNER, decisionWork } from '../src/ai/turnPlanner';
import { dealState } from '../scripts/stage-a/harness';


/**
 * A board's price remembered in the Runner's own decisions (boards.ts priceOnce): the fields its key leaves out are read by no price, a
 * price is served only in its own frame and decision, and the work meter and its cap read as if nothing were remembered.
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
/** Throws whatever is read of it. */
const poison = (field: string): never => {
  const thrower = () => {
    throw new Error(`a price read ${field}`);
  };
  return new Proxy({}, { get: thrower, has: thrower, ownKeys: thrower, getOwnPropertyDescriptor: thrower }) as never;
};
/** The board with every left-out field set to `of(field)`, the stack and heap with other copies of their cards, the heap turned round. */
const without = (s: GameState, of: (field: string) => unknown): GameState => {
  const others = (zone: GameState['runner']['stack'], at: string) => zone.map((c, i) => ({ ...c, instanceId: `${at}-${i}` }));
  return { ...s, ...Object.fromEntries(UNREAD.map(f => [f, of(f)])), runner: { ...s.runner, stack: others(s.runner.stack, 'stack'), heap: others(s.runner.heap, 'heap').reverse() } } as GameState;
};
const runnerDecides = <T>(s: GameState, fn: () => T): T => asSide('runner', () => inDecision(s, 'runner', fn));
/** The decision's prices, past the first ones, which are not remembered. */
const past = () => {
  const prices = pricing().anchor!.prices!;
  prices.asked = PRICES_FIRST;
  return prices.kept;
};

/** The Runner's turns of some games: each board it decides on, and the boards one play on. */
function boards(seeds: number[], steps = 180): [GameState, GameState[]][] {
  const out: [GameState, GameState[]][] = [];
  for (const seed of seeds) {
    const game = new GameRunner(dealState(seed), { corp: createAgent('corp'), runner: createAgent('runner') });
    for (let i = 0; i < steps && !game.state.winner; i++) {
      const s = game.state;
      if (i % 15 === 0 && s.activePlayer === 'runner') out.push([s, getLegalActions(s, 'runner').map(a => executeAction(s, structuredClone(a)))]);
      if (!game.step()) break;
    }
  }
  return out;
}

afterEach(() => {
  askedFreeze.on = frameChecks.on = true;
  priceAudit.on = false;
});

describe("a remembered price's key", () => {
  it('leaves out only what no price reads: the price is the same with those fields missing, and with fields that throw when read', () => {
    // Off as in play: the checks themselves go through every field of a board
    askedFreeze.on = frameChecks.on = false;
    let priced = 0;
    for (const [root, ends] of boards([1001])) {
      for (const s of [root, ...ends]) {
        for (const side of ['runner', 'corp'] as const) {
          // A decision for each board, so nothing is served from the one before
          const real = runnerDecides(root, () => evaluate(s, side));
          expect(runnerDecides(root, () => evaluate(without(s, poison), side))).toBe(real);
          expect(runnerDecides(root, () => evaluate(without(s, () => undefined), side))).toBe(real);
          priced++;
        }
      }
    }
    expect(priced).toBeGreaterThan(100);
  }, 240_000);
});

describe('a remembered price', () => {
  const s = boards([1001], 31)[0][0];
  const copy = () => structuredClone(s);

  it('is served to another board object that holds the same, costs one evaluate entry, and goes with its decision', () => {
    runnerDecides(s, () => {
      const prices = past();
      const value = evaluate(copy(), 'runner');
      expect(prices.size).toBe(1);
      const from = evalCalls.n;
      expect(evaluate({ ...copy(), log: [] }, 'runner')).toBe(value);
      expect(evalCalls.n - from).toBe(1);
      expect(prices.size).toBe(1);
      evaluate({ ...copy(), runner: { ...s.runner, credits: s.runner.credits + 1 } }, 'runner');
      expect(prices.size).toBe(2);
    });
    runnerDecides(s, () => expect(pricing().anchor!.prices).toEqual({ asked: 0, kept: new Map() }));
  });

  it("is not kept among a decision's first prices", () => {
    runnerDecides(s, () => {
      evaluate(copy(), 'runner');
      expect(pricing().anchor!.prices).toEqual({ asked: 1, kept: new Map() });
    });
  });

  it('is not served once the decision has seen another card of a hand', () => {
    runnerDecides(s, () => {
      const prices = past();
      evaluate(copy(), 'runner');
      withKnownCards('runner', [s.runner.stack[0].instanceId], () => evaluate(copy(), 'runner'));
      expect(prices.size).toBe(2);
    });
  });

  it("is not kept when it walked, or read an answer already in the board's memo that had walked", () => {
    runnerDecides(s, () => {
      const prices = past();
      // Prices of one evaluate entry each: one that walks nothing, one that reads a walking answer, one that reads it through another answer
      const walked = (b: GameState) => memo(b, 'test-walked', () => ++walkWork.q);
      const price = (read: (b: GameState) => unknown) => (b: GameState) => {
        evalCalls.n++;
        read(b);
        return 1;
      };
      for (const read of [walked, (b: GameState) => memo(b, 'test-through', () => walked(b))]) {
        const b = copy();
        // The answer walks on the first ask; then it is there, and the price's own work reads as one evaluate entry
        for (const walks of [1, 0, 0]) {
          const from = walkWork.q;
          priceOnce(b, 'runner', price(read));
          expect(walkWork.q - from).toBe(walks);
          expect(prices.size).toBe(0);
        }
      }
      // The first read of an answer that reads one already there
      const b = copy();
      walked(b);
      for (let i = 0; i < 2; i++) priceOnce(b, 'runner', price(x => memo(x, 'test-through', () => walked(x))));
      expect(prices.size).toBe(0);
      priceOnce(b, 'runner', price(() => memo(b, 'test-plain', () => 1)));
      expect(prices.size).toBe(1);
    });
  });

  it("is not kept in a Corp's decision, nor when the Corp reads the Runner's side in one", () => {
    asSide('corp', () =>
      inDecision(s, 'corp', () => {
        const prices = past();
        evaluate(copy(), 'corp');
        asSide('runner', () => evaluate(copy(), 'runner'));
        expect(prices.size).toBe(0);
      }),
    );
  });
});

describe('the work cap with remembered prices', () => {
  const saved = PLANNER.workCap.runner;
  afterEach(() => {
    PLANNER.workCap.runner = saved;
  });
  /** One whole Runner decision, its metered work and the prices served; `again`: every price served is worked out again. */
  const decision = (s: GameState, again: boolean) => {
    Object.assign(priceAudit, { on: again, hits: 0, values: 0, work: 0 });
    const meter = decisionWork();
    const action = createAgent('runner').chooseAction(structuredClone(s));
    return { action, metered: meter(), audit: { ...priceAudit } };
  };

  it('cuts at the same place: the same pick and the same work, uncapped and at the real cap, which stops this board', () => {
    const s = read('rdF199/leo-1142-t13.json');
    // Uncapped it meters 11,484, past the real cap (8,000)
    const metered = [Infinity, saved].map(cap => {
      PLANNER.workCap.runner = cap;
      const again = decision(s, true), served = decision(s, false);
      expect(again.audit).toMatchObject({ values: 0, work: 0 });
      expect(again.audit.hits).toBeGreaterThan(0);
      expect(served.action).toEqual(again.action);
      expect(served.metered).toBe(again.metered);
      return served.metered;
    });
    expect(metered[0]).toBeGreaterThan(saved);
    expect(metered[1]).toBeLessThan(metered[0]);
  }, 240_000);
});
