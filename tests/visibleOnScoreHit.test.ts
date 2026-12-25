import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { revealInHand } from '../src/core/engine/helpers';
import '../src/ai';
import { CARDS } from '../src/ai/cards';
import { trashClockStep } from '../src/ai/accessPrices';
import { damageClock, evaluate } from '../src/ai/evaluate';
import { agendaScorable, flatlineOdds, scoreOdds, threatDamage } from '../src/ai/damageClock';
import { runOutcome } from '../src/ai/runner/read';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';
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
const HEDGE_FUND = '30075';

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
      expect(scoreOdds(s, 0, 'remote-9')).toBe(0);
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
});
