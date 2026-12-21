import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameAction, GameState, cardDef } from '../src/core';

/**
 * Tracker F157 (U-CP1 hunt, batch 510: deck-out holding four agendas; B9 then in the placementRules debt, a plain rule since the gameplan order). Untangle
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
const corpPick = (s: GameState) => shown(s, new SimpleCorpAI().chooseAction(structuredClone(s)));

describe('F157 board a510-T15-k1 (U4a: answers recorded as found)', () => {
  // Learned round 1 part 7 (Corp triage D, recorded as found): with the Corp's model of the Runner reading the Runner's
  // shipped round 1 table, the Corp installs Manegarm Skunkworks into remote-3 (4 rezzed ice) with the debt on or off; round
  // 0's answers (Superconducting Hub in a new, unprotected remote with the Runner on 4 points and 6 credits, debt on; in
  // remote-3, debt off) were the naked agenda, the worse answer. Zone odds (hiddenPool.ts zoneAgendas; recorded as found,
  // for the Corp side to judge): the Corp's model of the Runner reads HQ by the count, and the Corp drew, debt on or off.
  // Since the Corp's steal odds read the Runner's own way past (passOdds on runPrices): a credit; since they read the
  // Runner's next-turn money (nextTurnMoney.ts runnerMoney) and the Corp's money reads count its clicks: a draw (both
  // recorded as found). The gameplan's goal (corp/placement.ts gameplanGoal): out of reach with three agendas in HQ;
  // the contest's filing of the agenda installs moves the look-ahead's intake: a credit (recorded as found). Since the
  // Runner reads a facedown card behind 2 or more ice at the measured iced-remote share (hiddenPool.ts
  // ICED_REMOTE_AGENDA_FACTOR): Superconducting Hub into remote-3, behind its 4 ice (the line -34.56 -> -20.56, above the
  // credit's -22.38; recorded as found, for the Corp co-read). The old Corp's deletion: the decider is SimpleCorpAI, which
  // takes Regolith Mining License's credits (recorded as found; on the old-Corp mining list for the clean-sheet thread:
  // three agendas in HQ and a remote behind 4 rezzed ice)
  it('Regolith Mining License for credits (the old Corp: Superconducting Hub in remote-3; a credit before the iced-remote factor; a draw before the gameplan goal; a credit before the next-turn money reads; a draw before the steal-odds ruling; Manegarm Skunkworks in remote-3 at the pooled odds; round 0: Superconducting Hub in a new remote / in remote-3)', () => {
    expect(corpPick(board())).toBe('USE_ABILITY:Regolith Mining License:');
  }, 300_000);
});
