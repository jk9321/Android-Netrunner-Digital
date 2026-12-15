import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef, getLegalActions } from '../src/core';
import { asSide } from '../src/ai/pricing';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { inDecision } from '../src/ai/handValues';
import { iceRedirect } from '../src/ai/corp/placement';
import { runnerBudget, serverHold } from '../src/ai/corp/hold';
import { lineFloor, rezMoney, stakedServers } from '../src/ai/corp/rezMoney';
import { corpPools, rdAgendaOdds, stake } from '../src/ai/corp/pools';
import { place } from '../src/ai/corp/placement';
import { HeldLine } from '../src/ai/corp/lines';

/**
 * Step 4 Stage A (spec-step4-corp-core.md 1.4 to 1.8): the four owners in src/ai/corp/ against the rules they read. The
 * Stage A identity tests against frozen copies of the deleted counts are gone (Stage B6, review N11): they pinned the
 * owners to the old counts, the bugs Stage D fixes included (bioroid clicks, encounter tolls).
 *  - Rez on approach: the Corp may rez the approached ice in the approach-ice window (rules 6.4.3, 6.9.2b); unrezzed ice
 *    is passed (6.9.2c); a bypassed ice's subroutines never resolve (6.5.8a).
 *  - Install cost: 1 credit for each ice already protecting the server (8.5.11a).
 *  - Remote roots: one agenda or asset (3.3.1), any number of upgrades (3.6.2).
 *  - Hidden information (10.2.2a): none of them reads R&D's order or the Runner's grip.
 */
const read = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const inCorp = <T>(s: GameState, f: () => T): T => asSide('corp', () => inDecision(s, 'corp', () => f()));
/** The same board with R&D's order reversed and the grip's cards replaced: what the Corp cannot see (10.2.2a). */
const blind = (s: GameState): GameState => {
  const t = structuredClone(s);
  t.corp.rd.reverse();
  t.runner.grip = t.runner.grip.map(c => ({ ...c, cardCode: '30030' }));
  return t;
};

describe('serverHold: what holds a server (corp/hold.ts)', () => {
  const s = read('ice-redirect-1001-t10.json');

  it('margin is need less budget; a server that holds gives no entries, a bare one gives an entry a click', () => {
    for (const v of Object.values(s.corp.servers)) {
      const h = inCorp(s, () => serverHold(s, v.id, { when: 'runnerTurn', corpCredits: s.corp.credits }));
      expect(h.margin).toBe(h.need - h.budget);
      expect(h.budget).toBe(inCorp(s, () => runnerBudget(s)));
      if (h.holds) {
        expect(h.margin).toBeGreaterThan(0);
        expect(h.entries).toBe(0);
        expect(h.rez?.every(id => v.ice.some(c => c.instanceId === id && !c.isRezzed))).toBe(true);
      } else expect(h.rez).toBeNull();
      // No ice: nothing to rez, nothing to pay; the Runner gets in on every click it runs
      if (v.ice.length === 0) expect(h).toMatchObject({ holds: false, need: 0, entries: s.runner.maxClicks });
    }
  });

  it('reads no R&D order and no grip (10.2.2a)', () => {
    const t = blind(s);
    for (const v of Object.values(s.corp.servers)) expect(inCorp(t, () => serverHold(t, v.id, { when: 'runnerTurn' }))).toEqual(inCorp(s, () => serverHold(s, v.id, { when: 'runnerTurn' })));
  });
});

