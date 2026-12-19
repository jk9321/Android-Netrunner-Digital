/**
 * The ways to pay a rez (src/ai/rezPayment.ts, docs/ai-priced-quantities.md AI-REZ-PAYMENT) and the Corp counts that
 * read them.
 *
 * Rules (Comprehensive Rules v26.03):
 *  - 1.16.2e "Some abilities modify a cost by allowing a player to pay part or all of that cost in an alternate way.
 *    This does not change the value of the cost, but gives the player an additional option when deciding how to pay
 *    that cost." Its example: Biawak's 14 paid with 2 from the pool, 2 from a Mahkota Langit Grid and 1 agenda forfeited.
 *  - 8.2.5 a forfeited agenda leaves the score area and its points no longer count.
 *  - Biawak: "You can forfeit 1 agenda as you rez this ice to pay for 10 of its rez cost." Greenmail: "When you forfeit
 *    this agenda, gain 4." Mahkota Langit Grid: "You can spend hosted credits to rez assets in the root of this server
 *    and ice protecting this server."
 */
import { describe, expect, it } from 'vitest';
import { GameState, findCardAnywhere } from '../src/core';
import { forfeits, paidBoard, rezPayments, rezSetCost } from '../src/ai/rezPayment';
import { serverHold } from '../src/ai/corp/hold';
import { rezMoney } from '../src/ai/corp/rezMoney';
import { inDecision } from './helpers/pricing';
import { installCorpForTest, installIceForTest, newGame, run, scoreForTest, toCorp } from './helpers';
import '../src/ai';

const C = { biawak: '35074', greenmail: '35070', mahkota: '35082', palisade: '30072', sendAMessage: '30069', hedgeFund: '30075' };

/** The Corp's turn over (no clicks), `scored` in its score area, an agenda in remote1's root, its ice `ice` unrezzed (outermost last). */
function board(opts: { credits: number; scored?: string[]; ice?: string[] }): { s: GameState; ice: string[] } {
  let s = newGame();
  for (const code of opts.scored ?? []) s = scoreForTest(s, code, `remote-${code}-${s.corp.scoreArea.length}`);
  s.activePlayer = 'corp';
  s.phase = 'corp_turn';
  s.corp.clicks = 0;
  installCorpForTest(s, C.sendAMessage, 'remote1');
  const ice = (opts.ice ?? [C.biawak]).map(code => installIceForTest(s, code, 'remote1', false));
  s.runner.rig.programs = [];
  s.runner.rig.resources = [];
  s.runner.rig.hardware = [];
  s.runner.credits = 5;
  s.corp.credits = opts.credits;
  return { s, ice };
}
const card = (s: GameState, id: string) => findCardAnywhere(s, id)!;
const corp = <T>(s: GameState, f: () => T): T => inDecision(s, 'corp', f);

describe('rezPayments: every way to pay (1.16.2e)', () => {
  it('Biawak: the full 14, or 4 with an agenda forfeited; Greenmail pays 4 back', () => {
    const { s, ice } = board({ credits: 14, scored: [C.greenmail] });
    const ways = rezPayments(s, card(s, ice[0]));
    expect(ways.map(w => [w.pool, w.back, w.forfeit?.points ?? 0])).toEqual([
      [14, 0, 0],
      [4, 4, 1],
    ]);
    // Short of 14, only the forfeit is a way
    const short = board({ credits: 4, scored: [C.greenmail] });
    expect(rezPayments(short.s, card(short.s, short.ice[0])).map(w => w.pool)).toEqual([4]);
    // No agenda to forfeit and short: no way
    const none = board({ credits: 13 });
    expect(rezPayments(none.s, card(none.s, none.ice[0]))).toEqual([]);
  });

  it('forfeits: the fewest points first, then the most paid back', () => {
    const { s } = board({ credits: 0, scored: [C.sendAMessage, C.greenmail] });
    expect(forfeits(s).map(f => [f.points, f.back])).toEqual([
      [1, 4],
      [3, 0],
    ]);
  });

  it("Mahkota Langit Grid's hosted credits pay for ice protecting its server, once between them", () => {
    const { s, ice } = board({ credits: 20, ice: [C.palisade, C.palisade] });
    const grid = installCorpForTest(s, C.mahkota, 'remote1', true);
    card(s, grid).tokens.credit = 2;
    const one = rezSetCost(s, [card(s, ice[0])]);
    const both = rezSetCost(s, [card(s, ice[0]), card(s, ice[1])]);
    const printed = rezSetCost(s, [card(s, ice[0])], Infinity).each[0] + 2;
    expect(one.pool).toBe(Math.max(0, printed - 2));
    expect(both.pool).toBe(2 * printed - 2);
  });

  it('paidBoard: the pool less what was paid plus the payback, the forfeited agenda and its points gone (8.2.5)', () => {
    const { s, ice } = board({ credits: 6, scored: [C.greenmail] });
    const [way] = rezPayments(s, card(s, ice[0]));
    const after = paidBoard(s, way);
    expect(after.corp.credits).toBe(6 - 4 + 4);
    expect(after.corp.scoreArea).toHaveLength(0);
    expect(after.corp.score).toBe(s.corp.score - 1);
    expect(s.corp.scoreArea).toHaveLength(1);
  });
});

