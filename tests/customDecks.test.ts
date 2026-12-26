import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadCustomDecks, removeCustomDeck, storeCustomDecks, withDecks } from '../src/data/customDecks';
import { DeckList, getDeck } from '../src/data/decks';

function fakeStorage(initial: Record<string, string> = {}) {
  const store = { ...initial };
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (k: string) => store[k] ?? null,
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
    },
  });
  return store;
}

const deck: DeckList = {
  id: 'custom-1',
  name: 'My Weyland',
  side: 'corp',
  identity: 'Weyland Consortium: Built to Last',
  cards: { 'Hedge Fund': 3, Palisade: 2 },
  source: 'custom',
};

afterEach(() => vi.unstubAllGlobals());

describe('custom decks', () => {
  it('round-trips through localStorage', () => {
    fakeStorage();
    expect(storeCustomDecks([deck])).toBe(true);
    expect(loadCustomDecks()).toEqual([deck]);
    expect(getDeck('custom-1', loadCustomDecks()).name).toBe('My Weyland');
  });

  it('takes the side from the identity, not the saved side field', () => {
    fakeStorage({ 'netrunner.customDecks.v1': JSON.stringify([{ ...deck, side: 'runner' }]) });
    expect(loadCustomDecks()).toEqual([deck]);
  });

  it('hides malformed entries and decks with unknown cards', () => {
    fakeStorage({
      'netrunner.customDecks.v1': JSON.stringify([deck, { ...deck, id: 'x', cards: { 'Not A Card': 1 } }, { nope: true }, 5]),
    });
    expect(loadCustomDecks().map(d => d.id)).toEqual(['custom-1']);
  });

  it('keeps a deck it cannot read when another deck is saved or deleted', () => {
    const unreadable = { ...deck, id: 'x', cards: { 'Not A Card': 1 } };
    const store = fakeStorage({ 'netrunner.customDecks.v1': JSON.stringify([unreadable, deck]) });
    const added = { ...deck, id: 'custom-2' };
    storeCustomDecks([added]);
    expect(JSON.parse(store['netrunner.customDecks.v1'])).toEqual([unreadable, deck, added]);
    removeCustomDeck('custom-1');
    expect(JSON.parse(store['netrunner.customDecks.v1'])).toEqual([unreadable, added]);
  });

  it('keeps decks another tab has saved since this one loaded', () => {
    fakeStorage({ 'netrunner.customDecks.v1': JSON.stringify([deck]) });
    storeCustomDecks([{ ...deck, id: 'other-tab' }]);
    storeCustomDecks([{ ...deck, name: 'Renamed here' }]);
    expect(loadCustomDecks().map(d => [d.id, d.name])).toEqual([
      ['custom-1', 'Renamed here'],
      ['other-tab', 'My Weyland'],
    ]);
  });

  it('replaces a deck in place and adds new ones at the end', () => {
    const [a, b, c] = ['a', 'b', 'c'].map(id => ({ ...deck, id }));
    const b2 = { ...b, name: 'Edited' };
    expect(withDecks([a, b], [c, b2])).toEqual([a, b2, c]);
  });

  it('works without storage', () => {
    vi.stubGlobal('window', {
      localStorage: {
        getItem: () => {
          throw new Error('blocked');
        },
        setItem: () => {
          throw new Error('blocked');
        },
      },
    });
    expect(loadCustomDecks()).toEqual([]);
    expect(storeCustomDecks([deck])).toBe(false);
    expect(removeCustomDeck('custom-1')).toBe(false);
  });
});
