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
import { readFileSync } from 'node:fs';
import { GameAction, GameState, activePrompt, createInitialGameState, executeAction, findCardAnywhere } from '../src/core';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { rezCandidates } from '../src/ai/playout';
import { deckGameSetup } from '../src/data/decks';
import { answerPrompt } from '../src/ai/prompts';
import { freeRezSaving } from '../src/ai/promptOutcome';
import { forfeitForced, forfeitSaves, forfeits, rezSetCost } from '../src/ai/rezPayment';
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

/** The run's rez window reads the way a rez is paid, not the printed cost (rules 1.16.2e: another way to pay part of a cost). */
describe("a run on Biawak with less than its 14 credits: the Corp's rez window", () => {
  /** The board before move `at` of Jeff's game #146 (No Docs Allowed v Umbrella Supremacy). */
  const game146 = (at: number): GameState => {
    const r = JSON.parse(readFileSync(new URL('./fixtures/human-games/report-146.json', import.meta.url), 'utf8'));
    let s = createInitialGameState(deckGameSetup(r.config.seed, r.config.corpDeck, r.config.runnerDeck));
    s = { ...s, stops: r.startStops };
    for (const move of (r.moves as GameAction[]).slice(0, at)) s = executeAction(s, move);
    return s;
  };
  const rez = (s: GameState) => new SimpleCorpAI().chooseRez(s, rezCandidates(s, 'approach_ice'));

  for (const [move, why] of [
    [124, 'turn 8: 11 credits, Sacrifice Zone Expansion behind it'],
    [174, 'turn 10: 11 credits, the last stop before The Basalt Spire is stolen'],
  ] as const) {
    it(`forfeits a Greenmail and stops the run (${why})`, () => {
      const s = game146(move);
      const ice = s.corp.servers[s.activeRun!.server].ice[s.activeRun!.icePosition!];
      expect(ice.cardCode).toBe(C.biawak);
      expect(s.corp.credits).toBe(11);
      expect(rez(s)).toEqual({ type: 'REZ_CARD', player: 'corp', cardInstanceId: ice.instanceId });
      // Its prompt gives up the agenda the window counted on: 4 from the pool, 4 back
      let after = executeAction(s, rez(s)!);
      const answer = corp(after, () => answerPrompt(after, 'corp')) as { choice: { optionId: string } };
      expect([answer.choice.optionId]).toEqual(corp(s, () => rezSetCost(s, [ice])).forfeits);
      after = executeAction(after, answer as unknown as GameAction);
      expect(card(after, ice.instanceId).isRezzed).toBe(true);
      expect(after.corp.credits).toBe(11);
      expect(after.corp.scoreArea.filter(c => c.cardCode === C.greenmail)).toHaveLength(1);
    });
  }

  /** A run approaching Biawak on remote1 (an agenda worth 3 in its root) with `scored` and 5 credits. */
  const approach = (scored: string[], root = C.sendAMessage) => {
    const { s, ice } = board({ credits: 5, scored });
    s.corp.servers.remote1.root[0].cardCode = root;
    const at = toCorp(run(s, 'remote1'));
    at.corp.credits = 5;
    return { at, ice: card(at, ice[0]) };
  };

  it('never gives up a 3-point agenda to save one worth no more, and has nothing to pay with when none is scored', () => {
    expect(rez(approach([C.sendAMessage]).at)).toBeNull();
    expect(rez(approach([C.sendAMessage], C.greenmail).at)).toBeNull();
    expect(rez(approach([]).at)).toBeNull();
  });

  it('gives it up when the steal would win the Runner the game (1.7.2a)', () => {
    const { at } = approach([C.sendAMessage]);
    at.runner.score = 4;
    expect(rez(at)?.type).toBe('REZ_CARD');
  });

  it('forfeitForced: only the forfeit a richer Corp would not make', () => {
    const cheap = approach([C.greenmail]);
    expect(forfeitForced(cheap.at, cheap.ice, rezSetCost(cheap.at, [cheap.ice]))).toBe(false);
    const dear = approach([C.sendAMessage]);
    const paid = rezSetCost(dear.at, [dear.ice]);
    expect(forfeitForced(dear.at, dear.ice, paid)).toBe(true);
    expect([3, 4].map(root => forfeitSaves(dear.at, paid, root, root))).toEqual([false, true]);
    // Points only reachable (HQ, R&D) save nothing short of the game
    expect(forfeitSaves(dear.at, paid, 6, 0)).toBe(false);
  });

  it("keeps the point that wins the Corp the game soon while credits pay, and gives it up for the run's last stop", () => {
    // Two agendas scored (4 points) and one worth 3 installed: forfeiting Greenmail leaves it a point short
    const { s, ice } = board({ credits: 14, scored: [C.greenmail, C.sendAMessage] });
    const at = toCorp(run(s, 'remote1'));
    const pay = (credits: number) => {
      at.corp.credits = credits;
      return corp(structuredClone(at), () => rezSetCost(structuredClone(at), [card(at, ice[0])]));
    };
    expect(pay(14).forfeits).toHaveLength(0);
    const short = pay(5);
    expect(short.forfeits.map(id => card(at, id).cardCode)).toEqual([C.greenmail]);
    expect(forfeitForced(at, card(at, ice[0]), short)).toBe(true);
    expect(rez(at)?.type).toBe('REZ_CARD');
  });
});
