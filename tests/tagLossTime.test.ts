/**
 * ai-tag-loss-time arm 0 (brief-tag-loss-time.md rev 2, phase 2; AI Coordinator's ruling 2026-11-16 19:44Z in
 * audit-fixes/tag-loss-time/results.md): the tag clock's per-turn loss (evaluate.ts tagLoss) prices no rig when no
 * resource could be the answer, and the number is the same as before. The Corp's basic action "[click], 2[credit]:
 * Trash 1 resource. Take this action only if the Runner is tagged" (Comprehensive Rules 5.2.6g) is what the clock
 * prices; nothing here changes what it models.
 *
 * Three cases, each with no rig value asked: the Runner has no resource; none is left past `skip` (plan.tagTrashNow's
 * resource trashed this turn); the Corp has under 2 credits. "Before" is the beta 8e28403 text of tagLoss, kept below
 * as the reference. Rig values are counted through a module mock of boardPlansWorth, which runnerRigValue calls once
 * with side 'runner' and nothing else does.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CardInstance, GameState, SideCode, cardDef, createCardInstance } from '../src/core';
import { newGame } from './helpers';
import { tuning } from '../src/ai/synergy';

// These pins read the flat punisher read (plan.tagUseWorth off); the priced read is pinned in tests/tagUseWorth.test.ts
const tagUseWorthWas = tuning.plan.tagUseWorth;
beforeAll(() => {
  tuning.plan.tagUseWorth = false;
});
afterAll(() => {
  tuning.plan.tagUseWorth = tagUseWorthWas;
});

const probe = { rig: 0 };
vi.mock('../src/ai/cardPlans', async importOriginal => {
  const orig = await importOriginal<typeof import('../src/ai/cardPlans')>();
  return { ...orig, boardPlansWorth: (s: GameState, side: SideCode) => (side === 'runner' && probe.rig++, orig.boardPlansWorth(s, side)) };
});
const { hqTrashCardsLoss, runnerRigValue, tagLossPerTurn, tagsWorth } = await import('../src/ai/evaluate');
const { centralShare, onePool } = await import('../src/ai/hiddenPool');
const { plan, pricing, withPricing, P } = await import('../src/ai/pricing');
const { K } = await import('../src/ai/params');
const { creditsLessCost } = await import('../src/ai/valueModel');
const { clickPrice } = await import('../src/ai/handValues');
const { cardSynergy } = await import('../src/ai/synergyTags');
const { trashedCardCost } = await import('../src/ai/subroutineCosts');

/**
 * tagLoss as on beta 8e28403 (before arm 0): the full rig and every copy priced whatever the answer. Its owners follow
 * tagLoss's since F114 + F110 (brief tag-clock-input rev 2, ruling 3): the trash's cost is the click's and the credits'
 * owners' price (part C, with N1's flat P(K.click) + 2 inside an open hold count), and a punisher is the view's (part P).
 */
function tagLossBefore(state: GameState, viewer: SideCode, skip: number): number {
  return withPricing({ pricingTagLoss: true }, () => {
    const corp = state.corp;
    const rig = runnerRigValue(state);
    const resources = state.runner.rig.resources.map(r => rig - runnerRigValue({ ...state, runner: { ...state.runner, rig: { ...state.runner.rig, resources: state.runner.rig.resources.filter(c => c !== r) } } }));
    const extra = (r: CardInstance) => (plan().hqTrashCost ? hqTrashCardsLoss(state, r) : 0);
    const nets = resources.map((v, i) => v - extra(state.runner.rig.resources[i])).sort((a, b) => b - a);
    const cost = pricing().countingHold ? P(K.click) + 2 : clickPrice(state, 'corp', viewer) + creditsLessCost(state, 'corp', viewer, 2);
    const trash = Math.max(0, nets[skip] ?? 0) - (corp.credits >= 2 ? cost : Infinity);
    const flagged = (c: CardInstance) => cardSynergy(cardDef(c)).when?.includes('ifTagged') ?? false;
    // R-388: a damage tag use the damage clock carries (Orbital Superiority, Hypoxia, End of the Line) is not a punisher
    const damageClock = (c: CardInstance) => ['30068', '33101', '33125'].includes(c.cardCode);
    const punishes = (c: CardInstance) => flagged(c) && !damageClock(c) && (viewer === 'runner' || cardDef(c).type_code === 'operation');
    let held: number;
    if (viewer === 'corp') held = corp.hq.some(punishes) ? 1 : 0;
    else {
      const share = centralShare(onePool(state, 'runner'), code => punishes({ instanceId: '', cardCode: code } as CardInstance));
      held = 1 - (1 - share) ** corp.hq.length;
    }
    return Math.max(trash, 0) + held * trashedCardCost(state) + (punishes(corp.identity) ? 1 : 0);
  });
}

