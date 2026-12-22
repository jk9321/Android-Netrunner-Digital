import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import '../src/ai';
import { SimpleCorpAI } from '../src/ai/simpleCorp';
import { GameState, cardDef, findCardAnywhere } from '../src/core';

/**
 * F317 (playtest round 4, game 3 #78, Reapality+ v Jeff, beta d62f60a0): at the start of turn 5 Svyatogor Excavator
 * offers to trash another installed Corp card for 3 credits. R&D's only ice is an unrezzed Virtual Service Agent, and
 * the Corp knows (Federal Fundraising looked, rule 4.2.3: rdKnownToCorp) that Next Big Thing is the second card, the top
 * one once the mandatory draw (5.6.1e) takes Reaper Function. The Corp trashed the ice; the Runner ran the bare R&D and
 * stole Next Big Thing (7.4.7a: R&D is accessed from the top). A breach of R&D takes the top card (7.3.5a).
 */
const board = (): GameState => JSON.parse(readFileSync(new URL('./fixtures/svyatogor-own-ice-r4g3-78.json', import.meta.url), 'utf8'));

describe('the Corp prices an agenda it knows is on top of R&D', () => {
  it.fails('Svyatogor Excavator does not trash the only ice on R&D with a known agenda in the first access', { timeout: 120_000 }, () => {
    const s = board();
    const a = new SimpleCorpAI().chooseAction(structuredClone(s)) as { choice?: { cardInstanceIds?: string[] } };
    const picked = (a.choice?.cardInstanceIds ?? []).map(id => cardDef(findCardAnywhere(s, id)!).title);
    expect(picked).not.toContain('Virtual Service Agent');
  });
});
