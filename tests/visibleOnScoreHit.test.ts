import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { revealInHand } from '../src/core/engine/helpers';
import '../src/ai';
import { CARDS } from '../src/ai/cards';
import { trashClockStep } from '../src/ai/accessPrices';
import { damageClock, evaluate } from '../src/ai/evaluate';
import { agendaScorable, flatlineOdds, threatDamage } from '../src/ai/damageClock';
import { scoreOdds } from '../src/ai/scoreChance';
import { runOutcome } from '../src/ai/runner/read';
import { installCorpForTest, installIceForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * An open installed card that hits as the Corp scores an agenda (Phật Gioan Baotixita: 1 net damage plus 1 for each of up
 * to 2 power counters; Djupstad Grid: 1 core damage, from its own server) is on the table for the Runner to see, so the
 * damage clock reads its hit at the chance the Corp scores next turn, not at the chance the Corp's hand holds a damage card.
 */
const DJUPSTAD = '33102';
const GIOAN = '35051';
const BLOOD_IN_THE_WATER = '33039'; // its requirement is the number of cards in the grip
const ORBITAL = '30068';
const ATTINI = '34042';
const HEDGE_FUND = '30075';
const URTICA = '30045'; // Urtica Cipher, an asset the Corp can advance

/** The Runner's turn, the Corp's cards all Hedge Fund but `hq` in HQ (known to the Runner), and `up` rezzed in remote-9 with 2 power counters. */
function board(hq: string[] = [], up?: string): GameState {
  const s = newGame(5);
  startRunnerTurn(s);
  s.corp.credits = 9;
  s.corp.hq = s.corp.hq.map((c, i) => ({ ...c, cardCode: hq[i] ?? HEDGE_FUND }));
  revealInHand(s, 'corp', s.corp.hq.slice(0, hq.length));
  s.corp.rd = s.corp.rd.map(c => ({ ...c, cardCode: HEDGE_FUND }));
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  if (up) {
    const id = installCorpForTest(s, up, 'remote-9');
    Object.assign(s.corp.servers['remote-9'].root.find(c => c.instanceId === id)!, { isRezzed: true, faceUp: true, tokens: { power: 2 } });
  }
  return s;
}
const ask = <T>(s: GameState, f: () => T): T => inDecision(s, 'runner', f);

describe('a visible on-score hit is read at the chance the Corp scores', () => {
  it('a rezzed Phật with an agenda the Corp can score: a grip inside its hit dies, one above it does not', () => {
    const s = board([BLOOD_IN_THE_WATER], GIOAN);
    ask(s, () => {
      expect(scoreOdds(s, 2)).toBe(1);
      expect(flatlineOdds(s, 2, true)).toBe(1);
      expect(flatlineOdds(s, 4, true)).toBe(0);
    });
  });

  it('nothing the Corp can score: the rezzed Phật adds no risk', () => {
    const s = board([], GIOAN);
    ask(s, () => {
      expect(scoreOdds(s, 0)).toBe(0);
      expect(flatlineOdds(s, 0, true)).toBe(0);
    });
  });

  it("the deck's chance alone (certain: false) leaves the card's hit out", () => {
    const s = board([BLOOD_IN_THE_WATER], GIOAN);
    ask(s, () => expect(flatlineOdds(s, 1, true, { certain: false })).toBeLessThan(flatlineOdds(s, 1, true)));
  });

  /** `ups` rezzed, [card, power counters, server], beside `agenda` in remote-8 with 2 advancement counters, its 3rd the Corp's to place. */
  function several(ups: [string, number, string][], agenda: { server: string; known: boolean } = { server: 'remote-8', known: true }): GameState {
    const s = board();
    for (const [code, power, server] of ups) {
      const id = installCorpForTest(s, code, server);
      Object.assign(s.corp.servers[server].root.find(c => c.instanceId === id)!, { isRezzed: true, faceUp: true, tokens: { power } });
    }
    const id = installCorpForTest(s, ORBITAL, agenda.server);
    Object.assign(s.corp.servers[agenda.server].root.find(c => c.instanceId === id)!, { advancementCounters: 2, runnerKnows: agenda.known });
    return s;
  }
  /** Whether each grip dies to a sure score. */
  const dies = (s: GameState, grips: number[]) => ask(s, () => grips.map(g => flatlineOdds(s, g, true)));

  it('two copies hit on the same score: their damage adds up, each by its own counters', () => {
    expect(dies(several([[GIOAN, 2, 'remote-1'], [GIOAN, 2, 'remote-2']]), [2, 3, 4, 5, 6])).toEqual([1, 1, 1, 1, 0]);
    for (const [a, b] of [[2, 0], [0, 2]]) expect(dies(several([[GIOAN, a, 'remote-1'], [GIOAN, b, 'remote-2']]), [2, 3, 4, 5, 6])).toEqual([1, 1, 0, 0, 0]); // 3 + 1
  });

  it('Phật and Djupstad Grid add up on a score from the Grid’s server, in either server order', () => {
    for (const [phat, grid] of [['remote-1', 'remote-2'], ['remote-2', 'remote-1']]) {
      const ups: [string, number, string][] = [[GIOAN, 2, phat], [DJUPSTAD, 0, grid]];
      expect(dies(several(ups, { server: grid, known: true }), [1, 2, 3, 4])).toEqual([1, 1, 1, 0]); // 3 + 1
      expect(dies(several(ups), [1, 2, 3, 4])).toEqual([1, 1, 0, 0]); // scored from another server: Phật's 3 alone
    }
  });

  it('an unsure score counts its chance once, however many cards it sets off', () => {
    const s = several([[GIOAN, 2, 'remote-1'], [GIOAN, 2, 'remote-2']], { server: 'remote-8', known: false });
    s.corp.rd[5].cardCode = URTICA; // the advanced facedown card may be this one
    ask(s, () => {
      const chance = scoreOdds(s, 1);
      expect(chance).toBeGreaterThan(0);
      expect(chance).toBeLessThan(1);
      expect(flatlineOdds(s, 1, true)).toBeCloseTo(chance);
      expect(flatlineOdds(s, 5, true)).toBeCloseTo(scoreOdds(s, 5));
    });
  });

  it('the price of trashing one of two copies is that copy’s own share', () => {
    const s = several([[GIOAN, 2, 'remote-1'], [GIOAN, 0, 'remote-2']]);
    const [full, bare] = ['remote-1', 'remote-2'].map(id => s.corp.servers[id].root[0]);
    ask(s, () => {
      expect(trashClockStep(s, full, 3)).toBeGreaterThan(0);
      expect(trashClockStep(s, bare, 3)).toBeCloseTo(trashClockStep(s, full, 3)); // either one gone, 3 cards live
      expect(trashClockStep(s, full, 2)).toBeCloseTo(trashClockStep(s, full, 3)); // 1 damage left
      expect(trashClockStep(s, bare, 2)).toBe(0); // the other's 3 still kills
    });
  });

  it('a second copy in hand adds nothing while one is open, and counts while none is', () => {
    const open = board([BLOOD_IN_THE_WATER, GIOAN], GIOAN);
    const none = board([BLOOD_IN_THE_WATER, GIOAN]);
    open.runner.grip.length = none.runner.grip.length = 2;
    open.runner.clicks = none.runner.clicks = 0;
    expect(ask(open, () => threatDamage(open, GIOAN, true))).toBe(0);
    expect(ask(none, () => threatDamage(none, GIOAN, true))).toBeGreaterThan(0);
  });

  it("Djupstad Grid's hit needs a score from its own server: an agenda already in another remote is no threat", () => {
    const s = board([], DJUPSTAD);
    const id = installCorpForTest(s, ORBITAL, 'remote-8');
    Object.assign(s.corp.servers['remote-8'].root.find(c => c.instanceId === id)!, { runnerKnows: true, advancementCounters: 3 });
    ask(s, () => {
      expect(scoreOdds(s, 0)).toBe(1);
      expect(scoreOdds(s, 0, { serverId: 'remote-9' })).toBe(0);
      expect(flatlineOdds(s, 0, true)).toBe(0);
    });
  });
});

describe("an agenda whose requirement reads the board is asked of the engine", () => {
  it('Blood in the Water can be scored from hand against 2 cards, not against 5', () => {
    const low = board([BLOOD_IN_THE_WATER]);
    low.runner.grip.length = 2;
    low.runner.clicks = 0;
    const high = board([BLOOD_IN_THE_WATER]);
    high.runner.clicks = 0;
    expect(high.runner.grip.length).toBe(5);
    expect(ask(low, () => agendaScorable(low, BLOOD_IN_THE_WATER))).toBe(true);
    expect(ask(high, () => agendaScorable(high, BLOOD_IN_THE_WATER))).toBe(false);
    ask(low, () => {
      expect(scoreOdds(low, 2)).toBe(1);
      expect(scoreOdds(low, 5)).toBe(0);
    });
  });
});

describe('trashing a visible on-score hit takes it off the clock', () => {
  const inReach = () => {
    const s = board([BLOOD_IN_THE_WATER], GIOAN);
    s.runner.grip.length = 2;
    s.runner.clicks = 1;
    s.runner.credits = 9;
    return s;
  };

  it('the access prices the drop in the clock', () => {
    const s = inReach();
    const phat = s.corp.servers['remote-9'].root[0];
    ask(s, () => expect(trashClockStep(s, phat)).toBeGreaterThan(0));
    const safe = board([], GIOAN);
    ask(safe, () => expect(trashClockStep(safe, safe.corp.servers['remote-9'].root[0])).toBe(0));
  });

  it("the playout's board after a run that trashes it no longer holds it, so the leaf reads the grip as safe", () => {
    const s = inReach();
    ask(s, () => {
      const out = runOutcome(s, 'remote-9')!;
      expect(out.after.corp.servers['remote-9'].root).toEqual([]);
      const waited = { ...s, runner: { ...s.runner, clicks: 0 } };
      expect(damageClock(waited, 'runner')).toBeGreaterThan(20);
      expect(damageClock(out.after, 'runner')).toBeLessThan(1);
      expect(out.worth + evaluate(out.after, 'runner')).toBeGreaterThan(evaluate(waited, 'runner') + 20);
    });
  });

  it('Pinhole Threading: the same from another server, and only with the credits the event leaves', () => {
    const s = inReach();
    const run = (credits: number) => ask(s, () => CARDS['33013'].run!({ ...s, runner: { ...s.runner, credits } }, 'archives'));
    const phat = s.corp.servers['remote-9'].root[0].instanceId;
    expect(run(3).successOffClock?.id).toBe(phat);
    expect(run(2).successOffClock).toBeUndefined();
  });

  it('Pinhole Threading: a line that spends the trash money on ice gets neither the bonus nor the drop in the clock', () => {
    // A rezzed Attini (three times 1 net damage unless the Runner pays 2) on Archives: Phật costs 3 to trash (rule 7.1.5)
    const out = (credits: number) => {
      const s = inReach();
      installIceForTest(s, ATTINI, 'archives', true);
      s.corp.credits = 0;
      s.runner.grip.push(structuredClone(s.runner.grip[0]));
      s.runner.credits = credits;
      return ask(s, () => {
        const options = CARDS['33013'].run!(s, 'archives');
        const o = runOutcome(s, 'archives', options)!;
        return { offered: options.successTrash?.cardCode === GIOAN, gone: o.after.corp.servers['remote-9'].root.length === 0, left: o.after.runner.credits };
      });
    };
    for (const credits of [3, 4, 5, 6, 7, 8, 9, 10, 12]) {
      const { offered, gone, left } = out(credits);
      expect(gone, `${credits} credits, ${left} left`).toBe(offered && left >= 3);
    }
    expect(out(5).offered).toBe(true);
    expect(out(12).gone).toBe(true);
  });
});
