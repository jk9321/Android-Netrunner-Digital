import { describe, expect, it } from 'vitest';
import { HeuristicCorpAI, HeuristicRunnerAI, createAgent } from '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { applyPlanOff, tuning } from '../src/ai/synergy';

// plan.simpleCorp: the Corp agent is the clean-sheet SimpleCorpAI (rules propose the top 3, the look-ahead picks); off,
// the old HeuristicCorpAI. The games themselves are tests/aiGames.part*.test.ts (playAIGame's default agents).
describe('the Corp agent switch (plan.simpleCorp)', () => {
  it('is SimpleCorpAI by default and HeuristicCorpAI with the switch off; the Runner is unchanged', () => {
    expect(createAgent('corp')).toBeInstanceOf(SimpleCorpAI);
    expect(createAgent('runner')).toBeInstanceOf(HeuristicRunnerAI);
    const saved = tuning.plan;
    try {
      applyPlanOff('simpleCorp');
      expect(createAgent('corp')).toBeInstanceOf(HeuristicCorpAI);
      expect(createAgent('runner')).toBeInstanceOf(HeuristicRunnerAI);
    } finally {
      tuning.plan = saved;
    }
  });
});
