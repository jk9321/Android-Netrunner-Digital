import { describe, expect, it } from 'vitest';
import type { GameAction } from '../src/core';
import { corpInstallBlockedReason, runnerInstallBlockedReason } from '../src/ui/installReason';
import { giveCard, installIceForTest, newGame } from './helpers';

const BOTULUS = '30004'; // trojan: installs on ice
const PALISADE = '30072';
const ANSEL = '30038';

function findGrip(s: ReturnType<typeof newGame>, id: string) {
  return s.runner.grip.find(c => c.instanceId === id)!;
}

describe('install-blocked reason asks a target the card can really use (2026-11-29 UI audit, UI-MOBILE-INSTALL-REASON-SAMPLE)', () => {
  it('Corp: asks for a new remote, which takes any Corp card and costs no ice', () => {
    const s = newGame();
    const card = s.corp.hq[0];
    const asked: GameAction[] = [];
    const reason = corpInstallBlockedReason({ reason: a => (asked.push(a), 'No clicks left') }, card);
    expect(reason).toBe('No clicks left');
    expect(asked).toEqual([{ type: 'INSTALL_CARD', player: 'corp', cardInstanceId: card.instanceId, asNewRemote: true }]);
  });

  it('Runner trojan: the reason most ice give wins over one host restriction, and any open host means no reason', () => {
    const s = newGame();
    const a = installIceForTest(s, PALISADE, 'hq');
    const b = installIceForTest(s, ANSEL, 'rd');
    const c = installIceForTest(s, PALISADE, 'archives');
    const card = findGrip(s, giveCard(s, 'runner', BOTULUS));
    const byHost: Record<string, string | null> = { [a]: 'Host restriction', [b]: 'Not enough credits', [c]: 'Not enough credits' };
    const seat = { reason: (act: GameAction) => (act.type === 'INSTALL_CARD' ? byHost[act.hostInstanceId!] : null) };
    expect(runnerInstallBlockedReason(seat, s, card)).toBe('Not enough credits');
    byHost[b] = null;
    expect(runnerInstallBlockedReason(seat, s, card)).toBeNull();
  });

  it('Runner trojan with no ice installed says so', () => {
    const s = newGame();
    const card = findGrip(s, giveCard(s, 'runner', BOTULUS));
    expect(runnerInstallBlockedReason({ reason: () => 'x' }, s, card)).toMatch(/must be installed on a piece of ice/);
  });
});
