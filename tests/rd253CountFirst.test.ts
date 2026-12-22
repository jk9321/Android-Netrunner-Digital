/**
 * R-253 "count first" (tracker R-253; brief netrunner-ai/runner-rework/briefs/rd-253-count-first.md rev 3; red team
 * adversarial/2026-12-04-rd-253/findings.md; Corp co-read rd-253-corp-coread.md). The break plans' hand-set spends read
 * the quantity's owner, so the fast price (icePrice, through BreakPlan.value) agrees with the walk's end price for the
 * same spend (RULE-ONE-OWNER). The pins compare with the walk's end board (walkWorth.ts endParts: its `counters` and
 * `damage` parts), not with an owner function, so a wrong owner cannot pass (red team S1).
 *   item 1  Hantu's boost counter (was 1.5): counterWorth 'virus' (hantuVirus)
 *   item 2  Lobisomem's power counter (was 1): counterWorth 'power'
 *   item 3  Audrey v2's counter (was 1) and grip discard (was 1.5): counterWorth 'virus', damageWorth on the discards
 *   item 5  a bioroid's break click (was 1.5): clickRate, the flat CLICK, in every frame (R-D ruling rev 3)
 *   item 7  a bounced card (Lethe): one function, bouncedCardPrice, read by SUB_ROWS' toGrip and the walk
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CardInstance, GameState } from '../src/core';
import { createCardInstance } from '../src/core/engine/gameState';
import { iceSubroutines } from '../src/core/engine/ice';
import { type RunOptions } from '../src/ai/runs';
import { iceCreditNeed, icePrice } from '../src/ai/iceCosts';
import { bestBreakPlan, breakPlans } from '../src/ai/breakPlans';
import { bouncedCardPrice, subroutineCost } from '../src/ai/subroutineCosts';
import { clickRate } from '../src/ai/valueModel';
import { counterWorth } from '../src/ai/counterValues';
import { damageWorth } from '../src/ai/damageClock';
import { gatherRun } from '../src/ai/runner/walkView';
import { endParts, outsidePrice, type EndBoard } from '../src/ai/runner/walkWorth';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';
import { modelling } from '../src/ai/pricing';
import '../src/ai';

const ANSEL = '30038';
const KARUNA = '30047';
const TITHE = '30073';
const PALISADE = '30072';
const HANTU = '35008';
const AUDREY = '34004';
const LOBISOMEM = '34090';
const CARMEN = '30015';
const OVERCLOCK = '30029';

/**
 * A board: `ice` rezzed alone on HQ, the rig `programs` (with `tokens`), `grip` the Runner's grip, 5 credits each.
 * `turn` 'runner': the Runner's turn at 4 clicks; 'corp': the Corp's, no run.
 */
function board(turn: 'runner' | 'corp', ice: string, programs: { code: string; tokens?: Record<string, number> }[], grip: string[] = [], seed = 1): { s: GameState; ice: CardInstance } {
  const s = newGame(seed);
  if (turn === 'runner') startRunnerTurn(s);
  s.runner.rig = { ...s.runner.rig, programs: [], hardware: [], resources: [] };
  s.runner.memoryUnitsUsed = 0;
  for (const p of programs) {
    const id = installProgramForTest(s, p.code);
    if (p.tokens) Object.assign(s.runner.rig.programs.find(c => c.instanceId === id)!, { tokens: { ...p.tokens } });
  }
  s.corp.servers.hq = { ...s.corp.servers.hq, ice: [] };
  const iceId = installIceForTest(s, ice, 'hq');
  if (grip.length) s.runner.grip = grip.map(code => createCardInstance(s, code));
  s.runner.credits = 5;
  s.corp.credits = 5;
  return { s, ice: s.corp.servers.hq.ice.find(c => c.instanceId === iceId)! };
}

const rigOf = (s: GameState) => [...s.runner.rig.programs, ...s.runner.rig.hardware, ...s.runner.rig.resources];
const planOf = (s: GameState, ice: CardInstance, code: string, side: 'runner' | 'corp' = 'runner') =>
  inDecision(s, side, () => breakPlans(s, ice, iceSubroutines(s, ice).length).find(p => p.plan.breaker.cardCode === code)!);

/**
 * The walk's end price of a spend on HQ's run (walkWorth.ts endParts), the parts that differ between an end board that
 * spends it and one that does not: no other spend, the line leaves the clicks after the run's own (so the draw-back
 * board is the asked one).
 */
