import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import '../src/ai';
import { HeuristicRunnerAI } from '../src/ai';
import { CARDS } from '../src/ai/cards';
import { inRunOptions, walkRunAction } from '../src/ai/runner/inRun';
import { cardRate } from '../src/ai/valueModel';
import { damageWorth, coreStep } from '../src/ai/damageClock';
import { GameAction, GameState, cardDef, createInitialGameState, executeAction, getLegalActions } from '../src/core';
import { deckGameSetup } from '../src/data/decks';
import { withDiagnostics } from '../src/ai/diagnostics';
import { PLANNER } from '../src/ai/turnPlanner';
import { giveCard, installIceForTest, newGame, play, startRunnerTurn } from './helpers';

// A run card's up-front cost (Finality's additional core damage, rules 1.16.1a; Light the Fire!'s trash and core damage)
// is paid before its run begins, so it is on the paid board every reader asks the run on (runnerAI.ts paidBoard) and
// charged on every outcome; the card's run entry carries no success term for it.
const FINALITY = '33066';
const LIGHT_THE_FIRE = '33009';
const PALISADE = '30072';

/** The core damage's price as the entries charged it on success before (the card it discards and the hand slot). */
const coreHit = (s: GameState) => damageWorth(s, 1) + coreStep(s, 1, s.runner.grip.length - 1);

describe('run cards: the up-front cost is the paid board\'s, never a success term', () => {
  it('Finality and Light the Fire! entries price only what the run gives', () => {
    const s = newGame();
    expect(CARDS[FINALITY].run!(s)).toEqual({ extraAccesses: 3 });
    expect(CARDS[LIGHT_THE_FIRE].run!(s).successBonus).toBeCloseTo(1.5 * cardRate(s, 'corp', 'now'), 9);
  });

  // Playtest #111, turn 8: Finality into R&D (one unrezzed Whitespace), Runner 10 credits, 4 cards. The row was 22.65
  // with the core damage charged twice (paid board + success term); once, it is 25.19 and still the pick
  it('#111 T8: Finality ranks first at its single-charge price and is among the planner\'s closest rows', () => {
    const report = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-111.json', import.meta.url), 'utf8'));
    let s: GameState = createInitialGameState(deckGameSetup(report.config.seed, report.config.corpDeck, report.config.runnerDeck));
    if (report.startStops) s = { ...s, stops: report.startStops };
    const moves = report.moves as GameAction[];
    let at = 0;
    for (; at < moves.length; at++) {
      const m = moves[at] as GameAction & { cardInstanceId?: string };
      if (m.type === 'PLAY_OPERATION_OR_EVENT' && s.runner.grip.some(c => c.instanceId === m.cardInstanceId && c.cardCode === FINALITY)) break;
      s = executeAction(s, m);
    }
    expect(s.turnNumber).toBe(8);
    const play = moves[at];
    const rows = new HeuristicRunnerAI().rankMainActions(structuredClone(s));
    expect(rows[0].action).toEqual(play);
    expect(rows[0].score).toBeCloseTo(25.19, 1);
    // The planner's pick is a near tie the second deal settles (askAgainWhenClose): Finality is among the rows asked
    // again, the best PLANNER.askAgain.best rows of the first deal within PLANNER.askAgain.within of the best
    const again = { ...PLANNER.askAgain };
    let first: [GameAction, number][] = [];
    try {
      PLANNER.askAgain.best = 0;
      withDiagnostics(d => {
        d.onCandidates = (side, values, actions) => {
          if (side === 'runner') first = actions.map((a, i) => [a, values[i]]);
        };
        new HeuristicRunnerAI().chooseAction(structuredClone(s));
      });
    } finally {
      Object.assign(PLANNER.askAgain, again);
    }
    const top = Math.max(...first.map(([, v]) => v));
    const asked = [...first].sort((a, b) => b[1] - a[1]).slice(0, again.best).filter(([, v]) => v >= top - again.within);
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.some(([a]) => JSON.stringify(a) === JSON.stringify(play))).toBe(true);
  }, 120_000);

  // Mid-run the cost is sunk: at the jack-out window after the outer ice (6.9.3, a movement step), continuing is worth
  // what the rest of the run gives. With the paid core charged again on success the same board jacked out
  it('in a Finality run, jack out v continue no longer counts the paid core damage', () => {
    let s: GameState = structuredClone(newGame());
    startRunnerTurn(s);
    installIceForTest(s, PALISADE, 'rd', false);
    installIceForTest(s, PALISADE, 'rd', false);
    s.corp.credits = 8;
    s.runner.credits = 3;
    let agendas = 0;
    s.corp.rd = s.corp.rd.filter(c => cardDef(c).type_code !== 'agenda' || agendas++ < 1);
    const id = giveCard(s, 'runner', FINALITY);
    const hit = coreHit(structuredClone(s));
    s = play(s, 'runner', id);
    expect(s.runner.coreDamage).toBe(1);
    // to the first jack-out window: the Runner continues, the Corp rezzes nothing
    for (let n = 0; n < 10 && s.activeRun && s.activeRun.phase !== 'movement'; n++) {
      const runner = getLegalActions(s, 'runner').find(a => a.type === 'CONTINUE_RUN');
      s = executeAction(s, runner ?? getLegalActions(s, 'corp').find(a => a.type === 'PASS')!);
    }
    expect(s.activeRun?.phase).toBe('movement');
    const legal = getLegalActions(s, 'runner');
    expect(legal.map(a => a.type)).toContain('JACK_OUT');
    expect(inRunOptions(s, undefined).successBonus).toBeUndefined();
    expect(walkRunAction(structuredClone(s), legal, undefined)?.type).toBe('CONTINUE_RUN');
    // the board tells the two prices apart: the old success charge jacks out here
    const was = CARDS[FINALITY].run!;
    try {
      CARDS[FINALITY].run = () => ({ extraAccesses: 3, successBonus: -hit });
      expect(walkRunAction(structuredClone(s), legal, undefined)?.type).toBe('JACK_OUT');
    } finally {
      CARDS[FINALITY].run = was;
    }
  });
});
