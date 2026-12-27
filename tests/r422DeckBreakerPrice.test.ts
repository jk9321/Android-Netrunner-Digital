import { describe, expect, it } from 'vitest';
import '../src/ai';
import { coverageWorth } from '../src/ai/evaluate';
import { inDecision, playedWorth } from '../src/ai/handValues';
import { K } from '../src/ai/params';
import { P, withPricing } from '../src/ai/pricing';
import { createCardInstance, type GameState } from '../src/core';
import { installIceForTest, installProgramForTest, newGame, startRunnerTurn } from './helpers';

// A breaker in the deck average is priced by the rig's owner (evaluate.ts coverageWorth): what it adds to the coverage of
// the breakers installed now, less its cost and the click
const C = { cleaver: '30006', audrey: '34004', mayfly: '30032', slap: '34026', propeller: '33027', palisade: '30072', whitespace: '30074', tatuBola: '34044' };
const MADANI = '35028';

function board(installed: string[] = []): GameState {
  const s = newGame(7);
  startRunnerTurn(s);
  [C.palisade, C.whitespace, C.tatuBola].forEach((code, i) => installIceForTest(s, code, ['hq', 'rd', 'archives'][i]));
  for (const id of ['hq', 'rd', 'archives']) for (const c of s.corp.servers[id].ice) c.isRezzed = true;
  s.runner.credits = 12;
  for (const code of installed) {
    const id = installProgramForTest(s, code);
    if (code === C.slap) s.runner.rig.programs.find(c => c.instanceId === id)!.hostedOnId = s.corp.servers.hq.ice[0].instanceId;
  }
  return s;
}
/** `code`'s price in the deck average, and what it adds to the rig's coverage. */
function priced(board0: GameState, code: string) {
  const s = structuredClone(board0);
  const card = createCardInstance(s, code);
  const rig = s.runner.rig.programs;
  return inDecision(s, 'runner', () => ({
    deck: withPricing({ averaging: true }, () => playedWorth(s, card)),
    adds: withPricing({ averaging: true }, () => coverageWorth(s, [...rig, card]) - coverageWorth(s, rig)),
  }));
}

describe('a breaker in the deck average is worth what it adds to the rig', () => {
  it('Audrey v2: the first copy at the AI breaker\'s share of every type, a second copy at its cost alone', () => {
    const first = priced(board(), C.audrey);
    const second = priced(board([C.audrey]), C.audrey);
    expect(first.adds).toBeGreaterThan(0);
    expect(second.adds).toBeCloseTo(0, 9);
    expect(first.deck - second.deck).toBeCloseTo(first.adds, 9);
    expect(second.deck).toBeLessThan(0);
  });

  it('Audrey v2 beside a fracter adds less than on an empty rig', () => {
    expect(priced(board([C.propeller]), C.audrey).deck).toBeLessThan(priced(board(), C.audrey).deck);
  });

  it('a second copy of any breaker is worth no more than its cost', () => {
    const { deck, adds } = priced(board([C.cleaver]), C.cleaver);
    expect(adds).toBeCloseTo(0, 9);
    expect(deck).toBeLessThan(0);
  });

  it('a second copy of a breaker that runs on counters adds the ice the first one\'s counters don\'t open', () => {
    const second = priced(board([C.propeller]), C.propeller).adds;
    expect(second).toBeGreaterThan(0);
    expect(second).toBeLessThanOrEqual(priced(board(), C.propeller).adds);
  });

  it('Mayfly\'s one use is halved once', () => {
    expect(priced(board(), C.mayfly).adds).toBeCloseTo(priced(board(), C.audrey).adds / P(K.oneUseDivisor), 9);
  });

  it('Slap Vandal: the share of the ice it would sit on, less than a breaker of the type', () => {
    const slap = priced(board([C.propeller]), C.slap);
    expect(slap.adds).toBeGreaterThan(0);
    expect(priced(board(), C.slap).adds).toBeLessThan(priced(board(), C.propeller).adds);
  });

  it('every one of them: the coverage it adds less the same cost and click, whatever is installed', () => {
    for (const code of [C.audrey, C.mayfly, C.slap, C.propeller]) {
      const spent = [board(), board([C.propeller]), board([C.audrey])].map(s => { const p = priced(s, code); return p.adds - p.deck; });
      expect(spent[0]).toBeGreaterThan(0);
      expect(spent[1]).toBeCloseTo(spent[0], 9);
      expect(spent[2]).toBeCloseTo(spent[0], 9);
    }
  });

  it('hosted on Madani: priced as from the grip, not as a spare of itself', () => {
    const hosted = board();
    const madani = { ...createCardInstance(hosted, MADANI), hostedCards: [createCardInstance(hosted, C.audrey)] };
    hosted.runner.rig.hardware.push(madani);
    const empty = structuredClone(hosted);
    const card = empty.runner.rig.hardware.find(c => c.instanceId === madani.instanceId)!.hostedCards!.pop()!;
    const price = (s: GameState) => inDecision(s, 'runner', () => playedWorth(s, card));
    expect(price(hosted)).toBeCloseTo(price(empty), 9);
  });
});
