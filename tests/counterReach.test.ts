import { describe, expect, it } from 'vitest';
import '../src/ai';
import { GameState } from '../src/core';
import { agendaScorable } from '../src/ai/damageClock';
import { stealSaves } from '../src/ai/accessPrices';
import { corpNextTurn } from '../src/ai/nextTurnMoney';
import { scoreOdds } from '../src/ai/scoreChance';
import { counterReach } from '../src/ai/serverOdds';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';

/**
 * serverOdds.ts counterReach: how many advancement counters the Corp's next turn puts on one card, the one reach under
 * agendaScorable, scoreOdds, stealSaves and bareLiveThreat. Advances cost a click and a credit (rule 5.2.6), a click buys a
 * credit (5.2.6a), and an agenda is scored at its requirement as a free action (1.17.3a).
 */
const HEDGE_FUND = '30075';
const OFFWORLD = '30067'; // advancement requirement 4, 2 points
const SEAMLESS = '30040'; // 1 credit: 2 counters on a card not installed this turn
const SLASH_AND_BURN = '34057'; // agenda; from HQ, a click and 1 credit: 2 counters
const FLOOD = '36053'; // 3 credits and an additional click: a counter for each iced remote with a card in its root
const SHIPMENT = '33119'; // 1 credit, the Runner on 2 or more tags: 4 counters
const LA_COSTA = '26112'; // rez 3: a counter in its root as the Corp's turn begins
const MOON_POOL = '33042'; // rez 3: a counter for an agenda revealed
const SYNCHROCYCLOTRON = '36027'; // the first double operation each turn costs a click less
const PALISADE = '30072';

/** The Runner's turn, no remotes, every Corp card a Hedge Fund but `rd` on top of R&D. */
function board(rd: string[], credits = 5): GameState {
  const s = newGame(5);
  startRunnerTurn(s);
  s.corp.credits = credits;
  s.corp.hq = s.corp.hq.map(c => ({ ...c, cardCode: HEDGE_FUND }));
  s.corp.rd = s.corp.rd.map((c, i) => ({ ...c, cardCode: rd[i] ?? HEDGE_FUND }));
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  return s;
}
/** `board` with a facedown card on `counters` counters in remote-9. */
function withRoot(rd: string[], counters: number, credits = 5): GameState {
  const s = board(rd, credits);
  const id = installCorpForTest(s, HEDGE_FUND, 'remote-9');
  s.corp.servers['remote-9'].root.find(c => c.instanceId === id)!.advancementCounters = counters;
  return s;
}
const root = (s: GameState) => s.corp.servers['remote-9'].root[0];
/** A card in `server` the Runner can see, rezzed or not. */
function open(s: GameState, code: string, server: string, rezzed: boolean): void {
  const id = installCorpForTest(s, code, server, rezzed);
  s.corp.servers[server].root.find(c => c.instanceId === id)!.faceUp = true;
}
const reach = (s: GameState, card?: ReturnType<typeof root>) => counterReach(s, [{ ...corpNextTurn(s), next: true }], card);

