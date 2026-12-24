import { describe, expect, it } from 'vitest';
import { clickPrice, clickWorth, drawnWorth, heldWorth, inDecision, ownHandValue, playedWorth } from '../src/ai/handValues';
import { createCardInstance } from '../src/core/engine/gameState';

import { installIceForTest, installProgramForTest, newGame } from './helpers';
import { P, plan, withParams, withPricing } from '../src/ai/pricing';
import { K, makeTable, PLAY_TABLES, tableValues } from '../src/ai/params';
import { corpBoardValue, corpCardValue, evaluate, handAndClicks, keepValue, rigCardLost, runnerRigValue, sideStrength } from '../src/ai/evaluate';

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

  it('corpHand scales HQ on the board a look-ahead ends on: not one card, a draw, a prompt\'s read of the hand or the Runner\'s grip', () => {
    const read = (corpHand: number) => {
      const s = newGame();
      const leaf = (side: 'corp' | 'runner') => inDecision(s, side, () => withPricing({ leaves: [{ side, plan: plan() }] }, () => handAndClicks(s, side, side)));
      const clicks = s.corp.clicks * P(K.click);
      return withParams(makeTable({ ...tableValues(PLAY_TABLES.corp), corpHand }), () => ({
        hq: leaf('corp') - clicks,
        grip: leaf('runner'),
        rest: inDecision(s, 'corp', () => [ownHandValue(s, 'corp'), handAndClicks(s, 'corp', 'corp'), ...s.corp.hq.flatMap(c => [heldWorth(s, c, 'corp'), drawnWorth(s, c, s.corp.credits), playedWorth(s, c), keepValue(s, c)])]),
      }));
    };
    const full = read(1), half = read(0.5);
    expect(full.hq).toBeCloseTo(full.rest[0], 9);
    expect(half.hq).toBeCloseTo(full.hq / 2, 9);
    expect(half.grip).toBe(full.grip);
    expect(half.rest).toEqual(full.rest);
  });

  it('corpBoard and corpRig scale the board and the rig where a Corp look-ahead ends, and no other read of them', () => {
    const read = (corpBoard: number, corpRig: number) => {
      const s = newGame();
      installIceForTest(s, '30039', 'remote1', true);
      s.corp.servers.remote1.root.push({ ...createCardInstance(s, '30037'), isRezzed: true, faceUp: true });
      s.runner.rig.resources.push({ ...createCardInstance(s, '30027'), faceUp: true });
      installProgramForTest(s, '30016');
      const leaf = <T>(side: 'corp' | 'runner', f: () => T) => inDecision(s, side, () => withPricing({ leaves: [{ side, plan: plan() }] }, f));
      const asset = s.corp.servers.remote1.root[0], card = s.runner.rig.resources[0];
      return withParams(makeTable({ ...tableValues(PLAY_TABLES.corp), corpBoard, corpRig }), () => ({
        corp: leaf('corp', () => sideStrength(s, 'corp', 'corp')),
        runner: leaf('corp', () => sideStrength(s, 'runner', 'corp')),
        board: leaf('corp', () => corpBoardValue(s, 'corp')),
        rig: leaf('corp', () => runnerRigValue(s, 'corp')),
        rest: [
          ...leaf('corp', () => [corpBoardValue(s, 'corp'), corpCardValue(asset, s, 'corp'), rigCardLost(s, [card]), runnerRigValue(s, 'corp')]),
          leaf('runner', () => evaluate(s, 'runner')),
          inDecision(s, 'corp', () => evaluate(s, 'corp')),
        ],
      }));
    };
    const full = read(1, 1), half = read(0.5, 0.5);
    expect(full.board).toBeGreaterThan(0);
    expect(full.rig).toBeGreaterThan(0);
    expect(full.corp - half.corp).toBeCloseTo(full.board / 2, 9);
    expect(full.runner - half.runner).toBeCloseTo(full.rig / 2, 9);
    expect(half.rest).toEqual(full.rest);
  });

  it('only the best cards up to the hand limit count; one over is a small filter', () => {
    let s = newGame();
    s.corp.hq = s.corp.hq.slice(0, s.corp.handSizeLimit);
    const full = inDecision(s, 'corp', () => ownHandValue(s, 'corp'));
    // Two more copies of the weakest card: only the first adds the filter
    const worst = [...s.corp.hq].sort((a, b) => heldWorth(s, a, 'corp') - heldWorth(s, b, 'corp'))[0];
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
    const s = newGame();
    s.runner.credits = 10;
    const marjanah = createCardInstance(s, '30016');
    const leech = createCardInstance(s, '30008');
    expect(keepValue(s, marjanah)).toBeCloseTo(Math.max(P(K.handFloor), playedWorth(s, marjanah) + P(K.click)));
    expect(keepValue(s, marjanah)).toBeGreaterThan(keepValue(s, leech));
    expect(keepValue(s, leech)).toBeGreaterThanOrEqual(P(K.handFloor));
  });
});
