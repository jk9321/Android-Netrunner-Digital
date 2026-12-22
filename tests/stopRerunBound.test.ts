/**
 * The second run after a run stopper's end (walk/traversal.ts `stops` and `ended`): it is not walked where the end is
 * already worth more to the Runner than being let in, since the Corp keeps the lower of the two and running again can
 * only raise the end. Rules (Comprehensive Rules v26.03): 6.9.4e (the Corp's paid ability window before the approach),
 * 6.1.4 (ending the run), 5.2.7f (the next run is a new run).
 * A test reading over the traversal: each way's value is given, and `newRun` counts the second runs walked.
 */
import { describe, expect, it } from 'vitest';
import { Traversal } from '../src/ai/walk/traversal';
import type { Reading, WalkBoard, WalkState, WalkStopper } from '../src/ai/walk/traversal';

/** The Runner's worth of being let in, of each end by the use that made it (`${stopper}.${use}`), and of the second run's breach. */
interface Worths {
  letIn: number;
  out: Record<string, number>;
  again: number;
}

const stopper = (id: string): WalkStopper => ({ id, window: 'paid', credits: 0, hq: 0, tags: 0, uses: [{ card: `${id}-card`, ice: false, rezzed: true, loss: 0 }] });
const board = (b: Partial<WalkBoard> = {}): WalkBoard => ({ badPublicity: 0, threat: 0, hq: 5, tags: 0, grip: 5, rig: [], lenders: [], plans: {}, types: {}, bypasses: [], firstDraw: 1, runBegins: [], ...b });
const start: WalkState = { clicks: 1, tags: 0, grip: 5, stack: 10, drew: false, chose: [], corp: 5, fund: 0, bp: 0, hosted: 0, stealth: 0, programs: 0, virus: [], power: [], gone: [], up: [], spike: false, mayfly: [], trashed: [], moved: false, runs: 0, used: [], usedRun: [], enc: 0 };

/** One run on a server with no ice, a click left for a second run: its value and how many second runs were walked, with the bound and without. */
function walk(w: Worths, stoppers: WalkStopper[], b: Partial<WalkBoard> = {}): { value: number; reruns: number; plain: { value: number; reruns: number } } {
  const ask = (bound: boolean) => {
    let reruns = 0;
    const r: Reading<number> = {
      cutsEnding: false,
      keysClicks: true,
      keyTail: () => '',
      leavesOut: true,
      jackOut: false,
      orEndTakesEnd: false,
      noStealEnds: true,
      trashForCostBound: true,
      fail: -Infinity,
      flatline: -100,
      runner: Math.max,
      corp: Math.min,
      payPool: (ws, _n, then) => then(ws),
      lose: (ws, _n, then) => then(ws),
      gain: (ws, _n, then) => then(ws),
      creditsAtMost: (ws, _n, next) => next(ws),
      corpRicher: (ws, next) => next(ws),
      breach: ws => (ws.reran ? w.again : w.letIn),
      end: ws => w.out[(ws.stop ?? []).join()],
      chance: (_p, yes) => yes(),
      newRun: ws => {
        reruns++;
        return ws;
      },
      ...(bound ? { value: (v: number) => v } : {}),
    };
    return { value: new Traversal<number>(r, board(b), [{ server: 'hq', ice: [], stoppers }]).fromRunStart(start), reruns };
  };
  return { ...ask(true), plain: ask(false) };
}

describe('the second run after a stopper\'s end', () => {
  it('is not walked where the end is above being let in: the Corp does not stop either way', () => {
    expect(walk({ letIn: 2, out: { '0.0': 3 }, again: 10 }, [stopper('a')])).toEqual({ value: 2, reruns: 0, plain: { value: 2, reruns: 1 } });
  });

  it('is walked on a tie: the stop is kept there if the second run is worth no more', () => {
    expect(walk({ letIn: 2, out: { '0.0': 2 }, again: 1 }, [stopper('a')])).toEqual({ value: 2, reruns: 1, plain: { value: 2, reruns: 1 } });
  });

  it('is walked where the stop looks worth it and the second run undoes it (the bait run)', () => {
    // Stopped for good the run is worth 0; run again, 10: so the Corp lets it in
    expect(walk({ letIn: 2, out: { '0.0': 0 }, again: 10 }, [stopper('a')])).toEqual({ value: 2, reruns: 1, plain: { value: 2, reruns: 1 } });
  });

  it('with two stops, is walked only for the one worth using, which still decides', () => {
    expect(walk({ letIn: 2, out: { '0.0': 5, '1.0': 0 }, again: 1 }, [stopper('a'), stopper('b')])).toEqual({ value: 1, reruns: 1, plain: { value: 1, reruns: 2 } });
  });

  it('is not walked for an end the Runner may pay off either (M.I.C.: "unless the Runner spends [click]"), its other answer still read', () => {
    const mic: WalkStopper = { ...stopper('mic'), unless: { clicks: 1 } };
    expect(walk({ letIn: 2, out: { '0.0': 3 }, again: 10 }, [mic])).toEqual({ value: 2, reruns: 0, plain: { value: 2, reruns: 1 } });
    // Below being let in, the Runner pays the click and is let in, or runs again
    expect(walk({ letIn: 2, out: { '0.0': 0 }, again: 1 }, [mic])).toEqual({ value: 2, reruns: 1, plain: { value: 2, reruns: 1 } });
  });

  it('is walked as before where the run\'s first end may not stand (WalkBoard.firstEnd)', () => {
    const a = walk({ letIn: 2, out: { '0.0': 3 }, again: 10 }, [stopper('a')], { firstEnd: { x: 1 } });
    expect(a.reruns).toBeGreaterThan(0);
    expect({ value: a.value, reruns: a.reruns }).toEqual(a.plain);
  });
});
