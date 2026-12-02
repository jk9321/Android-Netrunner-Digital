/**
 * R-C2 Part 4b (tracker R-184; brief netrunner-ai/runner-rework/briefs/rc2-part4b-dominated.md rev 2): the Runner's read of
 * `dominated` is deleted from the planner. `dominated` (turnPlanner.ts) named the basic credit click while a money card's
 * click pays more (Telework Contract: "Once per turn -> click: Take 3 credits from this resource") and the Runner's
 * planner dropped that click from its intake of four and from the order's pick. Telework is once a turn, so a line can
 * take the credit click and Telework both (the read-off line on batch:2461 T14 did); step 0 found the read only for
 * Telework (r-c2/part4b/step0-report.md). Rules: 5.2.6b (the Runner's basic action, click: gain 1 credit), and Telework's
 * "once per turn" ability (an ability used this turn is not legal again: core/engine/actions/ability.ts:76).
 *
 * Pins:
 *  - a scripted Telework board (rev 2 M5): Telework loaded and unused this turn, the credit click third of the open rows;
 *    the board is one the read named (`dominated` true) and the credit click is now in the Runner's intake. The pin is on
 *    the intake, not the turn's line (the line is the planner's).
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

describe("R-C2 Part 4b: the Runner's planner reads no `dominated` (R-184)", () => {
  it('a Telework board the read named: the credit click is in the intake beside Telework', () => {
    const s = teleworkBoard(4, 3);
    const ranked = new HeuristicRunnerAI({}).rankMainActions(structuredClone(s));
    const open = ranked.filter(r => r.score > -Infinity && r.action.type !== 'END_TURN');
    const credit = open.findIndex(r => r.action.type === 'GAIN_CREDIT');
    const ability = open.findIndex(r => r.action.type === 'USE_ABILITY' && s.runner.rig.resources.some(c => c.cardCode === TELEWORK && c.instanceId === idOf(r.action)));
    // the board's conditions: Telework usable and above the credit click, the credit click in the first four, the read named it
    expect(ability).toBeGreaterThanOrEqual(0);
    expect(ability).toBeLessThan(credit);
    expect(credit).toBeLessThan(4);
    expect(dominated(s, open[credit].action, ranked)).toBe(true);
    const cands = withDiagnostics(d => {
      let got: GameAction[] = [];
      d.onCandidates = (side, _v, actions) => {
        if (side === 'runner' && !got.length) got = [...actions];
      };
      createAgent('runner', 'normal').chooseAction(structuredClone(s));
      return got;
    });
    expect(cands.some(a => a.type === 'GAIN_CREDIT')).toBe(true);
    expect(cands.some(a => a.type === 'USE_ABILITY' && idOf(a) === idOf(open[ability].action))).toBe(true);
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
  // Known-failing (RULE-PIN-HOLES): the credit click ranks above Telework through a cRoot cliff at Runner credits 2-3 (R-202)
  it.fails('report-52 T10 (cl3 cr0): Telework above the credit click', () => {
    const { credit, ability } = rows52();
    expect(ability).toBeLessThan(credit);
  }, 120000);
});
