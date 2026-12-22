import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI, reservedRemote } from '../src/ai/simpleCorp';
import { GameState } from '../src/core';

/**
 * F318 (playtest round 4, game 1, High Speed Rail v Jeff, beta d62f60a0): an effect's install prompt (rules 8.5.2: the
 * Corp chooses the server; a remote's root holds one asset or agenda, 3.3.1 / 8.5.6a) put an asset into the empty iced
 * scoring remote, and the next turn the build step started a remote from zero.
 * - #315: The Powers That Be (on score) installs Humanoid Resources; remote-1 (Flyswatter + Tree Line, emptied by the
 *   Send a Message score) was the only built scoring remote.
 * - #402: Humanoid Resources installs Synchrocyclotron into remote-10 (Ablative Barrier + Drafter). remote-1 (2 ice) is
 *   open again by then, so it is the scoring remote kept for agendas, and remote-10 is a second iced remote the asset may use.
 * The main phase's asset install (simpleCorp.ts assetInstall) never uses that remote; the prompt answer now leaves it
 * out the same way (reservedRemote, one predicate).
 */
const board = (n: number): GameState => JSON.parse(readFileSync(new URL(`./fixtures/prompt-install-scoring-remote-r4g1-${n}.json`, import.meta.url), 'utf8'));
const option = (a: unknown) => (a as { choice?: { optionId?: string } }).choice?.optionId;

describe('an install prompt keeps the open scoring remote for agendas', () => {
  it.fails('#315: the asset goes to a new remote, not the scoring remote', { timeout: 120_000 }, () => {
    const s = board(315);
    expect(reservedRemote(s)?.id).toBe('remote-1');
    expect(option(new SimpleCorpAI().chooseAction(structuredClone(s)))).toBe('new');
  });

  it('#402: with two open iced remotes one stays reserved; the asset may use the other', { timeout: 120_000 }, () => {
    const s = board(402);
    expect(reservedRemote(s)?.id).toBe('remote-1');
    expect(option(new SimpleCorpAI().chooseAction(structuredClone(s)))).not.toBe('remote-1');
  });
});
