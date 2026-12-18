import { describe, expect, it } from 'vitest';
import { DELETED, DELETED_ON, DELETED_PARTS, FOLDED, applyPlanOff, planWith, tuning } from '../src/ai/synergy';

/**
 * Audit Step 3 group C (spec-step3-deletions.md): an off switch deleted with the paths only it reached throws when a
 * PLAN_OFF or planWith names it, as a folded name does, so an old batch command can't silently test nothing.
 */
describe('deleted plan switches', () => {
  it('are gone from the plan and from the folded list', () => {
    for (const name of DELETED) {
      expect(name in tuning.plan, name).toBe(false);
      expect(FOLDED.includes(name), name).toBe(false);
    }
  });

  it('throw when named, on or off', () => {
    for (const name of DELETED) {
      expect(() => planWith(tuning.plan, [name])).toThrow(/deleted \(audit Step 3/);
      expect(() => planWith(tuning.plan, [`+${name}`])).toThrow(/deleted \(audit Step 3/);
    }
  });
});

/**
 * Switch cleanup 2026-12-15 (netrunner-ai/cleanup-1215/brief.md): the eleven Corp switches folded in, tollStops and the
 * five rezPlacement parts deleted with their on paths throw in PLAN_OFF, so a batch command written before the cleanup
 * can't silently test nothing. rezPlacement keeps upgradeWorth and rootReads.
 */
describe('the 2026-12-15 switch cleanup', () => {
  const folded = ['hqExposure', 'supportSlot', 'supportPickable', 'linePlacers', 'supportMoneyYield', 'assetRootOpen', 'iceCounters', 'archivesFound', 'rootTrades', 'hqSlotDensity', 'orderPriced'];
  const deleted = ['tollStops'];
  const parts = ['assetRisk', 'upgradeJoins', 'rezThenUse', 'coverWorth', 'runnerPlace'];

  it('lists each name once, gone from the plan', () => {
    for (const name of folded) expect(FOLDED.filter(n => n === name), name).toHaveLength(1);
    for (const name of deleted) expect(DELETED_ON.filter(n => n === name), name).toHaveLength(1);
    for (const name of [...folded, ...deleted]) expect(name in tuning.plan, name).toBe(false);
    for (const part of parts) expect(DELETED_PARTS.filter(n => n === `rezPlacement.${part}`), part).toHaveLength(1);
    expect(Object.keys(tuning.plan.rezPlacement).sort()).toEqual(['rootReads', 'upgradeWorth']);
  });

  it('throws in PLAN_OFF, plain, per side and by part', () => {
    const was = tuning.plan;
    try {
      for (const name of folded) {
        expect(() => applyPlanOff(name)).toThrow(/was folded into the code/);
        expect(() => applyPlanOff(`corp:${name}`)).toThrow(/was folded into the code/);
      }
      for (const name of deleted) {
        expect(() => applyPlanOff(name)).toThrow(/its off path is what is left/);
        expect(() => applyPlanOff(`corp:${name}`)).toThrow(/its off path is what is left/);
      }
      for (const part of parts) {
        expect(() => applyPlanOff(`rezPlacement.${part}`)).toThrow(/was deleted with its code/);
        expect(() => applyPlanOff(`corp:rezPlacement.${part}`)).toThrow(/was deleted with its code/);
      }
      expect(() => applyPlanOff('corp:rezPlacement.upgradeWorth,corp:rezPlacement.rootReads')).not.toThrow();
    } finally {
      tuning.plan = was;
    }
  });
});