describe('rezMoney: money kept for rezzing (corp/rezMoney.ts)', () => {
  const s = read('ice-redirect-1001-t10.json');

  it("lineFloor is byServer's sum for every agenda a line could take out of the pools (the counted line's floor)", () => {
    const ids = ['', ...s.corp.hq.filter(c => cardDef(c).type_code === 'agenda').map(c => c.instanceId), ...Object.values(s.corp.servers).flatMap(v => v.root.map(c => c.instanceId))];
    for (const id of ids) {
      const sum = Object.values(inCorp(s, () => rezMoney(s, { without: [id] })).byServer).reduce((a, b) => a + b, 0);
      expect(inCorp(s, () => lineFloor(s, id))).toBe(sum);
    }
  });

  it('R&D is always staked, HQ while it holds an agenda, a remote while its root holds one', () => {
    const staked = stakedServers(s);
    expect(staked[0]).toBe('rd');
    expect(staked.includes('hq')).toBe(s.corp.hq.some(c => cardDef(c).type_code === 'agenda'));
    for (const v of Object.values(s.corp.servers).filter(x => x.isRemote)) expect(staked.includes(v.id)).toBe(v.root.some(c => cardDef(c).type_code === 'agenda'));
  });

  it('keep is the sum against a rich Runner and no more than the sum against a poor one', () => {
    const money = inCorp(s, () => rezMoney(s));
    const sum = Object.values(money.byServer).reduce((a, b) => a + b, 0);
    expect(money.keep).toBeLessThanOrEqual(sum);
    const rich = structuredClone(s);
    rich.runner.credits = 99;
    const r = inCorp(rich, () => rezMoney(rich));
    expect(r.keep).toBe(Object.values(r.byServer).reduce((a, b) => a + b, 0));
    // One click: one run, so keep is the costliest single staked server
    const slow = structuredClone(rich);
    slow.runner.maxClicks = 1;
    const one = inCorp(slow, () => rezMoney(slow));
    expect(one.keep).toBe(Math.max(0, ...Object.values(one.byServer)));
  });

  it('reads no R&D order and no grip (10.2.2a)', () => {
    expect(inCorp(blind(s), () => rezMoney(blind(s)))).toEqual(inCorp(s, () => rezMoney(s)));
  });
});

describe('corpPools and stake: the Corp pool (corp/pools.ts)', () => {
  it("HQ by the Corp's own hand, R&D by its list less what it has seen, and neither by what it can't see (10.2.2a)", () => {
    const s = read('ice-redirect-1001-t10.json');
    const pools = inCorp(s, () => corpPools(s));
    const hand = s.corp.hq.filter(c => cardDef(c).type_code === 'agenda');
    expect(pools.hq).toBe(hand.length);
    expect(pools.hqPoints).toBe(hand.reduce((n, c) => n + (cardDef(c).agenda_points ?? 0), 0));
    expect({ odds: pools.rdOdds, points: pools.rdPoints }).toEqual(inCorp(s, () => rdAgendaOdds(s)));
    expect(inCorp(blind(s), () => corpPools(blind(s)))).toEqual(pools);
    for (const id of ['hq', 'rd', 'archives']) expect(inCorp(blind(s), () => stake(blind(s), id))).toEqual(inCorp(s, () => stake(s, id)));
  });

  it("a steal that wins (1.7.2a) is still priced as its points in Stage A (the game-end reader is Stage D5's)", () => {
    const s = read('ice-redirect-1001-t10.json');
    const t = structuredClone(s);
    t.runner.score = 6;
    expect(inCorp(t, () => stake(t, 'hq').points)).toBe(inCorp(t, () => stake(t, 'hq', { accesses: 1 }).points));
    expect(Number.isFinite(inCorp(t, () => stake(t, 'hq').loss))).toBe(true);
  });
});

