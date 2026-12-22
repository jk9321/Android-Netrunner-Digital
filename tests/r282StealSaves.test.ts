import { describe, expect, it } from 'vitest';
import '../src/ai'; // the walk's gathering is registered by src/ai/corp/hold.ts
import { CardInstance, GameState, getCardDefinition } from '../src/core';
import { stealSaves, stealWorth, unseenAgendas, unseenSteal } from '../src/ai/accessPrices';
import { serverValue } from '../src/ai/breachWorth';
import { agendaScorable } from '../src/ai/damageClock';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';
import { flatlineWorth, pointGain, stealWinWorth } from '../src/ai/valueModel';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * R-282 (red team adversarial/2026-12-22-r282): a steal that stops the Corp from winning on its next turn is worth at
 * least that win. Rule 10.3.1c: "If the agendas in either player's score area total 7 or more agenda points, that player
 * wins the game." Scoring: the Corp may score an installed agenda with advancement counters equal to its requirement (1.17.3a).
 */
const HUB = '30070'; // Superconducting Hub: 1 point, requirement 3
const OFFWORLD = '30067'; // Offworld Office: 2 points, requirement 4
const MESSAGE = '30069'; // Send a Message: 3 points, requirement 5
const HEDGE_FUND = '30075';
const REGOLITH = '30071'; // Regolith Mining License, an asset

/** The Runner's turn; every Corp card is a Hedge Fund but one of each of `agendas`, unseen in R&D. */
function board(corp: number, runner: number, agendas: string[] = [HUB, OFFWORLD, MESSAGE], credits = 5): GameState {
  const s = newGame(5);
  startRunnerTurn(s);
  s.corp.score = corp;
  s.runner.score = runner;
  s.corp.credits = credits;
  s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: HEDGE_FUND }));
  s.corp.rd = s.corp.rd.map((c, i) => ({ ...c, cardCode: agendas[i] ?? HEDGE_FUND }));
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  return s;
}
/** A facedown `code` with `counters` in remote-1. */
function install(s: GameState, code: string, counters: number): CardInstance {
  const id = installCorpForTest(s, code, 'remote-1');
  const card = s.corp.servers['remote-1'].root.find(c => c.instanceId === id)!;
  card.advancementCounters = counters;
  return card;
}
const priced = <T>(s: GameState, fn: () => T): T => inDecision(s, 'runner', fn);
const today = (s: GameState, points: number, deny: number) => pointGain(s.runner.score, points) + deny * pointGain(s.corp.score, points);

describe('R-282: the price of a steal that stops the Corp winning (stealWorth, `saves`)', () => {
  const at = (corp: number, runner: number, points: number) => {
    const s = board(corp, runner);
    return priced(s, () => ({ save: stealWorth(s, points, 0.6, points, true), plain: stealWorth(s, points, 0.6), today: today(s, points, 0.6), win: stealWinWorth(s, 'runner'), corpWin: flatlineWorth(s), gain: pointGain(runner, points) }));
  };
  it('Corp 6, Runner 0 (2 and 3 points): the Corp\'s win is less than the plain deny share there, so the plain price stays', () => {
    for (const points of [2, 3]) {
      const r = at(6, 0, points);
      expect(r.corpWin).toBeLessThan(r.plain - r.gain);
      expect(r.save).toBeCloseTo(r.plain, 9);
    }
  });
  it('Corp 5, Runner 4, 2 points: worth more than the plain price, and no more than a steal that wins', () => {
    const save = at(5, 4, 2);
    const win = at(5, 4, 3);
    expect(save.save).toBeGreaterThan(save.plain);
    expect(save.save).toBeLessThanOrEqual(win.save);
    expect(win.save).toBeCloseTo(win.win, 9);
  });
  it('Corp 5, Runner 2, 2 points: the Runner\'s gain plus the Corp\'s win', () => {
    const r = at(5, 2, 2);
    expect(r.save).toBeCloseTo(r.gain + r.corpWin, 9);
    expect(r.save).toBeGreaterThan(r.plain);
  });
});