function walkSpend(s: GameState, spend: { code: string; virus?: number; power?: number; discard?: number }): { counters: number; damage: number } {
  return inDecision(s, 'runner', () => {
    const options: RunOptions = {};
    const q = gatherRun(s, 'hq', options);
    if (typeof q === 'string') throw new Error(q);
    const i = q.rig.findIndex(c => c.cardCode === spend.code);
    const base: EndBoard = {
      kind: 'breach', pool: s.runner.credits, clicks: s.runner.clicks - 1, fund: 0, hosted: q.first.hosted, stealth: q.first.stealth, programs: q.first.programs, grip: s.runner.grip.length,
      damage: 0, core: 0, discard: 0, tags: 0, virus: [...q.first.virus], power: [...q.first.power], gone: [], bounced: [], noSteal: false, labels: [], corp: s.corp.credits, up: [],
    };
    const spent: EndBoard = { ...base, virus: [...base.virus], power: [...base.power], discard: spend.discard ?? 0, grip: s.runner.grip.length - (spend.discard ?? 0) };
    spent.virus[i] -= spend.virus ?? 0;
    spent.power[i] -= spend.power ?? 0;
    const outside = outsidePrice(s, q, options);
    const a = endParts(s, q, options, outside, s.runner.credits, base, 0);
    const b = endParts(s, q, options, outside, s.runner.credits, spent, 0);
    return { counters: b.counters - a.counters, damage: b.damage - a.damage };
  });
}

describe('R-253 item 1: Hantu\'s boost counter at the walk\'s price of a spent virus counter', () => {
  it('Karunā (sentry, printed 3, stronger than Hantu): one boost, its counter as the walk prices it (hantuVirus 1, was 1.5)', () => {
    const { s, ice } = board('runner', KARUNA, [{ code: HANTU, tokens: { virus: 2 } }]);
    const p = planOf(s, ice, HANTU);
    expect(p.plan.boostsNeeded).toBe(1);
    expect(p.spends.counters).toMatchObject({ kind: 'virus', n: 1 });
    const walk = walkSpend(s, { code: HANTU, virus: 1 });
    expect(walk.counters).toBeGreaterThan(0);
    expect(p.plan.value).toBeCloseTo(walk.counters, 9);
  });

  it('Tithe (printed 1, weaker than Hantu): no boost, nothing spent', () => {
    const { s, ice } = board('runner', TITHE, [{ code: HANTU, tokens: { virus: 2 } }]);
    expect(planOf(s, ice, HANTU).plan.value).toBe(0);
  });
});

describe('R-253 item 2: Lobisomem\'s power counter at the walk\'s price of a spent power counter', () => {
  it('Palisade (barrier): the counter-break plan\'s value is the walk\'s (was 1)', () => {
    const { s, ice } = board('runner', PALISADE, [{ code: LOBISOMEM, tokens: { power: 1 } }]);
    const p = planOf(s, ice, LOBISOMEM);
    expect(p.plan.breakByAbility).toBe(true);
    expect(p.spends.counters).toMatchObject({ kind: 'power', n: 1 });
    const walk = walkSpend(s, { code: LOBISOMEM, power: 1 });
    expect(walk.counters).toBeGreaterThan(0);
    expect(p.plan.value).toBeCloseTo(walk.counters, 9);
  });
});

