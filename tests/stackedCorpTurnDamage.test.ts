import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { revealInHand } from '../src/core/engine/helpers';
import '../src/ai';
import { flatlineOdds, threatDamage } from '../src/ai/damageClock';
import { scoreOdds } from '../src/ai/scoreChance';
import { installCorpForTest, newGame, startRunnerTurn } from './helpers';
import { inDecision } from './helpers/pricing';

/**
 * One Corp turn's damage is one sum against the grip (rule 10.4.4: flatlined on damage beyond the grip): the scored
 * agenda's own damage, the open cards that hit as it scores, the certain hits and Neurospike's X, as far as the turn's
 * clicks allow (a score is free, 1.17.3a; an advance and an operation cost a click each, 5.2.6). And the chance of the
 * score counts the cards that place counters, as the Runner may know them.
 */
const FUJII = '34040'; // 5/3: 2 net damage as it is scored
const AZEF = '33058'; // 3/2: 2 meat damage as it is scored
const SEND_A_MESSAGE = '30069'; // 5/3
const HUB = '30070'; // 3/1, no damage
const BLOOD = '33039'; // requirement: the cards in the grip
const GIOAN = '35051'; // 1 net damage, 1 more a power counter (up to 2), as the Corp scores
const MEASURED_RESPONSE = '35078'; // 4 meat damage after a successful run, threat 4
const NEUROSPIKE = '30049'; // X net damage, X the points scored this turn
const SLASH_AND_BURN = '34057'; // [click], 1 credit, trash from HQ: 2 counters
const MOON_POOL = '33042';
const LA_COSTA = '26112';
const SHIPMENT = '33119'; // 4 counters, with 2 tags
const HEDGE_FUND = '30075';

type Up = { code: string; server: string; counters?: number; power?: number };

/** The Runner's turn; the Corp's cards all Hedge Fund but `hq` in HQ (known to the Runner), `rd` in R&D and `up` open in remotes. */
function board({ hq = [], rd = [], up = [], credits = 9 }: { hq?: string[]; rd?: string[]; up?: Up[]; credits?: number }): GameState {
  const s = newGame(5);
  startRunnerTurn(s);
  s.corp.credits = credits;
  s.corp.hq = s.corp.hq.map((c, i) => ({ ...c, cardCode: hq[i] ?? HEDGE_FUND }));
  revealInHand(s, 'corp', s.corp.hq.slice(0, hq.length));
  s.corp.rd = s.corp.rd.map((c, i, all) => ({ ...c, cardCode: rd[all.length - 1 - i] ?? HEDGE_FUND }));
  for (const [id, sv] of Object.entries(s.corp.servers)) if (sv.isRemote) delete s.corp.servers[id];
  for (const u of up) {
    const id = installCorpForTest(s, u.code, u.server);
    Object.assign(s.corp.servers[u.server].root.find(c => c.instanceId === id)!, { isRezzed: true, faceUp: true, advancementCounters: u.counters ?? 0, tokens: { power: u.power ?? 0 } });
  }
  return s;
}
/** The biggest grip the clock reads as surely dead. */
const kills = (s: GameState): number => inDecision(s, 'runner', () => [0, 1, 2, 3, 4, 5, 6, 7, 8].filter(g => flatlineOdds(s, g, true) === 1).length - 1);
const chance = (s: GameState, grip = 5): number => inDecision(s, 'runner', () => scoreOdds(s, grip));

describe('one score is one sum', () => {
  it("the scored agenda's own damage counts, alone and beside a rezzed Phật", () => {
    const fujii = { code: FUJII, server: 'remote-1', counters: 3 };
    expect(kills(board({ up: [fujii] }))).toBe(1);
    expect(kills(board({ up: [{ code: AZEF, server: 'remote-1', counters: 1 }] }))).toBe(1);
    expect(kills(board({ up: [fujii, { code: GIOAN, server: 'remote-2', power: 2 }] }))).toBe(4);
    expect(kills(board({ up: [{ ...fujii, code: SEND_A_MESSAGE }] }))).toBe(-1);
  });

  it('an agenda the turn cannot finish adds nothing, and an agenda in hand is no threat of its own', () => {
    const s = board({ up: [{ code: FUJII, server: 'remote-1', counters: 1 }], hq: [FUJII] });
    expect(kills(s)).toBe(-1);
    inDecision(s, 'runner', () => expect(threatDamage(s, FUJII, true)).toBe(0));
  });

  it('Neurospike reads the points of the score before it, with a click left to play it', () => {
    expect(kills(board({ up: [{ code: FUJII, server: 'remote-1', counters: 4 }], hq: [NEUROSPIKE] }))).toBe(4);
    expect(kills(board({ up: [{ code: SEND_A_MESSAGE, server: 'remote-1', counters: 4 }], hq: [NEUROSPIKE] }))).toBe(2);
    // 3 advances finish it: Fujii's 2 alone
    expect(kills(board({ up: [{ code: FUJII, server: 'remote-1', counters: 2 }], hq: [NEUROSPIKE] }))).toBe(1);
    expect(kills(board({ hq: [NEUROSPIKE] }))).toBe(-1);
  });

  it('a certain click hit and a score that needs every click are the worse of the two, not the sum', () => {
    const at = (counters: number) => {
      const s = board({ up: [{ code: SEND_A_MESSAGE, server: 'remote-1', counters }, { code: GIOAN, server: 'remote-2', power: 2 }], hq: [MEASURED_RESPONSE] });
      s.runner.credits = 0; // the Response can't be paid off
      s.corp.score = 4;
      s.runsThisTurn = [{ server: 'hq', successful: true }] as GameState['runsThisTurn'];
      return kills(s);
    };
    expect(at(4)).toBe(6); // an advance and the Response: 3 + 4
    expect(at(2)).toBe(3); // three advances, or the Response
  });
});

