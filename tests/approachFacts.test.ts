/**
 * R-C1 W0b commit 0 (brief runner-rework/briefs/rc1-w0b-walk-misreads.md rev 1, items 1-4; R-10d): the approach toll as a
 * card fact (HoldFacts.approach, the same shape as HoldFacts.encounter) and the pins its readers rely on.
 *  - The shape the Runner's four toll readers can express (iceCosts.ts approachTolls: approachCost, runShortfall,
 *    approachClickReserve, prompts.ts's answer) is pinned here over CARDS, not by a throw in play (red team M9): every
 *    `approach` entry with a `toll` has exactly `toll: { endRun: true }` and `unless: { clicks, credits }`.
 *  - The engine's flow (src/core/scripts/corpCards.ts manegarmFlow) offers exactly the option ids prompts.ts maps
 *    (APPROACH_OPTIONS) and 'end', so a second approach card cannot fall to 'end' silently (S red team M5).
 *  - `unless`'s keys are alternatives, any ONE, the Runner's choice (1.16.11b: a nested cost): the walk's toll folds them
 *    so, the credits alternative included (Corp side's condition 5).
 * Rules (Null Signal Games Netrunner Comprehensive Rules v26.03): 6.9.4g "The Runner approaches the attacked server";
 * 1.16.11b nested costs.
 */
import { describe, expect, it } from 'vitest';
import { GameState, activePrompt, executeAction, getLegalActions } from '../src/core';
import { CARDS } from '../src/ai/cards';
import { APPROACH_OPTIONS } from '../src/ai/prompts';
import { approachCost, approachTolls } from '../src/ai/iceCosts';
import { SearchIce, Walk, WalkBoard, WalkState } from '../src/ai/corp/hold';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';

const APPROACH = Object.entries(CARDS).filter(([, e]) => e.holdFacts?.approach);
const TOLLS = APPROACH.filter(([, e]) => e.holdFacts!.approach!.toll);

