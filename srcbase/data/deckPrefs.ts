/**
 * Which decks the player starred as favourites, which they last played, and which
 * premade decks they hid from the deck picker, saved in localStorage. Premade decks ship with
 * the game, so they are hidden rather than deleted and can be restored.
 * Storage access is guarded like the custom decks: without it the choices
 * last for the session.
 */

import { readStorageJson, writeStorageJson } from '../ui/storage';

const FAVORITES_KEY = 'netrunner.favoriteDecks.v1';
const HIDDEN_KEY = 'netrunner.hiddenDecks.v1';
const RECENT_KEY = 'netrunner.recentDecks.v1';
const RECENT_MAX = 20;

function loadIds(key: string): string[] {
  const parsed = readStorageJson<unknown>(key);
  return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
}

/** Returns false when the browser would not store the list. */
function saveIds(key: string, ids: string[]): boolean {
  return writeStorageJson(key, ids);
}

export const loadFavoriteDecks = () => loadIds(FAVORITES_KEY);
export const saveFavoriteDecks = (ids: string[]) => saveIds(FAVORITES_KEY, ids);
export const loadHiddenDecks = () => loadIds(HIDDEN_KEY);
export const saveHiddenDecks = (ids: string[]) => saveIds(HIDDEN_KEY, ids);

/** The decks last played, newest first. */
export const loadRecentDecks = () => loadIds(RECENT_KEY);

/** Puts the decks a game starts with at the front of the recent list. */
export function rememberPlayedDecks(ids: string[]): void {
  saveIds(RECENT_KEY, [...ids, ...loadRecentDecks().filter(id => !ids.includes(id))].slice(0, RECENT_MAX));
}

/** Adds the id if missing, removes it if present. */
export function toggleId(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id];
}

/** Favourites first; otherwise keeps the given order. */
export function favoritesFirst<T>(items: T[], favorites: string[], idOf: (item: T) => string): T[] {
  const fav = new Set(favorites);
  return [...items.filter(d => fav.has(idOf(d))), ...items.filter(d => !fav.has(idOf(d)))];
}
