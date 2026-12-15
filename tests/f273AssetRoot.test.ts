import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameState, cardDef } from '../src/core';
import { createAgent } from '../src/ai';
import { evaluate } from '../src/ai/evaluate';
import { scoringRemote } from '../src/ai/board';
import { asSide, plan, withPricing } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';

/**
 * Tracker F273 (Jeff 12-15: the Corp trashes its own unrezzed cards for others; count netrunner-ai/support-builds/f273/):
 * an asset in the most-iced remote took that remote's ice stake away (board.ts scoringRemote skipped a root holding an
 * asset; iceValues.ts serverStake gave the planned agenda stake to the scoring remote alone), so the leaf paid the Corp to
 * trash the asset. plan.assetRootOpen: the next agenda goes there by trashing the asset (rule 8.5.6a), so the remote keeps
 * the stake. Board: std-butts-in-seats v seed 101, Corp turn 12, 3 clicks; remote-2 holds an unrezzed Synchrocyclotron
 * behind Scatter Field (rezzed) and Reverb; HQ holds two Send a Message, Spin Doctor and Sleipnir; the Runner is on 6.
 */
const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/f273-butts-101-t12.json', import.meta.url), 'utf8'));
const off = <T>(f: () => T): T => withPricing({ plan: { ...plan(), assetRootOpen: false } }, f);
const corpView = (s: GameState) => asSide('corp', () => inDecision(s, 'corp', () => evaluate(s, 'corp')));
/** The leaf with the root card titled `title` in it, less the leaf with it gone (its board worth, all it touches). */
function boardWorth(s: GameState, title: string): number {
  const server = Object.values(s.corp.servers).find(v => v.root.some(c => cardDef(c).title === title))!;
  const without = structuredClone(s);
  without.corp.servers[server.id].root = server.root.filter(c => cardDef(c).title !== title);
  return corpView(s) - corpView(without);
}

describe('F273: an asset does not close the iced remote it sits in (plan.assetRootOpen)', () => {
  it('the scoring remote may hold an asset, after an open root of as much ice', () => {
    const s = board();
    expect(scoringRemote(s)?.id).toBeUndefined();
    expect(scoringRemote(s, true)?.id).toBe('remote-2');
  });

  it('Synchrocyclotron behind two ice is worth something on the board; off, it was worth less than an empty root', { timeout: 60_000 }, () => {
    expect(boardWorth(board(), 'Synchrocyclotron')).toBeGreaterThan(0);
    expect(off(() => boardWorth(board(), 'Synchrocyclotron'))).toBeLessThan(-3);
  });

  it('The Powers That Be behind one ice is worth something on the board; off, it was worth less than an empty root', { timeout: 60_000 }, () => {
    // Same game a click later (f273-butts-101-t12c1.json, 1 click): Spin Doctor now in remote-2, The Powers That Be
    // unrezzed in remote-3 behind Ablative Barrier, every remote holds an asset. The count saw Humanoid Resources go over it.
    const later = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/f273-butts-101-t12c1.json', import.meta.url), 'utf8'));
    const on = boardWorth(later(), 'The Powers That Be');
    const was = off(() => boardWorth(later(), 'The Powers That Be'));
    expect(on).toBeGreaterThan(0);
    expect(was).toBeLessThan(-2);
  });

  // With the switch off the Corp installed Spin Doctor over Synchrocyclotron in remote-2. Since the Runner reads a spent
  // Spin Doctor's facedown Archives at the Archives agenda share (agenda-chance owner), the switch-off Corp installs
  // Sleipnir (inst-44) on a new remote instead (why: not traced, the Runner-side Spin Doctor worth moved); the switch-off
  // board still prices Synchrocyclotron below an empty root (the test above), which is what the switch fixes
  it('the Corp does not install over Synchrocyclotron (with the switch off it did: Spin Doctor into remote-2)', { timeout: 120_000 }, () => {
    const a = createAgent('corp', 'normal').chooseAction(board());
    expect(a.type === 'INSTALL_CARD' && a.targetServerId === 'remote-2').toBe(false);
    const was = off(() => createAgent('corp', 'normal').chooseAction(board()));
    expect(was).toMatchObject({ type: 'INSTALL_CARD', cardInstanceId: 'inst-44', asNewRemote: true });
  });
});