describe('counterReach: the counters of one Corp turn', () => {
  it('advances alone: 3 on a root card, 2 on a card installed first', () => {
    const s = withRoot([OFFWORLD], 0);
    expect(reach(s, root(s))).toEqual({ bare: 3, held: [] });
    expect(reach(s)).toEqual({ bare: 2, held: [] });
  });

  it('Slash and Burn Agriculture from HQ: a click and 1 credit for 2 counters, on a card installed this turn too', () => {
    const s = withRoot([OFFWORLD, SLASH_AND_BURN], 0);
    expect(reach(s, root(s)).held).toEqual([{ to: 4, codes: [SLASH_AND_BURN] }]);
    expect(reach(s).held).toEqual([{ to: 3, codes: [SLASH_AND_BURN] }]);
  });

  it('Seamless Launch: only on a card not installed this turn', () => {
    const s = withRoot([OFFWORLD, SEAMLESS], 0);
    expect(reach(s, root(s)).held).toEqual([{ to: 4, codes: [SEAMLESS] }]);
    expect(reach(s).held).toEqual([]);
  });

  it('Flood the Market takes 2 clicks: 3 iced remotes give 3 counters and one advance, not two', () => {
    const s = withRoot([OFFWORLD, FLOOD], 0, 8);
    for (const id of ['remote-7', 'remote-8']) installCorpForTest(s, HEDGE_FUND, id);
    for (const id of ['remote-7', 'remote-8', 'remote-9']) installIceForTest(s, PALISADE, id, false);
    expect(reach(s, root(s)).held).toEqual([{ to: 4, codes: [FLOOD] }]);
  });

  it('a rezzed Synchrocyclotron takes a click off the first double: 3 counters and two advances', () => {
    const at = (rezzed: boolean) => {
      const s = withRoot([OFFWORLD, FLOOD], 0, 8);
      installCorpForTest(s, SYNCHROCYCLOTRON, 'remote-7', rezzed);
      installCorpForTest(s, HEDGE_FUND, 'remote-8');
      for (const id of ['remote-7', 'remote-8', 'remote-9']) installIceForTest(s, PALISADE, id, false);
      return reach(s, root(s)).held;
    };
    expect(at(true)).toEqual([{ to: 5, codes: [FLOOD] }]);
    expect(at(false)).toEqual([{ to: 4, codes: [FLOOD] }]);
  });

  it('Shipment from Vladisibirsk only against 2 tags', () => {
    const s = withRoot([OFFWORLD, SHIPMENT], 0);
    expect(reach(s, root(s)).held).toEqual([]);
    const tagged = structuredClone(s);
    tagged.runner.tags = 2;
    expect(reach(tagged, root(tagged)).held).toEqual([{ to: 6, codes: [SHIPMENT] }]);
  });

  it('a missing credit is clicked for: on 0 credits Slash and Burn is a click for its credit, a click to use it, 2 counters', () => {
    const s = withRoot([OFFWORLD, SLASH_AND_BURN], 0, 0);
    expect(reach(s, root(s))).toEqual({ bare: 1, held: [{ to: 2, codes: [SLASH_AND_BURN] }] });
  });

  it("La Costa Grid's counter comes with its rez cost while it is unrezzed", () => {
    const at = (rezzed: boolean, credits: number) => {
      const s = withRoot([OFFWORLD], 0, credits);
      open(s, LA_COSTA, 'remote-9', rezzed);
      return reach(s, root(s)).bare;
    };
    expect(at(true, 5)).toBe(4);
    expect(at(false, 6)).toBe(4);
    // 2 credits left after the rez: 2 advances and the counter, no more than 3 plain advances
    expect(at(false, 5)).toBe(3);
  });

  it("Moon Pool's trade comes with its rez cost while it is unrezzed", () => {
    const at = (rezzed: boolean, credits: number) => {
      const s = withRoot([OFFWORLD], 0, credits);
      open(s, MOON_POOL, 'remote-8', rezzed);
      return reach(s, root(s)).trade;
    };
    expect(at(true, 5)).toBe(4);
    expect(at(false, 6)).toBe(4);
    expect(at(false, 5)).toBe(3);
  });
});

describe('the readers of one reach agree', () => {
  const placers: [string, string[]][] = [
    ['no placer', []],
    ['Seamless Launch', [SEAMLESS]],
    ['Slash and Burn Agriculture', [SLASH_AND_BURN]]
  ];
  it.each(placers)('%s: agendaScorable is yes exactly where scoreOdds is above 0', (_, codes) => {
    for (const counters of [0, 1, 2, 3])
      for (const credits of [0, 1, 2, 5]) {
        const s = withRoot([OFFWORLD, ...codes], counters, credits);
        const any = [OFFWORLD, ...codes.filter(c => c === SLASH_AND_BURN)].some(code => agendaScorable(s, code));
        expect(any, `${counters} counters, ${credits} credits`).toBe(scoreOdds(s, s.runner.grip.length) > 0);
      }
  });

  it('a held card carries its chance: the score it alone finishes is less likely than the one advances finish', () => {
    const s = withRoot([OFFWORLD, SEAMLESS], 0);
    const alone = withRoot([OFFWORLD, SEAMLESS], 1);
    expect(scoreOdds(s, 5)).toBeGreaterThan(0);
    expect(scoreOdds(s, 5)).toBeLessThan(scoreOdds(alone, 5));
  });

  it('with nothing held (`sure`) only the advances count', () => {
    const s = withRoot([OFFWORLD, SEAMLESS], 0);
    expect(agendaScorable(s, OFFWORLD)).toBe(true);
    expect(agendaScorable(s, OFFWORLD, { sure: true })).toBe(false);
  });

  it('a steal saves the game through the same reach: a Corp on 6 that needs a held Slash and Burn', () => {
    const s = withRoot([OFFWORLD, SLASH_AND_BURN], 0);
    s.corp.score = 6;
    expect(stealSaves(s, root(s), OFFWORLD)).toBe(true);
  });
});