describe('the chance of a score counts the cards that place counters', () => {
  it('from HQ: with Slash and Burn beside it an agenda of 3 is scored the turn it is installed, not without', () => {
    expect(chance(board({ hq: [AZEF] }))).toBe(0);
    expect(chance(board({ hq: [AZEF, SLASH_AND_BURN] }))).toBe(1);
    // Its use costs a click and 1 credit
    expect(chance(board({ hq: [AZEF, SLASH_AND_BURN], credits: 0 }))).toBe(0);
  });

  it('an unseen placer counts at the chance the hand holds it, not as held', () => {
    const p = chance(board({ hq: [AZEF], rd: Array(4).fill(SLASH_AND_BURN) }));
    expect(p).toBeGreaterThan(0.1);
    expect(p).toBeLessThan(0.9);
  });

  it("Shipment from Vladisibirsk needs the Runner's 2 tags", () => {
    const at = (tags: number) => {
      const s = board({ hq: [SEND_A_MESSAGE, SHIPMENT] });
      s.runner.tags = tags;
      return chance(s);
    };
    expect(at(1)).toBe(0);
    expect(at(2)).toBe(1);
  });

  it('an open Moon Pool adds a counter for one more agenda in HQ', () => {
    const up = [{ code: MOON_POOL, server: 'remote-1' }];
    expect(chance(board({ hq: [AZEF, SEND_A_MESSAGE], up }))).toBe(1);
    expect(chance(board({ hq: [AZEF], up }))).toBe(0);
  });

  it('an open La Costa Grid places one in its own root as the turn begins', () => {
    const agenda = { code: SEND_A_MESSAGE, server: 'remote-1', counters: 1 };
    expect(chance(board({ up: [agenda, { code: LA_COSTA, server: 'remote-1' }] }))).toBe(1);
    expect(chance(board({ up: [agenda, { code: LA_COSTA, server: 'remote-2' }] }))).toBe(0);
  });

  it('a hidden card left unscored at the end of the Corp turn is not an agenda its counters finish', () => {
    // Half the unseen agendas are Superconducting Hub (requirement 3), half Fujii (5): on 3 counters only Fujii is left, on 2 both are
    const at = (counters: number, code: string) => {
      const s = board({ rd: [HUB, HUB, FUJII, FUJII], up: [{ code: HEDGE_FUND, server: 'remote-1', counters }] });
      Object.assign(s.corp.servers['remote-1'].root[0], { isRezzed: false, faceUp: false });
      return inDecision(s, 'runner', () => scoreOdds(s, 5, { codes: [code] }));
    };
    expect(at(2, HUB)).toBeCloseTo(at(2, FUJII));
    expect(at(3, HUB)).toBe(0);
    expect(at(3, FUJII)).toBeCloseTo(2 * at(2, FUJII));
  });

  it('a finished agenda whose own score does damage can still be there, held for the kill', () => {
    // Beside a Phật at 3 damage: a hidden card is Fujii or Blood in the Water; Fujii's own 2 kill 4 cards at 4 counters and at 5
    const read = (counters: number) => {
      const s = board({ rd: [FUJII, FUJII, BLOOD, BLOOD], up: [{ code: HEDGE_FUND, server: 'remote-1', counters }, { code: GIOAN, server: 'remote-2', power: 2 }] });
      Object.assign(s.corp.servers['remote-1'].root[0], { isRezzed: false, faceUp: false });
      return inDecision(s, 'runner', () => [scoreOdds(s, 4, { codes: [FUJII] }), flatlineOdds(s, 4, true)]);
    };
    const [four, five] = [read(4), read(5)];
    expect(four[1]).toBeGreaterThan(0.2);
    expect(five[0]).toBeCloseTo(four[0]);
    expect(five[1]).toBeCloseTo(four[1]);
  });
});