describe('R-253 item 3: Audrey v2\'s counters and discards at the walk\'s prices', () => {
  it('Tithe (printed 1, Audrey 0): one discard (+3) and one counter (2 subroutines); value = the walk\'s counter + its discard as damage', () => {
    // One counter, so the break spends her last (a later counter is priced 0: tests/firstCounter.test.ts)
    const { s, ice } = board('runner', TITHE, [{ code: AUDREY, tokens: { virus: 1 } }], [CARMEN, OVERCLOCK, CARMEN, OVERCLOCK, CARMEN]);
    const p = planOf(s, ice, AUDREY);
    expect(p.plan.boostsNeeded).toBe(1);
    expect(p.spends).toMatchObject({ counters: { kind: 'virus', n: 1 }, gripCards: 1 });
    const walk = walkSpend(s, { code: AUDREY, virus: 1, discard: 1 });
    expect(walk.counters).toBeGreaterThan(0);
    expect(walk.damage).toBeGreaterThan(0);
    // On a line with no other damage the walk's one call on the total is the discards' own price (the known split:
    // with other damage on the line the walk prices them together, not additively)
    expect(p.plan.value).toBeCloseTo(walk.counters + walk.damage, 9);
  });

  // Corp co-read C1: a plan's spends are the Runner's choice, priced as the Runner would in every frame, so the plan
  // chosen and the credits it needs are the same in the Corp's frame (a part 1 model site: the Corp's reading of the plan).
  // Karunā with 2 credits: Audrey (a counter and a discard) against Carmen (4 credits)
  it('C1: the chosen plan and iceCreditNeed are the same in the Corp\'s and the Runner\'s frame (Audrey beside Carmen, Karunā)', () => {
    const chosen: Record<string, string | undefined> = {};
    for (const turn of ['runner', 'corp'] as const) {
      const { s, ice } = board(turn, KARUNA, [{ code: AUDREY, tokens: { virus: 2 } }, { code: CARMEN }], [CARMEN, OVERCLOCK, CARMEN, OVERCLOCK, CARMEN]);
      s.runner.credits = 2;
      const asRunner = inDecision(s, 'runner', () => ({ plan: bestBreakPlan(s, ice, 2), need: iceCreditNeed(s, ice), audrey: breakPlans(s, ice, 2)[0].plan.value }));
      const asCorp = inDecision(s, 'corp', () => ({ plan: bestBreakPlan(s, ice, 2), need: iceCreditNeed(s, ice), audrey: breakPlans(s, ice, 2)[0].plan.value }));
      expect(asCorp.plan?.breaker.cardCode, turn).toBe(asRunner.plan?.breaker.cardCode);
      expect(asCorp.need, turn).toBe(asRunner.need);
      chosen[turn] = asRunner.plan?.breaker.cardCode;
      // On the Runner's turn the discard is drawn back with a click (k x CLICK): the same number in both frames. On the
      // Corp's turn there is no draw-back (follow-up 1, below) and damageWorth's cardRate is the asker's view of the
      // Runner's cards, so the two frames differ a little (0.11 here): the plan chosen does not
      if (turn === 'runner') expect(asCorp.audrey).toBeCloseTo(asRunner.audrey, 9);
      else expect(Math.abs(asCorp.audrey - asRunner.audrey)).toBeLessThan(0.5);
    }
    expect(chosen).toEqual({ runner: AUDREY, corp: CARMEN });
  });

  // C1 follow-up 1 (brief rev 2): with no run the flag is true (the plan stands for the Runner's next-turn run). It is
  // inert on the Corp's turn: damageWorth's draw-back counts drawBackClicks, 0 when the Runner is not the active player
  // (effectValues.ts), so the discard is priced without it, about the flatline clock's step (consequence (a) of item 3).
  // damageMark (the walk) has the same gap on a modelled run. Recorded for the R-D ruling, not changed here
  it('C1 follow-up 1: on the Corp\'s turn with no run the flag is inert: the discard reads damageWorth with no draw-back', () => {
    const grip = [CARMEN, OVERCLOCK, CARMEN, OVERCLOCK, CARMEN];
    const { s, ice } = board('corp', TITHE, [{ code: AUDREY, tokens: { virus: 2 } }], grip);
    expect(s.activeRun).toBeFalsy();
    for (const side of ['runner', 'corp'] as const) {
      const value = planOf(s, ice, AUDREY, side).plan.value;
      // Learned round 1 part 7 (Corp triage V): a break plan's spends are the Runner's, priced in modelling('runner') (part 1
      // R1), so the parts are read there too: the Corp's frame reads the Runner's published table, as the plan does
      const counter = inDecision(s, side, () => modelling('runner', () => counterWorth(s, s.runner.rig.programs[0], 'virus')));
      const [withFlag, without] = inDecision(s, side, () => modelling('runner', () => [damageWorth(s, 1, true), damageWorth(s, 1, false)]));
      expect(withFlag).toBe(without);
      expect(value).toBeCloseTo(counter + without, 9);
      expect(value).toBeGreaterThan(4);
    }
  });

  // C1 follow-up 2: the tank side of plainIcePrice still prices its damage with ownRun (frame-dependent by design), so
  // the Corp's frame can choose differently between tanking and breaking. Recorded, not fixed (bar 1's Corp list)
  it('C1 follow-up 2: Tithe with Audrey on the Runner\'s turn: both frames break on a later counter; on her last the Runner tanks', () => {
    const { s, ice } = board('runner', TITHE, [{ code: AUDREY, tokens: { virus: 2 } }], [CARMEN, OVERCLOCK, CARMEN, OVERCLOCK, CARMEN]);
    // Its own game id: the tank's Corp credit is priced at creditsLessCost (R-390 S12), whose need reads buildTarget and
    // corpIceMean, cached once per game id; this file's boards share one id, so the first board's decklist would serve here
    s.id = `${s.id}:tithe-audrey`;
    const asRunner = inDecision(s, 'runner', () => icePrice(s, ice));
    const asCorp = inDecision(s, 'corp', () => icePrice(s, ice));
    const audrey = planOf(s, ice, AUDREY).plan;
    // The Runner's frame: a later counter is priced 0, so the break costs its discard (1.25) against the tank's 2.73 (1 net
    // damage, drawn back, and the Corp's credit at its owner)
    expect(asRunner.damage ?? 0).toBe(0);
    expect(asRunner.value).toBeCloseTo(audrey.value, 9);
    const last = structuredClone(s);
    Object.assign(last.runner.rig.programs[0], { tokens: { virus: 1 } });
    expect(inDecision(last, 'runner', () => icePrice(last, last.corp.servers.hq.ice[0])).damage).toBe(1);
    // The Corp's frame: the tank's damage has no draw-back, so Audrey's break (the same plan, the Runner's price) is cheaper
    expect(asCorp.damage ?? 0).toBe(0);
    expect(asCorp.value).toBeCloseTo(audrey.value, 9);
  });
});