describe('rezSetCost: credits first (a count plans a forfeit only while the Corp is short)', () => {
  it('pays in credits when it can, forfeits only to cover a shortfall, never one agenda twice', () => {
    const { s, ice } = board({ credits: 20, scored: [C.greenmail] });
    const biawak = card(s, ice[0]);
    expect(rezSetCost(s, [biawak])).toMatchObject({ pool: 14, forfeits: [], back: 0 });
    expect(rezSetCost(s, [biawak], 5)).toMatchObject({ pool: 4, back: 4 });
    expect(rezSetCost(s, [biawak], 5).forfeits).toHaveLength(1);
    // Two Biawaks, one agenda: one forfeit only
    const two = board({ credits: 8, scored: [C.greenmail], ice: [C.biawak, C.biawak] });
    expect(rezSetCost(two.s, two.ice.map(id => card(two.s, id)), 8).pool).toBe(4 + 14);
  });
});

describe('the Corp counts read the ways to pay', () => {
  it("a remote behind Biawak holds next turn on 5 credits with Greenmail scored, and the money kept is 4, not 14", () => {
    const short = board({ credits: 5, scored: [C.greenmail] });
    const h = corp(short.s, () => serverHold(short.s, 'remote1', { when: 'runnerTurn' }));
    expect(h.holds).toBe(true);
    expect(h.rezCost).toBe(4);
    expect(corp(short.s, () => rezMoney(short.s)).keep).toBe(4);
    // No agenda to forfeit: it does not hold on 5
    const none = board({ credits: 5 });
    expect(corp(none.s, () => serverHold(none.s, 'remote1', { when: 'runnerTurn' })).holds).toBe(false);
    // Rich enough: credits first, the full cost kept
    const rich = board({ credits: 14, scored: [C.greenmail] });
    expect(corp(rich.s, () => rezMoney(rich.s)).keep).toBe(14);
  });

  it('a run: Biawak further in, behind an approached Palisade, is a rez the Corp can still pay by forfeit', () => {
    const at = (scored: string[]) => {
      const { s } = board({ credits: 5, scored, ice: [C.biawak, C.palisade] });
      return toCorp(run(s, 'remote1'));
    };
    const withAgenda = at([C.greenmail]);
    expect(withAgenda.activeRun?.icePosition).toBe(1);
    const h = corp(withAgenda, () => serverHold(withAgenda, 'remote1', { when: 'thisRun', mustRez: [], further: true }));
    expect(h.holds).toBe(true);
    expect(h.rez?.map(id => card(withAgenda, id).cardCode)).toContain(C.biawak);
    const without = at([]);
    const h2 = corp(without, () => serverHold(without, 'remote1', { when: 'thisRun', mustRez: [], further: true }));
    expect(h2.rez?.map(id => card(without, id).cardCode) ?? []).not.toContain(C.biawak);
  });
});
