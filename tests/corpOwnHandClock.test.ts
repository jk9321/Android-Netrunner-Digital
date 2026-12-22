import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { CardInstance, GameAction, GameState, createCardInstance } from '../src/core';
import { HeuristicRunnerAI, createAgent } from '../src/ai';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { certainHit, clearDamageThreats, clockCountsCard, handThreatCounts, survivesClock } from '../src/ai/damageClock';
import { damageClock, tagDamage } from '../src/ai/evaluate';
import { clearHandCaches } from '../src/ai/handValues';
import { runnerDecisionView } from '../src/ai/turnPlanner';
import { clearBuildTargets, flatlineWorth } from '../src/ai/valueModel';
import { giveCard, installIceForTest, newGame } from './helpers';

/**
 * The Corp's damage clock reads its own HQ while the Corp decides (damageClock.ts ClockAt.ownHand, ownHandRead):
 * a damage operation it holds is a hit it can make, not a chance from the unseen pool. The Runner never sees it
 * (rule 10.2.2a; RULE-HIDDEN-INFO): neither a deciding Runner nor the Runner the Corp samples.
 */
const END_OF_THE_LINE = '33125'; // remove 1 tag as a cost: 4 meat
const MR = '35078'; // threat 4, after a successful run: 4 meat unless the Runner pays 8
const NEUROSPIKE = '30049'; // X net, X the points scored this turn
const HEDGE_FUND = '30075';
const SURE_GAMBLE = '30030';

const reset = () => {
  clearHandCaches();
  clearDamageThreats();
  clearBuildTargets();
};
beforeEach(reset);

const boards = (): Record<string, GameState> => JSON.parse(readFileSync(new URL('./fixtures/own-hand-clock.json', import.meta.url), 'utf8'));
const corp = <T>(f: () => T): T => asSide('corp', f);

/** The Corp's turn, no click left: `hq` in HQ, 10 credits, the Runner on `grip` cards, 0 credits and `tags` tags. */
function board(hq: string[], grip: number, tags: number): GameState {
  const s = newGame(5);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.grip = [];
  s.runner.stack = [0, 1, 2, 3, 4, 5].map(() => createCardInstance(s, SURE_GAMBLE));
  for (let i = 0; i < grip; i++) giveCard(s, 'runner', SURE_GAMBLE);
  for (const z of ['hq', 'rd']) installIceForTest(s, '30072', z, true);
  s.corp.rd.push(...s.corp.hq.splice(0));
  for (const code of hq) giveCard(s, 'corp', code);
  s.corp.credits = 10;
  s.corp.clicks = 0;
  s.runner.credits = 0;
  s.runner.tags = tags;
  s.runner.score = 4;
  return s;
}

describe("the Corp's clock reads its own HQ", () => {
  it('a held End of the Line is a hit next turn while the Runner is tagged, and nothing without a tag', () => {
    expect(corp(() => certainHit(board([END_OF_THE_LINE], 5, 1), 0, undefined, true).hit)).toBe(4);
    expect(corp(() => certainHit(board([END_OF_THE_LINE], 5, 0), 0, undefined, true).hit)).toBe(0);
    const lethal = board([END_OF_THE_LINE], 3, 1);
    expect(corp(() => damageClock(lethal, 'corp'))).toBeCloseTo(corp(() => flatlineWorth(lethal)), 6);
  });

  it('two copies need two tags: each removes one to be played', () => {
    const hq = [END_OF_THE_LINE, END_OF_THE_LINE];
    expect(corp(() => certainHit(board(hq, 5, 1), 0, undefined, true).hit)).toBe(4);
    expect(corp(() => certainHit(board(hq, 5, 2), 0, undefined, true).hit)).toBe(8);
  });

  it('a counted card is out of the unseen pool, so it is not read twice', () => {
    const s = board([END_OF_THE_LINE, HEDGE_FUND], 5, 1);
    const own = corp(() => handThreatCounts(s, true, undefined, true));
    const pool = handThreatCounts(s, true);
    expect(own.one).toBeLessThan(pool.one);
  });

  it("this turn's gates open a card this turn only: with no click left, Measured Response and Neurospike are no hit next turn", () => {
    const s = board([MR, NEUROSPIKE], 5, 0);
    s.runnerLastTurnRuns = [{ server: 'rd', successful: true }];
    s.turnFlags = { ...s.turnFlags, agenda_points_scored: 3 };
    const now = structuredClone(s);
    now.corp.clicks = 2;
    expect(corp(() => certainHit(s, 0, undefined, true).hit)).toBe(0);
    expect(corp(() => certainHit(now, 0, undefined, true).hit)).toBe(7);
  });

  it('a card an imagined line drew is not read (hidden draws)', () => {
    const s = board([END_OF_THE_LINE], 5, 1);
    const known = { corp: new Set<string>(), runner: null };
    expect(corp(() => withPricing({ known }, () => certainHit(s, 0, undefined, true).hit))).toBe(0);
  });

  it('Measured Response is paid once: its plan leaves the damage to the clock where the clock counts it', () => {
    const s = board([MR], 5, 0);
    s.runnerLastTurnRuns = [{ server: 'rd', successful: true }];
    const live = structuredClone(s);
    live.corp.clicks = 1;
    expect(corp(() => clockCountsCard(s, s.corp.hq[0]))).toBe(false);
    expect(corp(() => clockCountsCard(live, live.corp.hq[0]))).toBe(true);
    expect(asSide('runner', () => clockCountsCard(live, live.corp.hq[0]))).toBe(false);
  });
});