describe('HoldFacts.approach (R-10d)', () => {
  it('Manegarm Skunkworks has the approach toll, and every approach toll has the one shape its readers express', () => {
    expect(TOLLS.map(([code]) => code)).toContain('30042');
    for (const [code, e] of TOLLS) {
      const a = e.holdFacts!.approach!;
      expect({ code, toll: a.toll, keys: Object.keys(a).sort(), unless: Object.keys(a.unless ?? {}).sort() }).toEqual({ code, toll: { endRun: true }, keys: ['toll', 'unless'], unless: ['clicks', 'credits'] });
      expect(typeof a.unless!.clicks === 'number' && typeof a.unless!.credits === 'number').toBe(true);
    }
  });

  /** The card's approach prompt, rezzed in a remote with no ice, the Runner at `clicks` clicks and `credits` credits. */
  function approachPrompt(code: string, clicks: number, credits: number) {
    const s0 = newGame();
    installCorpForTest(s0, code, 'remote-1', true);
    startRunnerTurn(s0);
    s0.runner.clicks = clicks;
    s0.runner.credits = credits;
    let s: GameState = executeAction(s0, { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'remote-1' });
    for (let i = 0; i < 20 && s.activeRun && !activePrompt(s); i++) {
      const step = [...getLegalActions(s, 'runner'), ...getLegalActions(s, 'corp')].find(a => a.type === 'CONTINUE_RUN');
      if (!step) break;
      s = executeAction(s, step);
    }
    const p = activePrompt(s);
    return p && p.kind === 'effect_choice' && p.source.cardCode === code ? p : undefined;
  }

  // The ruling of 2026-11-29 01:45Z (X-04, rule 1.16.1: an option the player cannot pay is not offered): the flow offers
  // `end` always and only ids prompts.ts maps, each non-end id an `unless` key; an option it cannot pay is dropped, and
  // prompts.ts's answer chooses among those offered (tests/runnerRc1Pins.test.ts R-14m: clicks dropped, pay or end)
  it.each(TOLLS.map(([code]) => code))('%s: the engine offers end always and only the ids prompts.ts maps, an unpayable one dropped (corpCards.ts manegarmFlow)', code => {
    const u = CARDS[code].holdFacts!.approach!.unless!;
    const all = approachPrompt(code, u.clicks! + 1, u.credits!);
    for (const p of [all, approachPrompt(code, u.clicks! + 1, u.credits! - 1), approachPrompt(code, u.clicks!, u.credits! - 1)]) {
      const ids = p?.options.map(o => o.id) ?? [];
      expect(ids).toContain('end');
      for (const id of ids) if (id !== 'end') expect(Object.keys(u)).toContain(APPROACH_OPTIONS[id]);
    }
    expect(all?.options.map(o => o.id).sort()).toEqual([...Object.keys(APPROACH_OPTIONS), 'end'].sort());
    // The entry's `unless` is the engine option's cost (X-04's `needs`, rules 1.16.11): the walk reads the entry, the
    // engine checks the option; one number in two places, pinned equal
    for (const o of all?.options ?? []) if (o.id !== 'end') expect({ id: o.id, needs: o.needs }).toEqual({ id: o.id, needs: { [APPROACH_OPTIONS[o.id]]: u[APPROACH_OPTIONS[o.id]] } });
    // Each id pays the alternative it names: with neither, only the end is offered
    expect(approachPrompt(code, u.clicks! + 1, u.credits! - 1)?.options.map(o => o.id).sort()).toEqual(['clicks', 'end']);
    expect(approachPrompt(code, u.clicks!, u.credits! - 1)?.options.map(o => o.id)).toEqual(['end']);
    expect(Object.values(APPROACH_OPTIONS).sort()).toEqual(Object.keys(u).sort());
  });

  it('approachTolls reads rezzed root cards with a toll only, one a copy', () => {
    const s = newGame();
    installCorpForTest(s, '30042', 'remote-1', true);
    installCorpForTest(s, '30042', 'remote-1', false);
    expect(approachTolls(s, 'remote-1')).toEqual([{ clicks: 2, credits: 5 }]);
    expect(approachTolls(s, 'hq')).toEqual([]);
    // The greedy formula kept (approachCost, R-10d): clicks when there are 2, else 5 credits
    expect(approachCost(s, 'remote-1', 2, 0)?.credits).toBe(0);
    expect(approachCost(s, 'remote-1', 1, 5)?.credits).toBe(5);
    expect(approachCost(s, 'remote-1', 1, 4)).toBeNull();
  });
});

/** A gathered board with nothing on it but what a toll reads. */
const BOARD: WalkBoard = { badPublicity: 0, threat: 0, hq: 0, tags: 0, grip: 5, rig: [], lenders: [], plans: {}, types: {}, firstDraw: 1, runBegins: [], bypasses: [] };
const WS: WalkState = { clicks: 0, tags: 0, grip: 5, stack: 10, drew: false, chose: [], corp: 0, fund: 0, bp: 0, hosted: 0, stealth: 0, programs: 0, virus: [], power: [], gone: [], up: [], spike: false, mayfly: [], trashed: [], moved: false, runs: 0, used: [], usedRun: [], enc: 0 };
/** A rezzed ice with no subroutines, its encounter toll `e`. */
const tollIce = (e: SearchIce['encounterFacts']): SearchIce =>
  ({ id: 'i', rezzed: true, rezCost: 0, inS: false, subs: [], types: [], botulus: [], bypassers: [], bioroid: false, breakClicks: [], anyBreaker: true, encounterFacts: e, granters: [], liability: false, rezPays: [] }) as unknown as SearchIce;

describe("a toll's unless: alternatives, any one, the Runner's choice (1.16.11b)", () => {
  const need = (ws: Partial<WalkState>) => new Walk(BOARD, [{ server: 'remote-1', ice: [tollIce({ toll: { endRun: true }, unless: { clicks: 2, credits: 5 } })] }]).fromIce({ ...WS, ...ws }, 0);
  it('the clicks alone pay it, or the credits alone, never both', () => {
    expect(need({ clicks: 2 })).toBe(0);
    expect(need({ clicks: 1 })).toBe(5);
    // The credits through the traversal's source order (row 1): the run's own credits first, then the pool
    expect(need({ clicks: 1, hosted: 3 })).toBe(2);
    expect(need({ clicks: 1, fund: 5 })).toBe(0);
  });
});
