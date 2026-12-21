import { describe, expect, it } from 'vitest';
import { applyPlanOff } from '../src/ai/synergy';
import '../src/ai';

describe('the asset line deleted', () => {

  it('plan.corpDebts.assetCover is a deleted switch: PLAN_OFF naming it throws', () => {
    expect(() => applyPlanOff('corpDebts.assetCover')).toThrow(/deleted/);
  });
});
