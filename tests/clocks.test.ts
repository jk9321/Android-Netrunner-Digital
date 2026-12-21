import { describe, expect, it } from 'vitest';
import { damageThreat, damageWorth, flatlineOdds } from '../src/ai/effectValues';
import { tagsWorth } from '../src/ai/evaluate';
import { tagCost } from '../src/ai/subroutineCosts';
import { cardRate, flatlineWorth } from '../src/ai/valueModel';
import { createCardInstance, GameState } from '../src/core';
import { abilityUsedKey } from '../src/core/engine/actions/ability';
import { newGame, startRunnerTurn } from './helpers';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';

describe('the damage clock (Jeff, 2026-10-28; plan.damageClock)', () => {
  it('reads the Corp’s biggest hit and its share of damage cards from the decklist', () => {
    const { burst, share } = damageThreat(newGame());
    expect(burst).toBeGreaterThan(0);
    expect(share).toBeGreaterThan(0);
    expect(share).toBeLessThan(1);
  });

  it('flatline odds rise as the grip falls toward the Corp’s biggest hit', () => {
    const s = newGame();
    const odds = [0, 1, 2, 3, 4, 5, 6].map(g => flatlineOdds(s, g));
    for (let g = 1; g < odds.length; g++) expect(odds[g]).toBeLessThan(odds[g - 1]);
  });

  it('a card lost is worth more the closer the grip is to a flatline (rule 10.4.4: flatlined on damage beyond the grip)', () => {
    let s = newGame();
    s.runner.grip = s.runner.grip.slice(0, 5);
    const roomy = damageWorth(s, 1);
    // 4 cards, a card above the Corp's biggest hit of 4 (5 and 3 cards sit either side of the clock's middle: as close as 5)
    s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
    s.runner.grip = s.runner.grip.slice(0, 4);
    expect(damageWorth(s, 1)).toBeGreaterThan(roomy);
    expect(roomy).toBeGreaterThan(cardRate(s, 'runner', 'now'));
    s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
    s.runner.grip = s.runner.grip.slice(0, 1);
    expect(damageWorth(s, 2)).toBe(flatlineWorth(s));
  });

  it('cards over the hand limit are no life against damage: they are discarded first', () => {
    const s = newGame();
    s.runner.grip = [...s.runner.grip.slice(0, 5), ...s.runner.stack.slice(0, 3)];
    expect(damageWorth(s, 1)).toBeCloseTo(cardRate(s, 'runner', 'now'));
  });

  it('no damage in the Corp’s deck: no clock', () => {
    const s = newGame();
    const palisade = createCardInstance(s, '30072');
    s.corp.rd = s.corp.rd.map(() => ({ ...palisade }));
    s.corp.hq = [];
    for (const server of Object.values(s.corp.servers)) server.ice = server.root = [];
    // Unique key: the threat cache is by game, Archives and score areas
    s.id = 'no-damage';
    expect(flatlineOdds(s, 0)).toBe(0);
  });
});

describe('the tag clock (Jeff, 2026-10-28; plan.tagClock)', () => {
  it('no tags, no worth; never more than clearing them', () => {
    const s = newGame();
    expect(tagsWorth(s, 'runner')).toBe(0);
    s.runner.tags = 2;
    expect(tagsWorth(s, 'runner')).toBeLessThanOrEqual(2 * (P(K.click) + 2));
  });

  it('a tag costs more with a resource worth trashing in play', () => {
    let s = newGame();
    s.runner.tags = 1;
    s.corp.credits = 10;
    const bare = tagsWorth(s, 'runner');
    s = structuredClone(s); // asked boards are frozen (askedFreeze): edit a copy
    s.runner.rig.resources = [createCardInstance(s, '35011')]; // Rent Rioters
    s.runner.rig.resources.push(createCardInstance(s, '30034')); // Verbal Plasticity
    expect(tagsWorth(s, 'runner')).toBeGreaterThanOrEqual(bare);
  });

  it('the cost of taking a tag is what one more tag adds', () => {
    const s = newGame();
    expect(tagCost(s)).toBeCloseTo(tagsWorth(s, 'runner', 1));
  });
});

describe('tags on Vic (Jeff, 2026-10-30; plan.vicTags)', () => {
  const VIC = '36009';
  function vicGame(): GameState {
    const s = newGame();
    startRunnerTurn(s);
    s.runner.identity = createCardInstance(s, VIC);
    s.runner.credits = 5;
    s.corp.credits = 10;
    s.runner.rig.resources = [createCardInstance(s, '35011'), createCardInstance(s, '30034')]; // worth trashing
    return s;
  }

  it('the first tag is cheap while her ability is unused, the second dearer, the third as usual', () => {
    const s = vicGame();
    const one = tagsWorth(s, 'runner', 1);
    const two = tagsWorth(s, 'runner', 2) - one;
    const three = tagsWorth(s, 'runner', 3) - one - two;
    expect(one).toBeLessThan(P(K.click) + 1);
    expect(two).toBeGreaterThan(one);
    expect(three).toBeGreaterThanOrEqual(two);
    expect(tagsWorth(s, 'runner', 3)).toBeLessThanOrEqual(3 * (P(K.click) + 2));
  });

  it('dearer once she has used her ability this turn, or with no click left', () => {
    let s = vicGame();
    const fresh = tagsWorth(s, 'runner', 1);
    s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
    s.turnFlags[abilityUsedKey(s.runner.identity.instanceId, 0)] = 1;
    expect(tagsWorth(s, 'runner', 1)).toBeGreaterThan(fresh);
    const t = vicGame();
    t.runner.clicks = 0;
    expect(tagsWorth(t, 'runner', 1)).toBeGreaterThan(fresh);
  });

  it('cheaper than for any other Runner', () => {
    let s = vicGame();
    const vic = tagsWorth(s, 'runner', 2);
    s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
    s.runner.identity = createCardInstance(s, '30010');
    expect(vic).toBeLessThan(tagsWorth(s, 'runner', 2));
  });
});
