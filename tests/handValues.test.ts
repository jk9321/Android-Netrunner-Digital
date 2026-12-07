import { describe, expect, it } from 'vitest';
import '../src/ai';
import { clickPrice, clickWorth, heldWorth, inDecision, ownHandValue, playedWorth } from '../src/ai/handValues';
import { createCardInstance } from '../src/core/engine/gameState';
import { cardDef } from '../src/core';

import { installIceForTest, newGame } from './helpers';
import { P } from '../src/ai/pricing';
import { K } from '../src/ai/params';

describe('cards in hand by what they do (Jeff, 2026-10-28; plan.handByCard)', () => {
  it('a card in hand holds part of its played worth, so playing a good card gains the rest', () => {
    let s = newGame();
    s.runner.credits = 10;
    const verbal = createCardInstance(s, '30034'); // Verbal Plasticity
    const played = playedWorth(s, verbal);
    expect(played).toBeGreaterThan(0);
    expect(heldWorth(s, verbal, 'runner')).toBeCloseTo(P(K.soonNow) * played);
    // Can't afford it yet: worth less while it waits (its played worth too is priced at 0 credits: the cards it draws
    // are worth less to a Runner who can't pay for them, plan.drawWorthCredits)
    s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
    s.runner.credits = 0;
    expect(heldWorth(s, verbal, 'runner')).toBeCloseTo(Math.max(P(K.handFloor), P(K.soonLater) * playedWorth(s, verbal)));
  });

  it('a card not worth playing is still worth the floor (a card to discard to damage or the limit)', () => {
    const s = newGame();
    const conduit = createCardInstance(s, '30024');
    s.runner.credits = 0;
    expect(heldWorth(s, conduit, 'runner')).toBeGreaterThanOrEqual(P(K.handFloor));
  });

  it('a card drawn in a look-ahead is worth the deck average, not what it is', () => {
    const root = newGame();
    inDecision(root, 'runner', () => {
      let s = root;
      const known = ownHandValue(s, 'runner');
      s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
      const drawn = s.runner.stack.shift()!;
      s.runner.grip.push(drawn);
      const withDraw = ownHandValue(s, 'runner');
      // Swap the drawn card for any other deck card: same worth, since it's unseen
      const other = structuredClone(s);
      const swap = other.runner.stack.findIndex(c => c.cardCode !== drawn.cardCode);
      [other.runner.grip[other.runner.grip.length - 1], other.runner.stack[swap]] = [other.runner.stack[swap], other.runner.grip[other.runner.grip.length - 1]];
      other.runner.grip[other.runner.grip.length - 1].instanceId = drawn.instanceId + '-x';
      expect(withDraw).toBeGreaterThan(known);
      expect(ownHandValue(other, 'runner')).toBeCloseTo(withDraw, 1);
    });
  });

  it('only the best cards up to the hand limit count; one over is a small filter', () => {
    let s = newGame();
    s.corp.hq = s.corp.hq.slice(0, s.corp.handSizeLimit);
    const full = inDecision(s, 'corp', () => ownHandValue(s, 'corp'));
    // Two more copies of an operation held at the floor (Public Trail, the Runner untagged), as weak as the weakest card
    // the hand prices: only the first adds the filter. (Not the weakest card by heldWorth: the money operation moneyReach
    // prices sits at the floor in the hand, below it. Nor an agenda or an ice: an agenda in HQ moves where the order
    // installs ice, and with it the price of the hand's ice.)
    const worst = s.corp.rd.find(c => cardDef(c).type_code === 'operation' && heldWorth(s, c, 'corp') === P(K.handFloor))!;
    expect(heldWorth(s, worst, 'corp')).toBe(P(K.handFloor));
    s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
    s.corp.hq.push({ ...worst, instanceId: 'w1' }, { ...worst, instanceId: 'w2' });
    const more = s;
    // The 0.3 filter, and the two added copies' small change to the Corp's damage pool (damageThreat's key counts the
    // Corp's cards since ai-runner-unknowns; before, the copies were served the 5-card hand's cached threat)
    expect(inDecision(more, 'corp', () => ownHandValue(more, 'corp')) - full).toBeCloseTo(0.3, 1);
  });
});

describe('a click priced by the best play in hand (Jeff, 2026-10-28; plan.clickByPlay)', () => {
  it('is never worth less than a credit, even with nothing to play', () => {
    const s = newGame();
    s.runner.grip = [];
    s.runner.stack = [];
    expect(clickWorth(s, 'runner')).toBeGreaterThanOrEqual(1);
  });

  it('a strong card in hand raises it, by what playing it now adds over holding it', () => {
    let s = newGame();
    s.runner.credits = 10;
    s.runner.grip = [];
    s.runner.stack = [];
    installIceForTest(s, '35041', 'hq'); // a rezzed sentry for Carmen to break
    const bare = clickWorth(s, 'runner');
    s = structuredClone(s); // asked boards are frozen (F3 askedFreeze): edit a copy
    const carmen = createCardInstance(s, '30015');
    s.runner.grip = [carmen];
    s.runner.clicks = 1;
    expect(clickWorth(s, 'runner')).toBeGreaterThan(bare);
    expect(clickWorth(s, 'runner')).toBeCloseTo(Math.min(3, Math.max(1, (1 - P(K.soonNow)) * (playedWorth(s, carmen) + P(K.click)))));
  });

  it('is capped at 3 credits and only used for the side’s own clicks', () => {
    const s = newGame();
    s.runner.credits = 50;
    expect(clickWorth(s, 'runner')).toBeLessThanOrEqual(3);
    expect(clickPrice(s, 'corp', 'runner')).toBe(P(K.click));
    // plan.clickByPlay (folded 2026-12-03): the Corp prices its own clicks at the flat rate
    expect(clickPrice(s, 'corp', 'corp')).toBe(P(K.click));
  });
});

describe('discards by model worth (Jeff, 2026-10-28; plan.keepByModel)', () => {
  it('keeps the card worth more once played, not by its type', async () => {
    const { keepValue } = await import('../src/ai/evaluate');
    const s = newGame();
    s.runner.credits = 10;
    const marjanah = createCardInstance(s, '30016');
    const leech = createCardInstance(s, '30008');
    expect(keepValue(s, marjanah)).toBeCloseTo(Math.max(P(K.handFloor), playedWorth(s, marjanah) + P(K.click)));
    expect(keepValue(s, marjanah)).toBeGreaterThan(keepValue(s, leech));
    expect(keepValue(s, leech)).toBeGreaterThanOrEqual(P(K.handFloor));
  });
});
