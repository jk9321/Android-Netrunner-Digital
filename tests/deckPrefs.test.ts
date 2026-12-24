import { afterEach, describe, expect, it, vi } from 'vitest';
import { favoritesFirst, loadFavoriteDecks, loadHiddenDecks, loadRecentDecks, rememberPlayedDecks, saveFavoriteDecks, saveHiddenDecks, toggleId } from '../src/data/deckPrefs';
import { loadDeckFilters, saveDeckFilters } from '../src/ui/deckPickerUtils';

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

afterEach(() => vi.unstubAllGlobals());

describe('deck favourites and hidden decks', () => {
  it('round-trips both lists through localStorage', () => {
    fakeStorage();
    expect(saveFavoriteDecks(['a', 'b'])).toBe(true);
    expect(saveHiddenDecks(['syndicate-starter'])).toBe(true);
    expect(loadFavoriteDecks()).toEqual(['a', 'b']);
    expect(loadHiddenDecks()).toEqual(['syndicate-starter']);
  });

  it('ignores corrupt or missing data', () => {
    fakeStorage({ 'netrunner.favoriteDecks.v1': '{bad', 'netrunner.hiddenDecks.v1': '["ok", 3, null]' });
    expect(loadFavoriteDecks()).toEqual([]);
    expect(loadHiddenDecks()).toEqual(['ok']);
  });

  it('reports blocked storage instead of throwing', () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } } });
    expect(loadFavoriteDecks()).toEqual([]);
    expect(saveFavoriteDecks(['a'])).toBe(false);
  });

  it('keeps the decks last played, newest first and once each', () => {
    fakeStorage();
    rememberPlayedDecks(['c1', 'r1']);
    rememberPlayedDecks(['c2', 'r1']);
    expect(loadRecentDecks()).toEqual(['c2', 'r1', 'c1']);
    for (let i = 0; i < 40; i++) rememberPlayedDecks([`d${i}`]);
    expect(loadRecentDecks()).toHaveLength(20);
    expect(loadRecentDecks()[0]).toBe('d39');
  });

  it('remembers the picker filters, and shows all for anything unknown', () => {
    const all = { show: 'all', faction: null };
    const store = fakeStorage();
    expect(loadDeckFilters()).toEqual({ format: null, corp: all, runner: all });
    const filters = { format: 'startup' as const, corp: { show: 'recent' as const, faction: 'nbn' }, runner: { show: 'all' as const, faction: null } };
    saveDeckFilters(filters);
    expect(loadDeckFilters()).toEqual(filters);
    store['netrunner.deckFilters.v1'] = '{"format":"eternal","corp":{"show":"old","faction":"shaper"},"runner":null}';
    expect(loadDeckFilters()).toEqual({ format: null, corp: all, runner: all });
  });

  it('toggles an id', () => {
    expect(toggleId(['a'], 'b')).toEqual(['a', 'b']);
    expect(toggleId(['a', 'b'], 'a')).toEqual(['b']);
  });

  it('puts favourites first and keeps the rest in order', () => {
    const decks = ['a', 'b', 'c', 'd'].map(id => ({ id }));
    expect(favoritesFirst(decks, ['c', 'zzz'], d => d.id).map(d => d.id)).toEqual(['c', 'a', 'b', 'd']);
  });
});
