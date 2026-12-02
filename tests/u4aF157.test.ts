import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef } from '../src/core';
import { createAgent } from '../src/ai';
import { applyPlanOff, tuning } from '../src/ai/synergy';

/**
 * Tracker F157 (U-CP1 hunt, batch 510: deck-out holding four agendas; B9 in the plan.corpDebts.placementRules debt). Untangle
 * U4a (brief u4a-placement-debt-split.md rev 1, results netrunner-ai/untangle/u4a/results.md): B9 was measured as part of
 * the debt and stays in it (the arm "tip minus commit 1" recovered +1.2 ± 1.0 points). The hunt's board a510-T15-k1
 * (adversarial/2026-12-01-u-cp1-hunt/states) is recorded with each answer as found, not asserted to be any install: with
 * the debt on the Corp installs Superconducting Hub in a new remote; with it off (the arm's answer), in remote-3.
 */
const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/u4/a510-T15-k1.json', import.meta.url), 'utf8'));
const shown = (s: GameState, a: GameAction) => {
  const id = 'cardInstanceId' in a ? a.cardInstanceId : undefined;
  const c = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(x => x.instanceId === id) : undefined;
  return `${a.type}:${c ? cardDef(c).title : ''}:${a.type === 'INSTALL_CARD' ? (a.targetServerId ?? 'new') : ''}`;
};
const corpPick = (s: GameState) => shown(s, createAgent('corp', 'normal').chooseAction(structuredClone(s)));

describe('F157 board a510-T15-k1 (U4a: answers recorded as found)', () => {
  it('placementRules on: Superconducting Hub in a new remote; off: in remote-3', () => {
    expect(corpPick(board())).toBe('INSTALL_CARD:Superconducting Hub:new');
    const was = tuning.plan;
    try {
      applyPlanOff('corpDebts.placementRules');
      expect(corpPick(board())).toBe('INSTALL_CARD:Superconducting Hub:remote-3');
    } finally {
      tuning.plan = was;
    }
  }, 300_000);
});
