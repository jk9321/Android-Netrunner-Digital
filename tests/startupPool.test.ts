import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { ALL_CARDS, getFormat, isBanned, isInCardPool, validateDeck } from '../src/core';
import { STARTER_ONLY_IDENTITIES } from '../src/core/formats';
import { betaDefaultDecks, deckCodes, identitySide, testPoolOf } from '../src/data/decks';
import { IDENTITY_TEST_DECKS } from '../src/data/testDecks/identityDecks';
import { NRDB_TEST_DECKS } from '../src/data/testDecks/nrdb';
import { NSG_SAMPLE_DECKS } from '../src/data/testDecks/nsgSamples';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { STARTUP_HELD_BACK, STARTUP_POOL_DECKS } from '../src/data/testDecks/startupPool';

describe('Startup test pool', () => {
  const startup = getFormat('startup');

  it('has a list for every identity legal in Startup today', () => {
    const legal = ALL_CARDS.filter(
      c => c.type_code === 'identity' && isInCardPool(startup, c) && !isBanned(startup, c) && !STARTER_ONLY_IDENTITIES.includes(c.title)
    ).map(c => c.title);
    expect([...new Set(STARTUP_POOL_DECKS.map(d => d.identity))].sort()).toEqual(legal.sort());
  });

  for (const deck of STARTUP_POOL_DECKS) {
    it(`${deck.name} is legal in Startup and credits its NetrunnerDB list`, () => {
      expect(deck.id).toMatch(/^su-/);
      expect(deck.format).toBe('startup');
      expect(deck.side).toBe(identitySide(deck));
      expect(validateDeck(deckCodes(deck))).toEqual([]);
      expect(deck.credit).toMatch(/^By .+ on NetrunnerDB: .+ \(netrunnerdb\.com\/en\/decklist\/\d+\)$/);
    });
  }

  it('shares no id or name with another test deck (the batch scripts find decks by either)', () => {
    const others = [...NSG_SAMPLE_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
    for (const key of ['id', 'name'] as const) {
      const own = STARTUP_POOL_DECKS.map(d => d[key]);
      expect(new Set(own).size).toBe(own.length);
      expect(own.filter(x => others.some(d => d[key] === x))).toEqual([]);
    }
  });

  it('is listed whole in beta\'s deck picker, the held-back decks marked by name only', () => {
    const listed = betaDefaultDecks().filter(d => testPoolOf(d) === 'startup');
    expect(listed.map(d => d.id).sort()).toEqual(STARTUP_POOL_DECKS.map(d => d.id).sort());
    expect(listed.filter(d => d.name.startsWith('[Held back] ')).map(d => d.id).sort()).toEqual([...STARTUP_HELD_BACK].sort());
    for (const d of STARTUP_POOL_DECKS) expect(listed.find(x => x.id === d.id)!.cards).toEqual(d.cards);
  });

  it('holds back only decks whose identity has another list', () => {
    const open = STARTUP_POOL_DECKS.filter(d => !STARTUP_HELD_BACK.includes(d.id));
    expect(STARTUP_POOL_DECKS.length - open.length).toBe(STARTUP_HELD_BACK.length);
    expect(new Set(open.map(d => d.identity)).size).toBe(open.length);
  });

  it('has deals for exactly its own pairings (remake with scripts/simple-corp/startup-deals.ts)', () => {
    const deals = JSON.parse(readFileSync('scripts/simple-corp/startup-deals.json', 'utf8')) as [number, string, string][];
    const names = (side: string) => STARTUP_POOL_DECKS.filter(d => d.side === side).map(d => d.name);
    const pairings = names('corp').flatMap(c => names('runner').map(r => `${c}|${r}`));
    expect([...new Set(deals.map(([, c, r]) => `${c}|${r}`))]).toEqual(pairings);
    expect(new Set(deals.map(d => d[0])).size).toBe(deals.length);
  });
});
