import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import '../src/ai';
import { damageThreat, flatlineOdds, handThreatOdds, lifeGrip, threatDamage } from '../src/ai/effectValues';
import { centralBase, centralShare, hqKnown, onePool } from '../src/ai/hiddenPool';
import { nextClicks } from '../src/ai/nextTurnMoney';
import { clearBuildTargets } from '../src/ai/valueModel';
import { newGame } from './helpers';

/**
 * The damage clock's chance that the Corp can hold a threat when it acts on its next turn (effectValues handThreatOdds,
 * read by flatlineOdds; registry V18): HQ's cards the Runner does not surely know and, on the Runner's turn, the
 * mandatory draw (rules 5.3.2, 5.6.1: the draw phase's first card) and the click draws that leave a click to play the
 * threat (nextClicks less 1; rules 5.2.6c, 5.2.6e), drawn without replacement from the cards the Runner cannot place
 * (rules 10.2.2a, b). Flatline: more damage than cards in the grip (10.4.4).
 */

const MR = '35078';
/** Game 84's hand chance: 6 cards from the pool (0.495 with the mandatory draw only) */
const HAND84 = 0.659;
const HEDGE_FUND = '30065';

beforeEach(() => clearBuildTargets());

const load = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/r336/${name}.json`, import.meta.url), 'utf8'));
/**
 * Game 84 of the R-322 MR count (seed 1084), the Runner's turn 12 after its run on remote 3: HQ 4 cards, one of them a
 * Measured Response the Runner surely knows (the gate open), 3 it has not seen; R&D's top unknown.
 */
const game84 = () => load('game84-t12');
/** Game 96 (seed 1096), the Runner's turn 12: HQ 5 cards, none known, the gate open. */
const game96 = () => load('game96-t12');

/** The chance none of `k` cards drawn from `n` holding `marked` threats is one, worked out here by hand. */
function noneByHand(n: number, marked: number, k: number): number {
  let p = 1;
  for (let i = 0; i < k; i++) p *= (n - marked - i) / (n - i);
  return p;
}
const threatsIn = (s: GameState) => {
  const pool = onePool(s, 'runner');
  const { unseen } = centralBase(pool);
  return { unseen, marked: unseen * centralShare(pool, code => threatDamage(s, code, true) > 0) };
};

describe('the clock reads a per-hand chance of a threat (R-336)', () => {
  it('game 84: 3 unseen HQ cards, the draw and 2 click draws, by hand', () => {
    const s = game84();
    expect(hqKnown(s).unseen).toBe(3);
    expect(nextClicks(s)).toBe(3);
    const { unseen, marked } = threatsIn(s);
    expect(marked).toBeGreaterThan(0);
    const hand = handThreatOdds(s, true);
    expect(hand).toBeCloseTo(1 - noneByHand(unseen, marked, 3 + 1 + 2), 6);
    expect(hand).toBeCloseTo(HAND84, 3);
    // The deck share times a fixed 3.73 cards (the learned term it replaces) read 0.55 here
    expect(hand).toBeGreaterThan(Math.min(1, 3.7335573987851896 * damageThreat(s, true).share));
  });

  it('every HQ card known: only the draw is a chance', () => {
    // (HQ holds a second Measured Response: known, it is a certain hit, so the board's clock reads the kill)
    const s = game84();
    s.corp.knownToRunner = s.corp.hq.map(c => ({ id: c.instanceId, code: c.cardCode }));
    expect(hqKnown(s).unseen).toBe(0);
    const { unseen, marked } = threatsIn(s);
    expect(handThreatOdds(s, true)).toBeCloseTo(1 - noneByHand(unseen, marked, 1 + 2), 6);
    expect(handThreatOdds(s, true)).toBeLessThan(handThreatOdds(game84(), true));
  });

  it('game 96: 5 unseen HQ cards, the draw and 2 click draws read above the old deck-share term', () => {
    const s = game96();
    expect(hqKnown(s).unseen).toBe(5);
    expect(nextClicks(s)).toBe(3);
    const { unseen, marked } = threatsIn(s);
    const hand = handThreatOdds(s, true);
    expect(hand).toBeCloseTo(1 - noneByHand(unseen, marked, 5 + 1 + 2), 6);
    expect(hand).toBeGreaterThan(Math.min(1, 3.7335573987851896 * damageThreat(s, true).share) + 0.2);
  });

  it("on the Corp's turn the mandatory draw is done and no click draw is counted: HQ's unseen cards only", () => {
    const s = game84();
    s.activePlayer = 'corp';
    s.runnerLastTurnRuns = s.runsThisTurn;
    const { unseen, marked } = threatsIn(s);
    expect(handThreatOdds(s, true)).toBeCloseTo(1 - noneByHand(unseen, marked, 3), 6);
    expect(handThreatOdds(s, true)).toBeLessThan(handThreatOdds(game84(), true));
  });

  it('a known card on top of R&D is the draw: a threat makes it sure, another card makes it none', () => {
    const hit = game84();
    const at = hit.corp.rd.findIndex(c => c.cardCode === MR);
    expect(at).toBeGreaterThan(0);
    [hit.corp.rd[0], hit.corp.rd[at]] = [hit.corp.rd[at], hit.corp.rd[0]];
    hit.corp.rdKnownToRunner = [{ id: hit.corp.rd[0].instanceId, code: MR, lo: 0, hi: 0 }];
    expect(handThreatOdds(hit, true)).toBe(1);

    const miss = game84();
    const top = miss.corp.rd[0];
    expect(threatDamage(miss, top.cardCode, true)).toBe(0);
    miss.corp.rdKnownToRunner = [{ id: top.instanceId, code: top.cardCode, lo: 0, hi: 0 }];
    const { unseen, marked } = threatsIn(miss);
    expect(handThreatOdds(miss, true)).toBeCloseTo(1 - noneByHand(unseen, marked, 3 + 2), 6);
    expect(handThreatOdds(miss, true)).toBeLessThan(handThreatOdds(game84(), true));
  });

  it('the click draws come after the mandatory draw, from what R&D still holds', () => {
    // R&D down to 2 cards: the draw and 1 click draw (of the 2 the clicks allow)
    const two = game84();
    two.corp.rd = two.corp.rd.slice(0, 2);
    const t = threatsIn(two);
    expect(handThreatOdds(two, true)).toBeCloseTo(1 - noneByHand(t.unseen, t.marked, 3 + 1 + 1), 6);
  });

  it('no threat in the decklist: the clock reads 0, as before', () => {
    const s = newGame(5);
    const corp = [...s.corp.hq, ...s.corp.rd, ...s.corp.archives.faceDown, ...Object.values(s.corp.servers).flatMap(sv => [...sv.ice, ...sv.root])];
    for (const c of corp) if (threatDamage(s, c.cardCode, true) > 0) c.cardCode = HEDGE_FUND;
    expect(damageThreat(s, true).burst).toBe(0);
    expect(handThreatOdds(s, true)).toBe(0);
    expect(flatlineOdds(s, lifeGrip(s), true)).toBe(0);
  });
});
