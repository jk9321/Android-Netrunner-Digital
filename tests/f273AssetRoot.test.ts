import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameState, cardDef } from '../src/core';
import { evaluate } from '../src/ai/evaluate';
import { nextAgendaRemote } from '../src/ai/board';
import { asSide } from '../src/ai/pricing';
import { inDecision } from '../src/ai/handValues';

/**
 * Tracker F273 (Jeff 12-15: the Corp trashes its own unrezzed cards for others; count netrunner-ai/support-builds/f273/):
 * an asset in the most-iced remote took that remote's ice stake away (board.ts nextAgendaRemote skipped a root holding an
 * asset; iceValues.ts serverStake gave the planned agenda stake to the scoring remote alone), so the leaf paid the Corp to
 * trash the asset. Now the next agenda goes there by trashing the asset (rule 8.5.6a), so the remote keeps the stake (Corp
 * frames; the Runner's frame still reads an asset root as closed, handValues.ts). Board: std-butts-in-seats v seed 101, Corp turn 12, 3 clicks; remote-2 holds an unrezzed Synchrocyclotron
 * behind Scatter Field (rezzed) and Reverb; HQ holds two Send a Message, Spin Doctor and Sleipnir; the Runner is on 6.
 */
const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/f273-butts-101-t12.json', import.meta.url), 'utf8'));
const corpView = (s: GameState) => asSide('corp', () => inDecision(s, 'corp', () => evaluate(s, 'corp')));
/** The leaf with the root card titled `title` in it, less the leaf with it gone (its board worth, all it touches). */
function boardWorth(s: GameState, title: string): number {
  const server = Object.values(s.corp.servers).find(v => v.root.some(c => cardDef(c).title === title))!;
  const without = structuredClone(s);
  without.corp.servers[server.id].root = server.root.filter(c => cardDef(c).title !== title);
  return corpView(s) - corpView(without);
}

describe('F273: an asset does not close the iced remote it sits in', () => {
  it('the scoring remote may hold an asset, after an open root of as much ice', () => {
    const s = board();
    expect(nextAgendaRemote(s)?.id).toBeUndefined();
    expect(nextAgendaRemote(s, true)?.id).toBe('remote-2');
  });

  it('Synchrocyclotron behind two ice is worth something on the board', { timeout: 60_000 }, () => {
    expect(boardWorth(board(), 'Synchrocyclotron')).toBeGreaterThan(0);
  });

  it('The Powers That Be behind one ice is worth something on the board', { timeout: 60_000 }, () => {
    // Same game a click later (f273-butts-101-t12c1.json, 1 click): Spin Doctor now in remote-2, The Powers That Be
    // unrezzed in remote-3 behind Ablative Barrier, every remote holds an asset. The count saw Humanoid Resources go over it.
    const later = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/f273-butts-101-t12c1.json', import.meta.url), 'utf8'));
    expect(boardWorth(later(), 'The Powers That Be')).toBeGreaterThan(0);
  });

  // Before the fold the Corp installed Spin Doctor over Synchrocyclotron in remote-2. Since the corp gameplan order the
  // agenda the remote's stake is kept for goes there (Send a Message, the Runner on 1 credit), trashing the unrezzed
  // asset as F273 reads it (rule 8.5.6a); no other card goes over it
  it('the Corp installs nothing but an agenda over Synchrocyclotron', { timeout: 120_000 }, () => {
    const s = board();
    const a = new SimpleCorpAI().chooseAction(s);
    const card = a.type === 'INSTALL_CARD' ? s.corp.hq.find(c => c.instanceId === a.cardInstanceId) : undefined;
    expect(a.type === 'INSTALL_CARD' && a.targetServerId === 'remote-2' && cardDef(card!).type_code !== 'agenda').toBe(false);
  });
});