describe('R-253 item 5: a bioroid\'s break click at clickRate in every frame (R-D ruling rev 3)', () => {
  // The loop the old comment named: runClick -> clickPrice -> clickWorth -> a grip or deck card's run worth -> icePrice
  // -> this price -> runClick, clickWorth's entry written only after it computes (guardLoop threw on the Corp-frame
  // board below with runClick here). With clickRate there is no loop and no read of the grip's cards (RULE-HIDDEN-INFO)
  it('a cold icePrice on rezzed Ansel 1.0, no breaker, a run event and a breaker in the grip, ends with 3 x CLICK in both frames', () => {
    for (const turn of ['runner', 'corp'] as const) {
      for (const side of ['runner', 'corp'] as const) {
        const { s, ice } = board(turn, ANSEL, [], [OVERCLOCK, CARMEN, OVERCLOCK]);
        const price = inDecision(s, side, () => icePrice(s, ice));
        expect(price.credits, `${turn} ${side}`).toBe(0);
        expect(price.value, `${turn} ${side}`).toBeCloseTo(3 * clickRate(), 9);
      }
    }
  });

  it('the Corp\'s frame reads no grip card: the same price with another grip of the same size', () => {
    const prices = [[OVERCLOCK, CARMEN, OVERCLOCK], ['30012', '30012', '30012'], [CARMEN, CARMEN, CARMEN]].map(grip => {
      const { s, ice } = board('corp', ANSEL, [], grip);
      return inDecision(s, 'corp', () => icePrice(s, ice).value);
    });
    expect(new Set(prices).size).toBe(1);
  });
});

describe('R-253 item 7: a bounced card has one price, read by the subroutine row and the walk', () => {
  it('Lethe\'s "Add 1 installed Runner card to the grip." is bouncedCardPrice, and the walk\'s bounced card is the same', () => {
    const { s } = board('runner', PALISADE, [{ code: CARMEN }, { code: HANTU, tokens: { virus: 2 } }]);
    const price = inDecision(s, 'runner', () => bouncedCardPrice(s));
    expect(inDecision(s, 'runner', () => subroutineCost(s, 'Add 1 installed Runner card to the grip.'))).toBeCloseTo(price, 9);
    const walk = inDecision(s, 'runner', () => {
      const q = gatherRun(s, 'hq', {});
      if (typeof q === 'string') throw new Error(q);
      const i = q.rig.findIndex(c => c.cardCode === CARMEN);
      const base: EndBoard = {
        kind: 'breach', pool: s.runner.credits, clicks: s.runner.clicks - 1, fund: 0, hosted: q.first.hosted, stealth: q.first.stealth, programs: q.first.programs, grip: s.runner.grip.length,
        damage: 0, core: 0, discard: 0, tags: 0, virus: [...q.first.virus], power: [...q.first.power], gone: [], bounced: [], noSteal: false, labels: [], corp: s.corp.credits, up: [],
      };
      const outside = outsidePrice(s, q, {});
      return endParts(s, q, {}, outside, s.runner.credits, { ...base, kind: 'out', gone: [i], bounced: [i] }, 0).lostCards;
    });
    expect(walk).toBeCloseTo(price, 9);
    expect(rigOf(s).length).toBe(2);
  });

  it('both sites call it, and no copy of its formula is left', () => {
    const runs = readFileSync(new URL('../src/ai/subroutineCosts.ts', import.meta.url), 'utf8');
    const walk = readFileSync(new URL('../src/ai/runner/walkWorth.ts', import.meta.url), 'utf8');
    expect(runs).toMatch(/toGrip: \{[^\n]*price: state => bouncedCardPrice\(state\)/);
    expect(walk).toMatch(/e\.bounced\.includes\(i\)\) lostCards \+= bouncedCardPrice\(state\)/);
    // R-254 rev 2: the reinstall click reads clickRate (was + 1); learned round 1 part 1: its 0.5 is the settings entry subToGrip (src/ai/params.ts)
    for (const src of [runs, walk]) expect(src.match(/P\(K\.subToGrip\) \* trashedCardCost\(state\) \+ clickRate\(\)/g) ?? []).toHaveLength(src === runs ? 1 : 0);
  });
});