describe('real discards: End of the Line stays while the Runner is tagged', () => {
  for (const at of ['701440-161', '700545-277', '700091-100']) {
    it(at, () => {
      const s = boards()[at];
      const pick = createAgent('corp').chooseAction(s) as Extract<GameAction, { type: 'RESOLVE_PROMPT' }>;
      const gone = (pick.choice as { cardInstanceIds: string[] }).cardInstanceIds;
      expect(s.corp.hq.filter(c => gone.includes(c.instanceId)).map(c => c.cardCode)).not.toContain(END_OF_THE_LINE);
    }, 60_000);
  }
});

const hidden = (s: GameState): CardInstance[] => [...s.corp.hq, ...s.corp.rd, ...s.corp.archives.faceDown];
/** `s` with the codes of two hidden Corp cards swapped, so the Runner knows the same about both boards. */
function swapped(s: GameState, a: string, b: string): GameState {
  const t = structuredClone(s);
  const [x, y] = [a, b].map(id => hidden(t).find(c => c.instanceId === id)!);
  [x.cardCode, y.cardCode] = [y.cardCode, x.cardCode];
  return t;
}

/** The Runner's turn, tagged: End of the Line in HQ, and the same board with it in R&D instead. */
function runnerBoards(): [GameState, GameState] {
  const base = boards()['701440-runner'];
  const seen = new Set((base.corp.knownToRunner ?? []).map(k => k.id));
  const inHq = base.corp.hq.find(c => !seen.has(c.instanceId))!;
  const inRd = base.corp.rd.find(c => c.cardCode !== END_OF_THE_LINE && c.cardCode !== inHq.cardCode)!;
  const held = structuredClone(base);
  held.corp.hq.find(c => c.instanceId === inHq.instanceId)!.cardCode = END_OF_THE_LINE;
  return [held, swapped(held, inHq.instanceId, inRd.instanceId)];
}

describe("the Runner never reads the Corp's hand through the clock (RULE-HIDDEN-INFO)", () => {
  it('the boards differ to the Corp: only the first holds the hit', () => {
    const [held, not] = runnerBoards();
    expect(corp(() => damageClock(held, 'corp'))).toBeGreaterThan(corp(() => damageClock(not, 'corp')) + 1);
  });

  const reads = (s: GameState) => {
    reset();
    return [damageClock(s, 'corp'), damageClock(s, 'runner'), tagDamage(s, s.runner.tags + 1, 'corp'), survivesClock(s)];
  };
  // plan.hiddenDraws, as in play: the Runner decides on its own deal of the hidden cards (turnPlanner.ts runnerDecisionView)
  const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true } }, f);
  const decide = (s: GameState) => {
    reset();
    const ai = new HeuristicRunnerAI({ planner: true });
    const order = ai.rankMainActions(runnerDecisionView(s)).map(r => `${JSON.stringify(r.action)} ${r.score}`);
    return { order, pick: JSON.stringify(new HeuristicRunnerAI({ planner: true }).chooseAction(s)) };
  };

  it('a deciding Runner: every clock read, its order and its pick are the same', () => {
    const [held, not] = runnerBoards();
    expect(asSide('runner', () => reads(held))).toEqual(asSide('runner', () => reads(not)));
    expect(honest(() => decide(held))).toEqual(honest(() => decide(not)));
  }, 120_000);

  it('the Runner a Corp decision samples: the same, and the Runner view of the clock in a Corp frame too', () => {
    const [held, not] = runnerBoards();
    const sampled = (s: GameState) => honest(() => corp(() => asSide('runner', () => ({ reads: reads(s), ...decide(s) }))));
    expect(sampled(held)).toEqual(sampled(not));
    const view = (s: GameState) => (reset(), corp(() => [damageClock(s, 'runner'), tagDamage(s, s.runner.tags + 1, 'runner')]));
    expect(view(held)).toEqual(view(not));
  }, 120_000);

  it('the Corp a Runner decision, or a sampled Runner, imagines does not read the hand either', () => {
    const [held, not] = runnerBoards();
    const answer = (s: GameState) => corp(() => [damageClock(s, 'corp'), tagDamage(s, s.runner.tags + 1, 'corp')]);
    const inRunner = (s: GameState) => (reset(), asSide('runner', () => answer(s)));
    expect(inRunner(held)).toEqual(inRunner(not));
    // The Corp's answer inside the Runner a Corp decision samples: side and root side are both the Corp there
    const inSample = (s: GameState) => (reset(), corp(() => asSide('runner', () => answer(s))));
    expect(inSample(held)).toEqual(inSample(not));
  });
});
