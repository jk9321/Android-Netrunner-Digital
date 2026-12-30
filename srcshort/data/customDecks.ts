import { DeckList, deckCodes, identitySide } from './decks';
import { isFormatId } from '../core/formats';
import { readStorageJson, writeStorageJson } from '../ui/storage';
import { noteDeckDeleted, noteDecksSaved } from '../account/syncState';

/**
 * Player-built decks, saved in this browser's localStorage. Storage can be
 * missing or blocked (private windows, previews), so every access is
 * guarded and the app works without it: decks then last for the session.
 */

const STORAGE_KEY = 'netrunner.customDecks.v1';

const listeners = new Set<() => void>();
/** Hears about every change to the saved decks: this tab's own, another tab's, and what syncing brings in. */
export function subscribeCustomDecks(listener: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY || e.key === null) listener();
  };
  listeners.add(listener);
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function isDeckList(value: unknown): value is DeckList {
  const d = value as DeckList;
  if (!d || typeof d !== 'object') return false;
  if (typeof d.id !== 'string' || typeof d.name !== 'string' || typeof d.identity !== 'string') return false;
  if (d.side !== 'corp' && d.side !== 'runner') return false;
  if (!d.cards || typeof d.cards !== 'object') return false;
  if (!Object.values(d.cards).every(n => Number.isInteger(n) && n > 0)) return false;
  try {
    deckCodes(d); // every title must still be a known card
    return true;
  } catch {
    return false;
  }
}

/** Everything saved, including entries this version can't read (a deck with a card it doesn't know). */
export function storedEntries(): unknown[] {
  const parsed = readStorageJson<unknown>(STORAGE_KEY);
  return Array.isArray(parsed) ? parsed : [];
}

/** Replaces everything saved (syncing, which works from storedEntries). Returns false when the browser would not store it. */
export function writeEntries(entries: unknown[]): boolean {
  if (!writeStorageJson(STORAGE_KEY, entries)) return false;
  listeners.forEach(l => l());
  return true;
}

const entryId = (entry: unknown) => (entry as { id?: unknown } | null)?.id;

export function loadCustomDecks(): DeckList[] {
  return storedEntries()
    .filter(isDeckList)
    // A format this version doesn't know falls back to casual
    .map(d => ({
      ...d,
      side: identitySide(d), // the identity decides the side, so a bad saved field can't list it under the other side
      format: isFormatId(d.format) ? d.format : undefined,
      missing: Array.isArray(d.missing) && d.missing.every(m => typeof m?.title === 'string' && Number.isInteger(m.count)) && d.missing.length > 0 ? d.missing : undefined,
      source: 'custom' as const,
    }));
}

/** `decks` with each of `changed` replacing the one with its id, or added at the end. */
export function withDecks<T>(decks: T[], changed: T[]): T[] {
  const byId = new Map(changed.map(d => [entryId(d), d]));
  const kept = decks.map(d => {
    const next = byId.get(entryId(d));
    byId.delete(entryId(d));
    return next ?? d;
  });
  return [...kept, ...byId.values()];
}

/**
 * Saves these decks and leaves every other saved entry as it is: another tab
 * may have added decks since this one loaded, and an entry this version can't
 * read must survive. Returns false when the browser would not store them.
 */
export function storeCustomDecks(changed: DeckList[]): boolean {
  noteDecksSaved(changed.map(d => d.id));
  if (!writeEntries(withDecks<unknown>(storedEntries(), changed))) return false;
  requestPersistentStorage();
  return true;
}

/** Deletes one saved deck and nothing else. Returns false when the browser would not store the change. */
export function removeCustomDeck(id: string): boolean {
  const kept = storedEntries().filter(e => entryId(e) !== id);
  // Noted before anything hears of the change; a deck the browser failed to remove is still there, so not deleted
  noteDeckDeleted(id);
  if (writeEntries(kept)) return true;
  noteDecksSaved([id]);
  return false;
}

/**
 * Asks the browser to keep this site's storage instead of clearing it when
 * the device runs low on space. Chrome decides on its own for sites people
 * come back to; Firefox asks the player once and remembers the answer. It
 * can't stop a player clearing their own browser data.
 */
export function requestPersistentStorage(): void {
  try {
    const storage = navigator.storage;
    if (!storage?.persist || !storage.persisted) return;
    void storage
      .persisted()
      .then(already => (already ? true : storage.persist()))
      .catch(() => undefined);
  } catch {
    // Not supported
  }
}

/** True when this browser has player-built decks saved. */
export function hasSavedCustomDecks(): boolean {
  return storedEntries().length > 0;
}

export function newCustomDeckId(): string {
  return `custom-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}
