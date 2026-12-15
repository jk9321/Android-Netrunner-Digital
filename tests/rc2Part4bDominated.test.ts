/**
 * R-C2 Part 4b (tracker R-184; brief netrunner-ai/runner-rework/briefs/rc2-part4b-dominated.md rev 2): the Runner's read of
 * `dominated` in the planner. `dominated` (turnPlanner.ts) names the basic credit click while a money card's click pays
 * more (Telework Contract: "Once per turn -> click: Take 3 credits from this resource"), and the Runner's planner drops that
 * click from its intake of four and from the order's pick. Step 0 found the read only for Telework
 * (r-c2/part4b/step0-report.md). Its deletion passed bar 3b but lost the batch g10 pair by 2.2 SE, all in Telework decks
 * (r-c2/part4b/results.md), so it is kept as the L-48 debt plan.runnerDebts.dominated (on in play, off in a learned
 * round's training). Rules: 5.2.7b (the Runner's basic action, click: gain 1 credit); an ability used this turn is not
 * legal again ("once per turn", core/engine/actions/ability.ts:76), so the read lasts only while Telework is usable.
 *
 * Pins:
 *  - a scripted Telework board (rev 2 M5): Telework loaded and unused this turn, the credit click third of the open rows;
 *    the board is one the read names (`dominated` true). The debt on: the credit click is out of the Runner's intake;
 *    off: it is in, beside Telework. The pin is on the intake, not the turn's line (the line is the planner's).
 *  - report-52 T10 (R-202, owned there, not by this build): broke, 6 on Telework, the ranking puts the credit click
 *    above taking 3. The cause is a cRoot cliff at Runner credits 2-3 (red team adversarial/2026-12-02-rc2-part4b
 *    finding 2). Known-failing until R-202's fix.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, createInitialGameState, executeAction } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { createAgent } from '../src/ai';
import { withDiagnostics } from '../src/ai/diagnostics';
import { dominated } from '../src/ai/turnPlanner';
import { runnerInstall } from './helpers';
import { plan, withPricing } from '../src/ai/pricing';
import { planWith } from '../src/ai/synergy';

const TELEWORK = '30027';
const idOf = (a: GameAction): string | undefined => ('cardInstanceId' in a ? a.cardInstanceId : undefined);

/** Deal 1001's Runner board (tests/fixtures/runner-sure-gamble.json) with Telework installed holding `tokens`, 4 clicks, `credits`, and an empty grip. */
function teleworkBoard(credits: number, tokens: number): GameState {
  let s: GameState = JSON.parse(readFileSync(new URL('./fixtures/runner-sure-gamble.json', import.meta.url), 'utf8'));
  [s] = runnerInstall(s, TELEWORK);
  s.runner.clicks = 4;
  s.runner.credits = credits;
  s.runner.grip = [];
  s.runner.rig.resources.find(c => c.cardCode === TELEWORK)!.tokens.credit = tokens;
  s.id = `p4b-telework-${credits}-${tokens}`;
  return s;
}

/** The Runner's planner candidates on its first decision at `s`. */
function intake(s: GameState): GameAction[] {
  return withDiagnostics(d => {
    let got: GameAction[] = [];
    d.onCandidates = (side, _v, actions) => {
      if (side === 'runner' && !got.length) got = [...actions];
    };
    createAgent('runner', 'normal').chooseAction(structuredClone(s));
    return got;
  });
}

describe("R-C2 Part 4b: the Runner planner's read of `dominated` is the L-48 debt plan.runnerDebts.dominated (R-184)", () => {
  it('a Telework board the read names: the credit click out of the intake with the debt on, in beside Telework with it off', () => {
    const s = teleworkBoard(4, 3);
    const ranked = new HeuristicRunnerAI({}).rankMainActions(structuredClone(s));
    const open = ranked.filter(r => r.score > -Infinity && r.action.type !== 'END_TURN');
    const credit = open.findIndex(r => r.action.type === 'GAIN_CREDIT');
    const ability = open.findIndex(r => r.action.type === 'USE_ABILITY' && s.runner.rig.resources.some(c => c.cardCode === TELEWORK && c.instanceId === idOf(r.action)));
    // the board's conditions: Telework usable and above the credit click, the credit click in the first four, the read names it
    expect(ability).toBeGreaterThanOrEqual(0);
    expect(ability).toBeLessThan(credit);
    expect(credit).toBeLessThan(4);
    expect(dominated(s, open[credit].action, ranked)).toBe(true);
    const telework = idOf(open[ability].action);
    expect(plan().runnerDebts.dominated).toBe(true);
    const on = intake(s);
    expect(on.some(a => a.type === 'GAIN_CREDIT')).toBe(false);
    expect(on.some(a => a.type === 'USE_ABILITY' && idOf(a) === telework)).toBe(true);
    const off = withPricing({ plan: planWith(plan(), ['runnerDebts.dominated']) }, () => intake(s));
    expect(off.some(a => a.type === 'GAIN_CREDIT')).toBe(true);
    expect(off.some(a => a.type === 'USE_ABILITY' && idOf(a) === telework)).toBe(true);
  }, 120000);
});

/** report-52 T10 with 3 clicks: the board the person (as the Runner) moved from, and a Runner that watched every board. */
function report52T10(): { s: GameState; ai: HeuristicRunnerAI } {
  const r = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-52.json', import.meta.url), 'utf8'));
  let s: GameState = { ...createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck)), stops: r.startStops };
  const ai = new HeuristicRunnerAI({});
  for (const move of r.moves) {
    ai.observe?.(s);
    if (s.activePlayer === 'runner' && !s.activeRun && !s.pendingPrompts.length && s.turnNumber === 10 && s.runner.clicks === 3 && move.player === 'runner') return { s, ai };
    s = executeAction(s, move);
  }
  throw new Error('report-52: T10 cl3 not found');
}
const rows52 = () => {
  const { s, ai } = report52T10();
  const ranked = ai.rankMainActions(structuredClone(s));
  const at = (f: (a: GameAction) => boolean) => ranked.findIndex(r => r.score > -Infinity && f(r.action));
  return { s, credit: at(a => a.type === 'GAIN_CREDIT'), ability: at(a => a.type === 'USE_ABILITY' && s.runner.rig.resources.some(c => c.cardCode === TELEWORK && c.instanceId === idOf(a))) };
};

describe('R-202 (price layer, owned by R-D): a broke Runner ranks taking 3 from Telework above a credit click', () => {
  it('report-52 T10 is the named board: 0 credits, 6 on Telework, both rows open', () => {
    const { s, credit, ability } = rows52();
    expect(s.runner.credits).toBe(0);
    expect(s.runner.rig.resources.find(c => c.cardCode === TELEWORK)?.tokens.credit).toBe(6);
    expect(credit).toBeGreaterThanOrEqual(0);
    expect(ability).toBeGreaterThanOrEqual(0);
  }, 120000);
  // Passes on the Runner's one dealt view (ownView): the advanced remote-3 card is dealt Send a Message by the uniform pick
  // among the advanceable codes (runnerReply.ts dealSlots), where a first-fit take dealt Next Big Thing (both 3-point
  // agendas; the pick's draw also reorders the HQ deal). Telework's row moves -6.68 -> 4.89 while the credit click (1.68)
  // and the draw (1.54) stay, so the pin reads one deal, not a price change; the cRoot cliff at Runner credits 2-3 (R-202)
  // is not re-checked
  it('report-52 T10 (cl3 cr0): Telework above the credit click', () => {
    const { credit, ability } = rows52();
    expect(ability).toBeLessThan(credit);
  }, 120000);
});