describe('place: where a card goes, today rules in today order (corp/placement.ts)', () => {
  const installs = (s: GameState, id: string) => getLegalActions(s, 'corp').filter(a => a.type === 'INSTALL_CARD' && (a as { cardInstanceId?: string }).cardInstanceId === id) as (GameAction & { targetServerId?: string; asNewRemote?: boolean })[];

  it('ice redirect (plan.iceOffers off): Whitespace for remote-4 or a new remote goes to the scoring remote, outermost (8.5.11a)', () => {
    const s = read('ice-redirect-1001-t10.json');
    const card = s.corp.hq.find(c => c.instanceId === 'inst-29')!;
    const was = tuning.plan;
    try {
      applyPlanOff('iceOffers');
      for (const from of installs(s, 'inst-29').filter(a => a.targetServerId === 'remote-4' || a.asNewRemote)) {
        const p = inCorp(s, () => place(s, card, { from, held: null }));
        expect(p[0]).toMatchObject({ server: 'remote-1', reason: 'iceRedirect' });
        expect(inCorp(s, () => iceRedirect(s, from))).toMatchObject({ targetServerId: p[0].server });
      }
    } finally {
      tuning.plan = was;
    }
  });

  it('plan.iceOffers (F279): the redirect is retired, so place never gives it', () => {
    const s = read('ice-redirect-1001-t10.json');
    const card = s.corp.hq.find(c => c.instanceId === 'inst-29')!;
    for (const from of installs(s, 'inst-29')) expect(inCorp(s, () => place(s, card, { from, held: null }))[0]?.reason).not.toBe('iceRedirect');
  });

  it('central ice stays where the pick put it', () => {
    const s = read('ice-redirect-1001-t10.json');
    const card = s.corp.hq.find(c => c.instanceId === 'inst-29')!;
    const hq = installs(s, 'inst-29').find(a => a.targetServerId === 'hq')!;
    expect(inCorp(s, () => place(s, card, { from: hq, held: null }))[0]).toMatchObject({ server: 'hq', reason: 'pick' });
  });

  it("asset partner: Clearinghouse for a new remote goes to the iced remote with an open root (play test G2 #177; 3.3.1)", () => {
    const s = read('asset-partner-pt2-g2-177.json');
    const card = s.corp.hq.find(c => cardDef(c).title === 'Clearinghouse')!;
    const from = installs(s, card.instanceId).find(a => a.asNewRemote)!;
    expect(inCorp(s, () => place(s, card, { from, held: null }))[0]).toMatchObject({ server: 'remote-1' });
  });

  it("a held asset line's next step installs this card: the asset goes where its iced remote waits (deal 1921 #18; 3.3.1)", () => {
    // Recorded (scripts/stage-a/fixtures.ts): the Corp holds an asset line for Otto Campaign whose ice went into a new
    // remote (remote-4) last click; the ranking proposes Otto into a new remote, and scoreInTwoPick plays the line's step
    // instead, Otto into remote-4's empty root (one asset or agenda per remote root: 3.3.1). place once returned none here.
    const r = read('stage-a-held-asset-1921-18.json') as unknown as { state: GameState; held: HeldLine; played: GameAction };
    const s = r.state;
    const card = s.corp.hq.find(c => c.instanceId === 'inst-24')!;
    expect(cardDef(card).title).toBe('Otto Campaign');
    expect(r.held.line.kind).toBe('asset');
    const from = installs(s, card.instanceId).find(a => a.asNewRemote)!;
    expect(from).toBeDefined();
    const p = inCorp(s, () => place(s, card, { from, held: r.held }));
    expect(p[0]).toMatchObject({ server: 'remote-4', reason: 'assetCover' });
    expect(r.played).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: 'inst-24', targetServerId: 'remote-4' });
  });

  it('is empty for an action that is not an install of the card from HQ', () => {
    const s = read('ice-redirect-1001-t10.json');
    const card = s.corp.hq.find(c => c.instanceId === 'inst-29')!;
    expect(place(s, card, { from: { type: 'GAIN_CREDIT', player: 'corp' } as GameAction, held: null })).toEqual([]);
  });

  it('reads no R&D order and no grip (10.2.2a)', () => {
    const s = read('ice-redirect-1001-t10.json');
    const card = s.corp.hq.find(c => c.instanceId === 'inst-29')!;
    const from = installs(s, 'inst-29').find(a => a.asNewRemote)!;
    const t = blind(s);
    expect(inCorp(t, () => place(t, card, { from, held: null }))).toEqual(inCorp(s, () => place(s, card, { from, held: null })));
  });
});
