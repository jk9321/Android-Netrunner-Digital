import { describe, expect, it } from 'vitest';
import { ALL_CARDS } from '../src/data/cards';
import { BETA_OTHER_DECK_IDS, STARTER_DECKS, betaDefaultDecks, deckCodes, identitySide } from '../src/data/decks';
import { NSG_SAMPLE_DECKS } from '../src/data/testDecks/nsgSamples';
import { NRDB_TEST_DECKS } from '../src/data/testDecks/nrdb';
import { IDENTITY_TEST_DECKS } from '../src/data/testDecks/identityDecks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { validateDeck } from '../src/core';

describe('beta default decks', () => {
  const decks = betaDefaultDecks();

  it('lists the whole Standard pool, then exactly one deck for every identity the pool lacks', () => {
    const pool = STANDARD_POOL_DECKS.map(d => d.id);
    expect(decks.slice(0, pool.length).map(d => d.id)).toEqual(pool);
    expect(decks.slice(pool.length).map(d => d.id)).toEqual(BETA_OTHER_DECK_IDS);
    const covered = new Set(STANDARD_POOL_DECKS.map(d => d.identity));
    const uncovered = ALL_CARDS.filter(c => c.type_code === 'identity' && !covered.has(c.title)).map(c => c.title).sort();
    expect(decks.slice(pool.length).map(d => d.identity).sort()).toEqual(uncovered);
  });

  it('marks the held-back decks by name only', () => {
    expect(decks.filter(d => d.name.startsWith('[Held back] ')).map(d => d.id).sort()).toEqual([...STANDARD_HELD_BACK].sort());
    for (const d of STANDARD_POOL_DECKS) expect(decks.find(x => x.id === d.id)!.cards).toEqual(d.cards);
  });

  it('lists every built-in deck under its identity\'s side (Ampère was listed as a Runner deck)', () => {
    const all = [...STARTER_DECKS, ...NSG_SAMPLE_DECKS, ...NRDB_TEST_DECKS, ...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS];
    expect(all.filter(d => d.side !== identitySide(d)).map(d => d.id)).toEqual([]);
  });

  it('uses NetrunnerDB lists except for the two starter-only identities', () => {
    expect(decks.filter(d => d.source !== 'netrunnerdb').map(d => d.id).sort()).toEqual(['catalyst-starter', 'syndicate-starter']);
  });

  for (const deck of [...IDENTITY_TEST_DECKS, ...STANDARD_POOL_DECKS]) {
    it(`${deck.name} is legal in its format and credits its NetrunnerDB list`, () => {
      expect(validateDeck(deckCodes(deck))).toEqual([]);
      expect(deck.credit).toMatch(/^By .+ on NetrunnerDB: .+ \(netrunnerdb\.com\/en\/decklist\/\d+\)$/);
    });
  }
});
