import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameState, createInitialGameState, executeAction, type GameAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { HeuristicRunnerAI, createAgent } from '../src/ai';
import { asSide, sideOff, tuning } from '../src/ai/synergy';
import { guessRunnerView, knownRdSlots } from '../src/ai/runnerReply';
import robust from './fixtures/search-hold-window-robust.json';
import t10 from './fixtures/hidden-draws-1001-t10.json';
import runnerT4 from './fixtures/runner-draws-1001-t4.json';
import runnerT5 from './fixtures/runner-draws-1001-t5.json';
import runnerT6 from './fixtures/runner-draws-1001-t6.json';

/**
 * plan.hiddenDraws (spec-search S6): the Corp planner plays its candidate turns from a guess of R&D (runnerReply.ts
 * guessHidden at the decision's seed), not R&D itself: the cards in R&D are hidden information (rule 10.2.2a), so the
 * order of the cards neither player has seen can't change the Corp's pick. Positions both players saw stay (knownRdSlots).
 */
const saved = tuning.plan.hiddenDraws;
afterEach(() => {
  tuning.plan.hiddenDraws = saved;
});

/** `s` with the R&D cards nobody has seen in reverse order. */
function reorderUnseen(s: GameState): GameState {
  const t = structuredClone(s);
  const fixed = knownRdSlots(s);
  const loose = t.corp.rd.filter((_, i) => !fixed.has(i)).reverse();
  t.corp.rd = t.corp.rd.map((c, i) => (fixed.has(i) ? c : loose.shift()!));
  return t;
}

const pick = (s: GameState) => JSON.stringify(new SimpleCorpAI().chooseAction(structuredClone(s)));

describe('plan.hiddenDraws', () => {
  it('is on by default', () => {
    expect(saved).toBe(true);
  });
  // The off half ("off, the real order changes the pick") was the ranking's: under the order the pick does not change at
  // this position even off (Step 4 Stage C7, c3-tests-both.md B); the honest property is what stays
  it('deal 1001 T10: the real order of the unseen R&D cards does not change the pick', () => {
    const s = t10 as unknown as GameState;
    tuning.plan.hiddenDraws = true;
    expect(pick(reorderUnseen(s))).toBe(pick(s));
  }, 120000);

  it('the pick does not depend on the order of the unseen R&D cards (deal 1031 T9)', () => {
    tuning.plan.hiddenDraws = true;
    const s = robust.state as unknown as GameState;
    const t = reorderUnseen(s);
    expect(t.corp.rd.map(c => c.instanceId)).not.toEqual(s.corp.rd.map(c => c.instanceId));
    expect(pick(t)).toBe(pick(s));
  }, 60000);
});

/**
 * The Runner's side (Jeff 2026-11-14: "AI runner should not see its own draws"): the Runner planner plays its candidate
 * turns from its own view (runnerReply.ts guessRunnerView), its stack shuffled, because the order of the stack is
 * hidden information (rule 10.2.2a). The fixtures are Runner planner decisions of deal 1001 (Normal v Normal, beta
 * 922dbca) where a candidate line draws and, playing from the real stack, the pick follows the stack's order.
 */
describe('plan.hiddenDraws for the Runner', () => {
  const shipped = [...sideOff.runner];
  afterEach(() => {
    sideOff.runner = [...shipped];
  });
  const reversed = (s: GameState) => {
    const t = structuredClone(s);
    t.runner.stack.reverse();
    return t;
  };
  const runnerPick = (s: GameState) => JSON.stringify(createAgent('runner').chooseAction(structuredClone(s)));

  it('is on for the Runner (not in sideOff.runner)', () => {
    expect(sideOff.runner).not.toContain('hiddenDraws');
  });
  // deal 1001 T5 at 2 clicks (R-14h commit 3, rulings 16 (d)): the T4 board's pick no longer turns on the stack's order
  // once a card drawn for a later turn is tested against that turn's money, so the board is the T4 fixture played on by
  // GameRunner (Normal Corp and Runner) to the first Runner board where the real stack's order changes the pick again
  // R-C1 W2: with the runs priced by the walk, T5's pick no longer turns on the real stack's order (both orders draw),
  // so T5 keeps only the view's half. T6 also draws from both orders since the damage clock reads the Corp's hand
  // chance. T4 too since the icebreakers are paid once with the ice they open (iceValues.ts paidOnIce). The control that the
  // real stack's order can change a pick is the recorded games' below
  for (const [name, fixture] of [['deal 1001 T4', runnerT4], ['deal 1001 T5', runnerT5], ['deal 1001 T6', runnerT6]] as const) {
    it(`${name}: from the Runner's view the stack's order does not change the pick (10.2.2a)`, () => {
      const s = fixture as unknown as GameState;
      expect(s.activePlayer).toBe('runner');
      sideOff.runner = [...shipped];
      expect(runnerPick(reversed(s))).toBe(runnerPick(s));
    }, 60000);
  }
  // Recorded games, the Runner's first click of a turn. On about one such board in four the real stack's order changes the pick
  // (55 of 199 scanned), so the control asks it of the four together: a changed price can move one of them
  const GAMES = [[37, 54], [83, 93], [125, 21], [147, 16]] as const;
  it(`games ${GAMES.map(([n, m]) => `#${n} #${m}`).join(', ')}: from the real stack the stack's order changes a pick, from the Runner's view none (10.2.2a)`, () => {
    const boards = GAMES.map(([n, move]) => {
      const r = JSON.parse(readFileSync(new URL(`./fixtures/human-games/report-${n}.json`, import.meta.url), 'utf8'));
      let s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
      if (r.startStops) s = { ...s, stops: r.startStops };
      for (const m of (r.moves as GameAction[]).slice(0, move)) s = executeAction(s, m);
      return s;
    });
    const moved = () => boards.filter(s => runnerPick(reversed(s)) !== runnerPick(s)).length;
    expect(boards.map(s => s.activePlayer)).toEqual(GAMES.map(() => 'runner'));
    sideOff.runner = [...shipped, 'hiddenDraws'];
    expect(moved()).toBeGreaterThan(0);
    sideOff.runner = [...shipped];
    expect(moved()).toBe(0);
  }, 120000);
  it('the rule ranking scores a draw on the guessed stack too: DRAW_CARD scores the same with the stack reversed (10.2.2a)', () => {
    const s = runnerT4 as unknown as GameState;
    const drawScore = (t: GameState) => asSide('runner', () => new HeuristicRunnerAI({}).rankMainActions(structuredClone(t)).find(r => r.action.type === 'DRAW_CARD')!.score);
    sideOff.runner = [...shipped, 'hiddenDraws'];
    expect(drawScore(reversed(s))).not.toBe(drawScore(s));
    sideOff.runner = [...shipped];
    expect(drawScore(reversed(s))).toBe(drawScore(s));
  });
  it("the Runner's view keeps its grip and its stack's cards, and only reorders the stack", () => {
    const s = runnerT4 as unknown as GameState;
    const ids = (cards: { instanceId: string }[]) => cards.map(c => c.instanceId);
    const v = guessRunnerView(s, 0);
    expect(ids(v.runner.grip)).toEqual(ids(s.runner.grip));
    expect([...ids(v.runner.stack)].sort()).toEqual([...ids(s.runner.stack)].sort());
    expect(ids(v.corp.rd)).toEqual(ids(s.corp.rd));
    expect(ids(v.corp.hq)).toEqual(ids(s.corp.hq));
    // the deal does not follow the real order (the cards are dealt from instance-id order)
    expect(ids(guessRunnerView(reversed(s), 0).runner.stack)).toEqual(ids(v.runner.stack));
  });
});