/** A tagged Runner with a rig worth pricing (Carnivore Console, Pennyshaver Console, Cleaver) and the given resources. */
function board(resources: string[], corpCredits: number): GameState {
  const s = newGame();
  s.runner.tags = 1;
  s.runner.credits = 6;
  s.corp.credits = corpCredits;
  s.runner.rig.hardware = [createCardInstance(s, '30003'), createCardInstance(s, '30014')];
  s.runner.rig.programs = [createCardInstance(s, '30006')];
  s.runner.rig.resources = resources.map(code => createCardInstance(s, code)); // 30009 Cookbook, 30018 Red Team, 30027 Telework Contract
  return s;
}

/** The new per-turn loss, the rig values it asked, and the old number on a copy of the same board. */
function measure(s: GameState, viewer: SideCode, skip: number) {
  const before = tagLossBefore(structuredClone(s), viewer, skip);
  probe.rig = 0;
  const now = tagLossPerTurn(s, viewer, skip);
  return { now, before, rig: probe.rig };
}

describe('arm 0: the tag clock prices no rig when no resource could be the answer (same loss per turn)', () => {
  for (const viewer of ['corp', 'runner'] as const) {
    it(`no resource: no rig value asked (${viewer}'s view)`, () => {
      const r = measure(board([], 10), viewer, 0);
      expect(r.rig).toBe(0);
      expect(r.now).toBe(r.before);
    });

    it(`one resource and skip 1 (the Corp trashes it this turn): no rig value asked (${viewer}'s view)`, () => {
      const r = measure(board(['30009'], 10), viewer, 1);
      expect(r.rig).toBe(0);
      expect(r.now).toBe(r.before);
    });

    it(`the Corp under the 2 credits the trash costs: no rig value asked (${viewer}'s view)`, () => {
      for (const credits of [0, 1]) {
        const r = measure(board(['30009', '30018', '30027'], credits), viewer, 0);
        expect(r.rig).toBe(0);
        expect(r.now).toBe(r.before);
      }
    });

    it(`otherwise a resource is priced by its own term, no rig value asked on this board (ai-tag-loss-bp; ${viewer}'s view)`, () => {
      // Since ai-tag-loss-bp the clock prices each resource by its own term plus its share of the plans (none here), not
      // the whole rig again; the left-out cross term on this board is Carnivore's term moving with Cookbook (about 0.09
      // (0.02 before F108, when the tagged rate shrank Carnivore's term))
      for (const [resources, skip] of [[['30009'], 0], [['30009', '30018'], 1], [['30009', '30018', '30027'], 0]] as const) {
        const r = measure(board([...resources], 2), viewer, skip);
        expect(r.rig).toBe(0);
        expect(Math.abs(r.now - r.before)).toBeLessThan(0.1);
        expect(Number.isFinite(r.now)).toBe(true);
      }
    });
  }

  it('through tagsWorth on the Corp\'s turn (plan.tagTrashNow skips the resource it trashes now): one resource, no rig value', () => {
    const s = board(['30009'], 10);
    s.corp.clicks = 3;
    probe.rig = 0;
    const worth = tagsWorth(s, 'corp');
    expect(probe.rig).toBe(0);
    expect(Number.isFinite(worth)).toBe(true);
  });
});
