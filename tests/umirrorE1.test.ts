import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, cardDef } from '../src/core';
import { createAgent } from '../src/ai';
import { protectsAgenda } from '../src/ai/incomeLine';
import { applyPlanOff, tuning } from '../src/ai/synergy';
import { installForTest, installIceForTest, newGame } from './helpers';

/**
 * Untangle U-M commit 6, E1 (tracker F156; brief untangle/briefs/u-mirror-count.md rev 2 item 6; red team findings 8, 9):
 * the money step (plan.corpDebts.moneyStep, incomeLine.ts moneyPick) yields when the Corp's pick protects an installed
 * agenda: it installs a card on, rezzes a card in, or advances ice of a remote whose root holds an agenda, installed on
 * any turn. Boards: the U-CP1 exploit hunt's (adversarial/2026-12-01-u-cp1-hunt/states), each one click left; the
 * expected answer is the look-ahead's own (the debt off).
 */
const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/umirror/${name}.json`, import.meta.url), 'utf8'));
const shown = (s: GameState, a: GameAction) => {
  const id = 'cardInstanceId' in a ? a.cardInstanceId : undefined;
  const c = id ? [...s.corp.hq, ...Object.values(s.corp.servers).flatMap(v => [...v.ice, ...v.root])].find(x => x.instanceId === id) : undefined;
  return `${a.type}:${c ? cardDef(c).title : ''}:${'targetServerId' in a ? a.targetServerId ?? '' : ''}`;
};
const corpPick = (s: GameState) => shown(s, createAgent('corp', 'normal').chooseAction(structuredClone(s)));

describe('U-M E1: the money step does not take the click that protects an installed agenda', () => {
  // Batch 501 T4 (Hidden Funds vs The Catalyst; Corp 0-5): Proprionegation naked in remote-3, the Runner at 5 wins on any
  // agenda. The look-ahead installs Spin Doctor over it (rule 8.5.6a: the agenda is trashed); the money step played
  // Hedge Fund and the Runner won that turn. Since untangle U4a commit 1 (brief rev 1, red team 2026-12-01-u4a S2) the
  // install over the agenda is B9a's, not offered while plan.corpDebts.placementRules is on (the agenda goes facedown to
  // Archives, 8.5.6a/8.5.7, where a person takes it on the next run, 7.3.2): the money step's pick is asserted with the
  // debt off, the look-ahead's own answer; on, the pick is not Hedge Fund
  it('batch 501 T4: Spin Doctor over the agenda in remote-3 with placementRules off; on, not Hedge Fund', () => {
    expect(corpPick(board('a501-T4-k1'))).not.toBe('PLAY_OPERATION_OR_EVENT:Hedge Fund:');
    const was = tuning.plan;
    try {
      applyPlanOff('corpDebts.placementRules');
      expect(corpPick(board('a501-T4-k1'))).toBe('INSTALL_CARD:Spin Doctor:remote-3');
    } finally {
      tuning.plan = was;
    }
  }, 300_000);

  // NRDB 518 T15 (Corp 5-2): Méliès City Luxury Line naked in remote-8 wins the Corp the game once scored. The look-ahead
  // installs Sleipnir there; the money step played Caveat Emptor and the Runner stole Méliès
  it('NRDB 518 T15: Sleipnir on remote-8, not Caveat Emptor', () => {
    expect(corpPick(board('n518-T15-k1'))).toBe('INSTALL_CARD:Sleipnir:remote-8');
  }, 300_000);

  // Known failing (finding 8): batch 512 T6, Send a Message naked in remote-4; the hunt's protection is to rez Spin
  // Doctor in remote-5 (its draw of 2 finds ice for remote-4), which is not a step on the agenda's server, so E1 does not
  // yield, and on this tree the look-ahead's own pick is Hansei Review too (the line hinges on a guessed draw: gap 1.3)
  it.fails('batch 512 T6: rezzes Spin Doctor, not Hansei Review', () => {
    expect(corpPick(board('a512-T6-k1'))).toMatch(/^REZ_CARD:Spin Doctor/);
  }, 300_000);

  it('protectsAgenda: an install on, a rez in or an ice advance on an agenda\'s remote; not a central, not a remote with no agenda', () => {
    const s = newGame();
    installForTest(s, 'agenda', 'remote-1');
    const ice = installIceForTest(s, '30072', 'remote-1', false);
    const asset = installForTest(s, 'asset', 'remote-2');
    const hqIce = s.corp.hq.find(c => cardDef(c).type_code === 'ice') ?? s.corp.hq[0];
    const install = (to: string): GameAction => ({ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: hqIce.instanceId, targetServerId: to });
    expect(protectsAgenda(s, install('remote-1'))).toBe(true);
    expect(protectsAgenda(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: ice })).toBe(true);
    expect(protectsAgenda(s, { type: 'ADVANCE_CARD', player: 'corp', cardInstanceId: ice, serverId: 'remote-1' })).toBe(true);
    expect(protectsAgenda(s, install('remote-2'))).toBe(false);
    expect(protectsAgenda(s, install('hq'))).toBe(false);
    expect(protectsAgenda(s, { type: 'REZ_CARD', player: 'corp', cardInstanceId: asset })).toBe(false);
    expect(protectsAgenda(s, { type: 'INSTALL_CARD', player: 'corp', cardInstanceId: hqIce.instanceId, asNewRemote: true })).toBe(false);
  });
});