describe('R-282: which cards are a steal that stops the Corp (stealSaves)', () => {
  it('the points must reach 7 (10.3.1c) and the counters the requirement on the Corp\'s next turn (1.17.3a)', () => {
    const saves = (corp: number, code: string, counters: number, credits = 5) => {
      const s = board(corp, 0, undefined, credits);
      return stealSaves(s, install(s, code, counters));
    };
    expect(saves(5, OFFWORLD, 1)).toBe(true); // 1 + 3 advances = 4
    expect(saves(4, OFFWORLD, 1)).toBe(false); // 6 points
    expect(saves(5, OFFWORLD, 0)).toBe(false); // 3 advances short of 4
    expect(saves(5, OFFWORLD, 1, 0)).toBe(false); // 0 credits and 3 clicks: one advance (5.2.6a)
    expect(saves(4, MESSAGE, 2)).toBe(true);
  });
  it('the card\'s own counters, not the highest in the server or on the board', () => {
    const s = board(5, 0);
    const agenda = install(s, OFFWORLD, 0);
    const asset = install(s, REGOLITH, 3);
    expect(agendaScorable(s, OFFWORLD)).toBe(true); // some facedown card could be it
    expect(agendaScorable(s, OFFWORLD, undefined, agenda)).toBe(false);
    expect(agendaScorable(s, OFFWORLD, undefined, asset)).toBe(true);
    // Priced: the bare card reads as without the rule, the one with counters doesn't
    const steal = (card?: CardInstance) => priced(s, () => unseenSteal(s, 'remote-1', P(K.denyRemote), undefined, 5, { card }));
    expect(steal(agenda)).toBe(steal());
    expect(steal(asset)).toBeGreaterThan(steal());
  });
});

describe('R-282: an unseen card is priced agenda by agenda where one of them saves the game', () => {
  it('Corp on 5, a card with 2 counters, a pool of 1-, 2- and 3-point agendas: the 2 and the 3 carry the win, the 1 doesn\'t', () => {
    const s = board(5, 2);
    const card = install(s, HEDGE_FUND, 2);
    const { codes } = unseenAgendas(s);
    expect([...codes].sort()).toEqual([OFFWORLD, MESSAGE, HUB].sort());
    const [got, want] = priced(s, () => {
      const deny = P(K.denyRemote);
      const each = codes.map(c => {
        const points = getCardDefinition(c).agenda_points!;
        return stealWorth(s, points, deny, points, points >= 2);
      });
      return [unseenSteal(s, 'remote-1', deny, undefined, 5, { card }), each.reduce((n, x) => n + x, 0) / each.length];
    });
    expect(got).toBeCloseTo(want, 9);
  });
  it('the remote is worth more than on beta with 2 counters at Corp 5, and as before bare at Corp 5 or advanced under 4', () => {
    const value = (corp: number, counters: number, rule: boolean) => {
      const s = board(corp, 2);
      const card = install(s, HEDGE_FUND, counters);
      return priced(s, () => {
        const steal = (at: { card?: CardInstance }) => unseenSteal(s, 'remote-1', P(counters ? K.denyRemote : K.denyCentral), undefined, 5, at);
        return rule ? steal({ card }) : steal({});
      });
    };
    expect(value(5, 2, true)).toBeGreaterThan(value(5, 2, false));
    expect(value(5, 0, true)).toBe(value(5, 0, false));
    expect(value(3, 2, true)).toBe(value(3, 2, false));
  });
  it('a known agenda needs no counters: Superconducting Hub at Corp 6 (3 advances from bare)', () => {
    const s = board(6, 4);
    const card = install(s, HUB, 0);
    card.runnerKnows = true;
    const got = priced(s, () => [serverValue(s, 'remote-1'), pointGain(4, 1) + flatlineWorth(s), stealWinWorth(s, 'runner')]);
    expect(got[0]).toBeCloseTo(Math.min(got[1], got[2]), 6);
  });
});
