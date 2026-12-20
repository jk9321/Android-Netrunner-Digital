import { describe, expect, it } from 'vitest';
import '../src/ai'; // the AI entry: corpPortOwners.ts fills the Corp ports and index.ts registers the oracle's play-out
import { GameAction, GameState, createCardInstance } from '../src/core';
import { HeuristicRunnerAI } from '../src/ai/runnerAI';
import { clickOrder } from '../src/ai/bestClick';
import { installIceForTest, newGame, passTurn } from './helpers';

/**
 * The plays a turn has room for, in the order of the click each is worth most on (src/ai/bestClick.ts): a play worth
 * more on a later click steps back behind the others that fit, a play legal now only goes first, with the basic credit
 * click's own drop taken out of every re-asked play.
 */
describe('click order (bestClick.ts)', () => {
  const act = (id: string): GameAction => ({ type: 'PLAY_OPERATION_OR_EVENT', player: 'runner', cardInstanceId: id });
  const run: GameAction = { type: 'INITIATE_RUN', player: 'runner', targetServerId: 'hq' };
  const credit: GameAction = { type: 'GAIN_CREDIT', player: 'runner' };
  const board = (clicks: number): GameState => {
    const s = newGame(1);
    s.runner.clicks = clicks;
    return s;
  };
  // later[id][k]: the price at k clicks; a missing id is not re-asked
  const ports = (later: Record<string, Record<number, number>>) => ({
    price: (k: number, a: GameAction) => later['cardInstanceId' in a ? a.cardInstanceId : a.type]?.[k] ?? -Infinity,
    reAsked: (a: GameAction) => a.type !== 'INITIATE_RUN',
  });

  it('puts a play worth more on the last click behind a play that is not', () => {
    const rows = [{ action: act('last'), score: 2 }, { action: run, score: 1 }, { action: credit, score: 0.5 }];
    const out = clickOrder(board(3), 'runner', rows, ports({ last: { 2: 2, 1: 4 }, GAIN_CREDIT: { 2: 0.5, 1: 0.5 } }));
    expect(out.map(r => r.action)).toEqual([run, credit, act('last')]);
    expect(out.map(r => r.score)).toEqual([1, 0.5, 2]);
  });

  it('leaves a play worth less one click later where it is (only a later click worth more, or now only, moves a play)', () => {
    const rows = [{ action: run, score: 7 }, { action: act('early'), score: 4 }];
    expect(clickOrder(board(4), 'runner', rows, ports({ early: { 3: 3.5, 1: 1 } }))[0].action).toEqual(run);
  });

  it('takes the basic credit click\'s own drop out: a play that drops only by that stays behind the run', () => {
    const rows = [{ action: run, score: 9 }, { action: act('common'), score: 7 }, { action: credit, score: 1 }];
    const out = clickOrder(board(2), 'runner', rows, ports({ common: { 1: 5.5 }, GAIN_CREDIT: { 1: -0.5 } }));
    expect(out[0].action).toEqual(run);
  });

  it('puts a play legal now only first, and leaves the order alone on one click or with one play that fits', () => {
    const rows = [{ action: run, score: 5 }, { action: act('now'), score: 1 }];
    expect(clickOrder(board(3), 'runner', rows, ports({}))[0].action).toEqual(act('now'));
    expect(clickOrder(board(1), 'runner', rows, ports({}))).toBe(rows);
    expect(clickOrder(board(3), 'runner', [rows[0], { action: act('now'), score: -1 }], ports({}))[0].action).toEqual(run);
  });

  // The Runner's ranking reads it: Creative Commission (gain 3 credits; lose a click if any remain, 30020) with 1 credit,
  // Telework Contract and Sure Gamble in the grip, every central behind a rezzed Palisade
  const ccBoard = (clicks: number): GameState => {
    let s = newGame(3);
    for (const server of ['hq', 'rd', 'archives']) installIceForTest(s, '30072', server, true);
    s.corp.clicks = 0;
    s = structuredClone(passTurn(s));
    s.runner.stack.unshift(...s.runner.grip);
    s.runner.grip = ['30020', '30027', '30030'].map(code => createCardInstance(s, code));
    s.runner.credits = 1;
    s.runner.clicks = clicks;
    return s;
  };
  const isCC = (s: GameState, a: GameAction) => 'cardInstanceId' in a && s.runner.grip.find(c => c.instanceId === a.cardInstanceId)?.cardCode === '30020';

  it('the Runner plays Creative Commission after its other plays, on its last click', () => {
    const four = ccBoard(4);
    const ranked = new HeuristicRunnerAI({ planner: false }).rankMainActions(structuredClone(four));
    const cc = ranked.findIndex(r => isCC(four, r.action));
    expect(cc).toBeGreaterThan(0);
    expect(ranked[0].score).toBeLessThan(ranked[cc].score);
    const one = ccBoard(1);
    expect(isCC(one, new HeuristicRunnerAI({ planner: false }).rankMainActions(structuredClone(one))[0].action)).toBe(true);
  });
});
