/**
 * The Corp passes a rez that would spend the run's stop (rezTiming.ts rezForRun). Three boards of Flower in a Hurricane, an
 * agenda in the attacked remote behind unrezzed ice and an unrezzed Anoetic Void or Manegarm Skunkworks.
 *   6.9.2b-c: the Corp may rez the approached ice; if it doesn't, the run goes on past it.
 *   6.9.4e, g: the root's cards can be rezzed at the approach to the server, before what happens "when the Runner approaches".
 * Anoetic Void (30050): "Whenever the Runner approaches this server, you may pay 2 credits and trash 2 cards from HQ. If you do, end the run." Manegarm Skunkworks (30042,
 * rez 2): "Whenever the Runner approaches this server, end the run unless they either spend click click or pay 5 credits."
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameAction, GameState, cardDef, executeAction } from '../src/core';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { GameRunner, rezCandidates } from '../src/ai/playout';
import { rezForRun } from '../src/ai/rezTiming';
import { SimpleCorpAI } from '../src/ai/simpleCorp';

const boards: Record<string, GameState> = JSON.parse(readFileSync('tests/fixtures/rez-run-stop.json', 'utf8'));
/** The board edited before anything is asked of it (RULE-NO-MUTATE-AFTER-LEGALITY). */
const board = (name: string, edit: (s: GameState) => void = () => {}): GameState => {
  const s = structuredClone(boards[name]);
  edit(s);
  return s;
};
const approached = (s: GameState) => rezCandidates(s, 'approach_ice')[0];
const answer = (s: GameState) => new SimpleCorpAI().chooseRez(s, rezCandidates(s, 'approach_ice'));

/** The run played to its end from this answer, the Corp and the Runner by their rules: agendas stolen on it. */
function stolen(s: GameState, first: GameAction): number {
  const before = s.runner.scoreArea.length;
  const game = new GameRunner(executeAction(s, first), { corp: new SimpleCorpAI({ search: false }), runner: new HeuristicRunnerAI({ planner: false }) }, true);
  for (let i = 0; i < 100 && game.state.activeRun && !game.state.winner; i++) game.step();
  expect(game.state.activeRun).toBeNull();
  return game.state.runner.scoreArea.length - before;
}

describe("a rez that would spend the run's stop", () => {
  it.each([
    ['void', 'Attini', 6],
    ['manegarm', 'Vampyronassa', 8],
    ['void-behind-tatu', 'Tatu-Bola', 3],
  ])('%s: %s is passed with %i credits, and the agenda stays', (name, ice, credits) => {
    const s = board(name);
    expect([cardDef(approached(s)).title, s.corp.credits]).toEqual([ice, credits]);
    expect(answer(s)).toBeNull();
    expect(stolen(board(name), { type: 'REZ_CARD', player: 'corp', cardInstanceId: approached(s).instanceId })).toBe(1);
    expect(stolen(board(name), { type: 'PASS', player: 'corp' })).toBe(0);
  });

  it('with the money for both, the ice is rezzed', () => {
    const s = board('void', b => {
      b.corp.credits = 30;
    });
    expect(rezForRun(s, approached(s))).toBeNull();
    expect(answer(s)?.type).toBe('REZ_CARD');
  });

  it('with too few cards in HQ for Void and no Manegarm there is no stop to keep', () => {
    const s = board('void-behind-tatu', b => {
      b.corp.hq = b.corp.hq.slice(0, 1);
    });
    expect(rezForRun(s, approached(s))).toBeNull();
  });
});
