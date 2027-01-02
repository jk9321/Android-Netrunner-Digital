/**
 * The steal that wins the game (rule 1.7.2a: 7 agenda points win; 10.3.1c) is worth K.winningSteal more than the point
 * curve gives it, to the deciding Runner alone (valueModel.ts stealWinWorth; params.ts ownDecisions). Every Corp decision,
 * the Runner it models included, keeps the curve's price.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createAgent } from '../src/ai';
import { stealWorth } from '../src/ai/accessPrices';
import { serverValue } from '../src/ai/breachWorth';
import { stealPrice } from '../src/ai/corp/pools';
import { makeTable, PLAY_TABLES, tableValues } from '../src/ai/params';
import { asSide, modelling, withParams } from '../src/ai/pricing';
import { flatlineWorth, stealWinWorth } from '../src/ai/valueModel';
import { createInitialGameState, executeAction, type GameAction, type GameState } from '../src/core';
import { deckGameSetup } from '../src/data/decks';

const read = <T>(f: string): T => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8'));
/** Play's tables with the entry at `n`. */
const at = <T>(n: number, fn: () => T): T => withParams({ corp: PLAY_TABLES.corp, runner: makeTable({ winningSteal: n }, tableValues(PLAY_TABLES.runner)) }, fn);

interface Saved { config: { seed: number; corpDeck: never; runnerDeck: never }; startStops?: GameState['stops']; moves: GameAction[] }
const saved = read<Saved>('human-games/report-159.json');
/** Jeff's game #159 (Umbrella Supremacy, 6-0 up) at the Runner's first click of `turn`. */
function board(turn: number): GameState {
  let s = createInitialGameState(deckGameSetup(saved.config.seed, saved.config.corpDeck, saved.config.runnerDeck));
  if (saved.startStops) s = { ...s, stops: saved.startStops };
  for (const move of saved.moves) {
    if (s.turnNumber === turn && move.type === 'GAIN_CREDIT' && move.player === 'runner') return s;
    s = executeAction(s, move);
  }
  throw new Error(`no turn ${turn}`);
}
const scores = (runner: number, corp: number): GameState => {
  const s = board(6);
  return { ...s, runner: { ...s.runner, score: runner }, corp: { ...s.corp, score: corp } };
};

describe('R-544: the deciding Runner takes the steal that wins the game more seriously', () => {
  for (const turn of [6, 9]) {
    it(`#159 turn ${turn}, 6-0 up: R&D is run where the bare curve clicks for a credit`, () => {
      const pick = () => createAgent('runner', 'normal').chooseAction(board(turn));
      expect(board(turn).runner).toMatchObject({ score: 6, clicks: 4 });
      expect(pick()).toMatchObject({ type: 'INITIATE_RUN', targetServerId: 'rd' });
      expect(at(0, pick).type).toBe('GAIN_CREDIT');
    });
  }

  it('only the winning steal moves: the same steal short of 7 and the Corp\'s win keep their price', () => {
    const [near, far] = [scores(5, 3), scores(2, 3)];
    const price = (s: GameState) => () => asSide('runner', () => [stealWorth(s, 2, 0.3), flatlineWorth(s)]);
    const [now, bare] = [price(near)(), at(0, price(near))];
    expect(now[0]).toBeCloseTo(bare[0] + 20, 9);
    expect(now[1]).toBe(bare[1]);
    expect(price(far)()).toEqual(at(0, price(far)));
  });

  it('a Corp decision reads the bare curve: its own price, the Runner frame inside it, the Runner it models; so does a read outside every decision', () => {
    const s = scores(5, 3);
    const reads = () => [
      asSide('corp', () => stealWinWorth(s, 'corp')),
      asSide('corp', () => stealPrice(s, 2)),
      asSide('corp', () => stealWinWorth(s, 'runner')),
      asSide('corp', () => asSide('runner', () => stealWinWorth(s, 'runner'))),
      asSide('corp', () => modelling('runner', () => stealWinWorth(s, 'runner'))),
      stealWinWorth(s, 'runner'),
      asSide('runner', () => stealWinWorth(s, 'corp')),
    ];
    expect(reads()).toEqual(at(0, reads));
    expect(asSide('runner', () => stealWinWorth(s, 'runner'))).toBe(at(0, () => asSide('runner', () => stealWinWorth(s, 'runner'))) + 20);
  });

  it('one board asked by both sides\' decisions holds each its own price, whoever asks first (the caches key on the table)', () => {
    const f = 'bug-report-4-turn13.json';
    const runner = (s: GameState) => asSide('runner', () => serverValue(s, 'rd', 0));
    const corp = (s: GameState) => asSide('corp', () => asSide('runner', () => serverValue(s, 'rd', 0)));
    const fresh = () => read<GameState>(f);
    const [r, c] = [runner(fresh()), corp(fresh())];
    expect(r).toBeGreaterThan(c);
    // The table is the whole difference but for its Anoetic Void in R&D, whose trash only the Runner's own decisions read
    // as the runs it denies (stopperDenial.ts): compared with that Void gone
    const noVoid = () => {
      const s = fresh();
      s.corp.servers.rd.root = [];
      return s;
    };
    expect(corp(noVoid())).toBe(at(0, () => runner(noVoid())));
    const [a, b] = [fresh(), fresh()];
    expect([runner(a), corp(a)]).toEqual([r, c]);
    expect([corp(b), runner(b)]).toEqual([c, r]);
  });
});
