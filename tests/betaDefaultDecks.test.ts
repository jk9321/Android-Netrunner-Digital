import { describe, expect, it } from 'vitest';
import { ALL_CARDS } from '../src/data/cards';
import { BETA_OTHER_DECK_IDS, DeckList, STARTER_DECKS, betaDefaultDecks, deckCodes, identitySide, testPoolOf } from '../src/data/decks';
import { NSG_SAMPLE_DECKS } from '../src/data/testDecks/nsgSamples';
import { NRDB_TEST_DECKS } from '../src/data/testDecks/nrdb';
import { IDENTITY_TEST_DECKS } from '../src/data/testDecks/identityDecks';
import { STANDARD_HELD_BACK, STANDARD_POOL_DECKS } from '../src/data/testDecks/standardPool';
import { validateDeck } from '../src/core';

describe('beta default decks', () => {
  const decks = betaDefaultDecks();

  it('lists the whole Standard pool and one deck for every identity it lacks, unless the Startup pool has that very deck', () => {
    expect(decks.filter(d => testPoolOf(d) === 'standard').map(d => d.id).sort()).toEqual(STANDARD_POOL_DECKS.map(d => d.id).sort());
    const others = decks.filter(d => !testPoolOf(d));
    expect(others.map(d => d.id).sort()).toEqual([...BETA_OTHER_DECK_IDS].sort());
    const covered = new Set(STANDARD_POOL_DECKS.map(d => d.identity));
    const uncovered = ALL_CARDS.filter(c => c.type_code === 'identity' && !covered.has(c.title)).map(c => c.title).sort();
    expect([...others.map(d => d.identity), 'Méliès U: Only the Brightest'].sort()).toEqual(uncovered);
    const list = (d: DeckList) => JSON.stringify([d.identity, Object.entries(d.cards).sort()]);
    for (const d of decks.filter(d => testPoolOf(d) === 'startup')) expect(decks.filter(x => list(x) === list(d)).map(x => x.id)).toEqual([d.id]);
  });

  it('goes Corp then Runner, the starter first, then faction by faction with an identity\'s decks together', () => {
    const faction = (d: DeckList) => ALL_CARDS.find(c => c.title === d.identity)!.faction_code;
    const runs = (xs: string[]) => xs.filter((x, i) => x !== xs[i - 1]);
    const side = (s: string) => decks.filter(d => d.side === s);
    expect(runs(decks.map(d => d.side))).toEqual(['corp', 'runner']);
    expect(side('corp')[0].id).toBe('syndicate-starter');
    expect(side('runner')[0].id).toBe('catalyst-starter');
    expect(runs(side('corp').slice(1).map(faction))).toEqual(['haas-bioroid', 'jinteki', 'nbn', 'weyland-consortium', 'neutral-corp']);
    expect(runs(side('runner').slice(1).map(faction))).toEqual(['anarch', 'criminal', 'shaper', 'neutral-runner']);
    const identities = runs(decks.map(d => d.identity));
    expect(new Set(identities).size).toBe(identities.length);
  });

  it('marks the held-back decks by name only', () => {
    expect(decks.filter(d => testPoolOf(d) === 'standard' && d.name.startsWith('[Held back] ')).map(d => d.id).sort()).toEqual([...STANDARD_HELD_BACK].sort());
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
