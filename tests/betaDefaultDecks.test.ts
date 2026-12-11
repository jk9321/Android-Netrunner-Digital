import { describe, expect, it } from 'vitest';
import { ALL_CARDS } from '../src/data/cards';
import { BETA_DEFAULT_DECK_IDS, STARTER_DECKS, betaDefaultDecks, deckCodes, identitySide } from '../src/data/decks';
import { NSG_SAMPLE_DECKS } from '../src/data/testDecks/nsgSamples';
import { NRDB_TEST_DECKS } from '../src/data/testDecks/nrdb';
import { IDENTITY_TEST_DECKS } from '../src/data/testDecks/identityDecks';
import { STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { validateDeck } from '../src/core';

describe('beta default decks', () => {
  const decks = betaDefaultDecks();

  it('has exactly one deck for every identity in the game', () => {
    // Identities with no NetrunnerDB list playable with our sets yet (checked with scripts/deck-playability.ts over every
    // list since their set came out): Parhelion's Ampère and Nova Initiumia (every list also needs System Update 2021 or
    // Ashes cards). Take each off this list when its deck goes in.
    const identities = ALL_CARDS.filter(c => c.type_code === 'identity').map(c => c.title).sort();
    expect(decks.map(d => d.identity).sort()).toEqual(identities);
    expect(new Set(BETA_DEFAULT_DECK_IDS).size).toBe(BETA_DEFAULT_DECK_IDS.length);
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
