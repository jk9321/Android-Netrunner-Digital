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
import { GameState, activePrompt, executeAction, findCardAnywhere } from '../src/core';
import { answerPrompt, freeRezSaving } from '../src/ai/prompts';
import { forfeits, paidBoard, rezPayments, rezSetCost } from '../src/ai/rezPayment';
import { serverHold } from '../src/ai/corp/hold';
import { rezMoney } from '../src/ai/corp/rezMoney';
import { rezBudget } from '../src/ai/iceValues';
import { asSide, P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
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

describe('rezSetCost: one forfeit price with the rez-cost prompt (forfeitTaken)', () => {
  it('forfeits Greenmail for Biawak even when the credits are there (10 kept plus 4 back beat 1 point), never one agenda twice', () => {
    const { s, ice } = board({ credits: 20, scored: [C.greenmail] });
    const biawak = card(s, ice[0]);
    expect(rezSetCost(s, [biawak])).toMatchObject({ pool: 4, back: 4 });
    expect(rezSetCost(s, [biawak]).forfeits).toHaveLength(1);
    expect(rezSetCost(s, [biawak], 5)).toMatchObject({ pool: 4, back: 4 });
    // Two Biawaks, one agenda: one forfeit only
    const two = board({ credits: 8, scored: [C.greenmail], ice: [C.biawak, C.biawak] });
    expect(rezSetCost(two.s, two.ice.map(id => card(two.s, id)), 8).pool).toBe(4 + 14);
  });

  it('keeps a 3-point agenda when it can pay in credits, and forfeits it only when short', () => {
    const { s, ice } = board({ credits: 20, scored: [C.sendAMessage] });
    const biawak = card(s, ice[0]);
    expect(rezSetCost(s, [biawak])).toMatchObject({ pool: 14, forfeits: [] });
    expect(rezSetCost(s, [biawak], 5).forfeits).toHaveLength(1);
  });

  it("Jeff's exception: the point is needed to win soon (an installed agenda wins with it, not without): credits", () => {
    // 4 points (Greenmail + Send a Message); Send a Message installed in remote1 scores the 7th point only with Greenmail kept
    const { s, ice } = board({ credits: 20, scored: [C.greenmail, C.sendAMessage] });
    expect(rezSetCost(s, [card(s, ice[0])])).toMatchObject({ pool: 14, forfeits: [] });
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
    // Rich enough to pay 14: the Corp still plans to forfeit Greenmail, so 4 is kept
    const rich = board({ credits: 14, scored: [C.greenmail] });
    expect(corp(rich.s, () => rezMoney(rich.s)).keep).toBe(4);
    // Unless the point wins the game soon: the full 14 kept
    const win = board({ credits: 14, scored: [C.greenmail, C.sendAMessage] });
    expect(corp(win.s, () => rezMoney(win.s)).keep).toBe(14);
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

describe("Biawak's own rez-cost prompt (1.16.2e): a forfeit is a payment, not a free rez (1.16.5c)", () => {
  /** The Runner approaching Biawak on remote1, the Corp rezzing it with `credits` and Greenmail scored: the payment prompt open. */
  const paying = (credits: number) => {
    const { s, ice } = board({ credits, scored: [C.greenmail] });
    s.runner.credits = 2;
    const at = toCorp(run(s, 'remote1'));
    at.corp.credits = credits;
    return { s: executeAction(at, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice[0] }), biawak: ice[0] };
  };
  const pick = (s: GameState) => {
    const p = activePrompt(s);
    return p ? (answerPrompt(s, 'corp') as { choice: { optionId: string } }).choice.optionId : undefined;
  };
  const answered = (s: GameState, optionId: string) => {
    const p = activePrompt(s)!;
    return executeAction(s, { type: 'RESOLVE_PROMPT', player: 'corp', promptId: p.id, choice: { kind: 'effect_choice', optionId } });
  };

  it('freeRezSaving counts nothing for the forfeit answer (its credits paid back by Greenmail are not a free rez)', () => {
    const { s } = paying(14);
    const forfeit = (activePrompt(s) as { options: { id: string }[] }).options.find(o => o.id !== 'pay')!.id;
    expect(corp(s, () => freeRezSaving(s, answered(s, forfeit)))).toBe(0);
  });

  it('with 30 credits the Corp still forfeits Greenmail (the counts read the same price: rezSetCost)', () => {
    const { s } = paying(30);
    const way = corp(s, () => pick(s));
    expect(way).not.toBe('pay');
    expect(card(s, way!).cardCode).toBe(C.greenmail);
  });

  it("pays the 14 when Greenmail's point wins the game soon (an installed agenda scores the 7th point with it)", () => {
    const { s, ice } = board({ credits: 30, scored: [C.greenmail, C.sendAMessage] });
    s.runner.credits = 2;
    const at = toCorp(run(s, 'remote1'));
    const open = executeAction(at, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice[0] });
    expect(corp(open, () => pick(open))).toBe('pay');
  });

  it('pays in credits rather than forfeit a 3-point agenda', () => {
    const { s, ice } = board({ credits: 30, scored: [C.sendAMessage] });
    s.runner.credits = 2;
    const at = toCorp(run(s, 'remote1'));
    const open = executeAction(at, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice[0] });
    expect(corp(open, () => pick(open))).toBe('pay');
  });
});

describe('the rez budget reads the ways to pay (F300, iceValues.ts countRezBudget through corpPorts.rezPaid)', () => {
  it("Biawak on 5 credits with Greenmail scored is covered now in the Corp's view; the Runner's frozen view keeps the printed 14", () => {
    // Send a Message out of the root: scored, it would rez Biawak free (a free-rez target, not the budget's)
    const bare = (b: ReturnType<typeof board>) => ((b.s.corp.servers.remote1.root = []), b);
    const { s, ice } = bare(board({ credits: 5, scored: [C.greenmail] }));
    expect(asSide('corp', () => rezBudget(s).get(ice[0]))).toBe(P(K.rezNowShare));
    expect(asSide('runner', () => rezBudget(s).get(ice[0]))).not.toBe(P(K.rezNowShare));
    // No agenda to forfeit: 5 credits don't cover it now
    const none = bare(board({ credits: 5 }));
    expect(asSide('corp', () => rezBudget(none.s).get(none.ice[0]))).not.toBe(P(K.rezNowShare));
  });

  it('one Greenmail pays for one Biawak only', () => {
    const two = board({ credits: 5, scored: [C.greenmail], ice: [C.biawak, C.biawak] });
    two.s.corp.servers.remote1.root = [];
    const shares = asSide('corp', () => two.ice.map(id => rezBudget(two.s).get(id)));
    expect(shares.filter(x => x === P(K.rezNowShare))).toHaveLength(1);
  });
});
