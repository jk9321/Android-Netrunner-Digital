import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState } from '../src/core';
import { rezCandidates } from '../src/ai/playout';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { clearHandCaches } from '../src/ai/handValues';
import { clearDamageThreats } from '../src/ai/effectValues';
import { clearBuildTargets } from '../src/ai/valueModel';
import { corpSeenGrip } from '../src/ai/oracle';
import { knownRdSlots } from '../src/ai/runnerReply';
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

// Review R1 (rule 10.2.2a): the rez window of a run is decided on the Corp's view, as HeuristicCorpAI's chooseRez: the
// answer is the same whichever unseen Runner cards are in the grip and whatever R&D's unseen order (the variants of
// tests/corpHonestDecision.test.ts), on the rez boards of the run fixtures
const REZ_BOARDS = ['stage-b-rez-scatter-r23-31.json', 'stage-b-rez-biawak-r20-42.json', 'honest-corp-rez-1841-87.json', 'holes-48-118.json', 'rez-toll.json', 'rd2e/leo-125-t5-bumi-rez.json', 'u7b/pin3-tithe-1041-t7.json', 'u7b/pin4-funhouse-1571-t9.json', 'u7b/pin2-cloud-eater-1671-t19.json', 'u7b/pin1-bran-3121-t17.json'];
describe("SimpleCorpAI's rez reads its view", () => {
  it('answers the same whatever the hidden grip and R&D order', { timeout: 300_000 }, () => {
    const honest = <T>(f: () => T): T => withPricing({ plan: { ...plan(), hiddenDraws: true } }, () => asSide('corp', f));
    const answer = (b: GameState) => {
      clearHandCaches();
      clearDamageThreats();
      clearBuildTargets();
      const copy = structuredClone(b);
      return JSON.stringify(honest(() => new SimpleCorpAI().chooseRez(copy, rezCandidates(copy, copy.priority!.step as 'approach_ice'))));
    };
    let checked = 0;
    for (const name of REZ_BOARDS) {
      const raw = JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
      const s: GameState = raw.state ?? raw;
      const seen = honest(() => corpSeenGrip(s, 'reply'));
      const unseen = s.runner.grip.map((c, i) => (seen.has(c.instanceId) ? -1 : i)).filter(i => i >= 0);
      const known = honest(() => knownRdSlots(s));
      const free = s.corp.rd.map((_, i) => i).filter(i => !known.has(i));
      const v = structuredClone(s);
      unseen.forEach((i, n) => {
        if (n < v.runner.stack.length) [v.runner.grip[i], v.runner.stack[n]] = [v.runner.stack[n], v.runner.grip[i]];
      });
      if (free.length > 1) [v.corp.rd[free[0]], v.corp.rd[free[free.length - 1]]] = [v.corp.rd[free[free.length - 1]], v.corp.rd[free[0]]];
      expect(answer(v), name).toBe(answer(s));
      checked++;
    }
    expect(checked).toBe(REZ_BOARDS.length);
  });
});
