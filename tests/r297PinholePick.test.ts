import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GameAction, GameState, activePrompt, executeAction } from '../src/core';
import { createAgent } from '../src/ai';
import { answer, cont, giveCard, keepGoing, installCorpForTest, newGame, play, startRunnerTurn } from './helpers';

/**
 * Issue #98 (R-297): Pinhole Threading ("Run any server. If successful, instead of breaching the attacked server, access 1
 * card in the root of another server. If that card is an agenda, you cannot steal or trash it during this access.") was
 * played for the trash of a rezzed Regolith Mining License, but the access pick was scored before the access resolved:
 * the rezzed roots tied and the first (La Costa Grid, not worth its 4-credit trash) was accessed and left; on the next
 * Pinhole an unseen Byte! won. The pick now reads the card the run was priced on (cards/midnightSun.ts bestRootElsewhere).
 * Rules 1.19.2 and 7.1.5 (a trash on access is the Runner's choice).
 */
const aiAction = (s: GameState): GameAction => createAgent('runner', 'normal').chooseAction(structuredClone(s));
const board = (name: string): GameState => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const picked = (a: GameAction): string[] | undefined => (a.type === 'RESOLVE_PROMPT' && a.choice.kind === 'effect_cards' ? a.choice.cardInstanceIds : undefined);

const REGOLITH = 'inst-24';
const LA_COSTA = 'inst-5';
const BYTE = 'inst-42';

describe('Pinhole Threading accesses the card it was played for (R-297, issue #98)', () => {
  it('#98 T17 board (second Pinhole): picks the rezzed Regolith Mining License, then trashes it', () => {
    let s = board('bug-report-98-pinhole-t17.json');
    expect(activePrompt(s)).toMatchObject({ kind: 'effect_cards', source: { cardCode: '33013', step: 'access' } });
    const pick = aiAction(s);
    expect(picked(pick)).toEqual([REGOLITH]);
    s = executeAction(s, pick);
    expect(activePrompt(s)).toMatchObject({ kind: 'access_trash', cardInstanceId: REGOLITH });
    expect(aiAction(s)).toMatchObject({ type: 'RESOLVE_PROMPT', choice: { kind: 'access_trash', trash: true } });
  });

  it('#98 first Pinhole board: picks Regolith, not La Costa Grid (the first root)', () => {
    const pick = picked(aiAction(board('bug-report-98-pinhole-first.json')));
    expect(pick).toEqual([REGOLITH]);
    expect(pick).not.toContain(LA_COSTA);
  });

  it('hidden info: the unseen Byte! read by odds, so another unseen card in its place leaves the pick alone', () => {
    const s = board('bug-report-98-pinhole-t17.json');
    const byte = s.corp.servers['remote-2'].root.find(c => c.instanceId === BYTE)!;
    expect(byte.isRezzed).toBe(false);
    for (const code of ['30067', '30037', '30050']) {
      const t = structuredClone(s);
      t.corp.servers['remote-2'].root.find(c => c.instanceId === BYTE)!.cardCode = code;
      expect(picked(aiAction(t))).toEqual([REGOLITH]);
    }
  });

  it('an unseen card first in the list does not beat a rezzed asset worth trashing', () => {
    let s = newGame(5);
    s.corp.hq = [];
    installCorpForTest(s, '30067', 'remote-1'); // Offworld Office, unseen (an agenda: no steal or trash here)
    const nico = installCorpForTest(s, '30037', 'remote-2', true); // Nico Campaign, rezzed
    s.corp.servers['remote-2'].root[0].tokens.credit = 9;
    startRunnerTurn(s);
    s.runner.credits = 6;
    s = play(s, 'runner', giveCard(s, 'runner', '33013'));
    s = cont(keepGoing(answer(s, { kind: 'effect_choice', optionId: 'archives' })));
    expect(activePrompt(s)).toMatchObject({ kind: 'effect_cards', source: { cardCode: '33013', step: 'access' } });
    expect(picked(aiAction(s))).toEqual([nico]);
  });
});
