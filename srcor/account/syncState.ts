/** What this browser remembers about syncing its decks (SyncState), kept in localStorage beside them. Absent until someone signs in here. */
import { readStorageJson, removeStorage, writeStorageJson } from '../ui/storage';
import type { SyncState } from './merge';

const STATE_KEY = 'netrunner.deckSync.v1';

export function loadSyncState(): SyncState | null {
  const s = readStorageJson<Partial<SyncState>>(STATE_KEY);
  if (!s || typeof s.account !== 'string' || typeof s.cursor !== 'number' || !s.base || !s.deleted) return null;
  return s as SyncState;
}

export const saveSyncState = (state: SyncState): boolean => writeStorageJson(STATE_KEY, state);
export const clearSyncState = () => removeStorage(STATE_KEY);

/** The player signed out here (or was signed out): the numbers stay for the next sign-in, and deleting a deck is tidying up this device. */
export function noteSignedOut(): void {
  const state = loadSyncState();
  if (state && !state.signedOut) saveSyncState({ ...state, signedOut: true });
}

/** Someone deleted this deck here. The account hears of it at the next sync, also when offline now; signed out, only this device's copy goes. */
export function noteDeckDeleted(id: string): void {
  const state = loadSyncState();
  if (!state || state.signedOut) return;
  saveSyncState({ ...state, deleted: { ...state.deleted, [id]: state.base[id]?.rev ?? 0 } });
}

/** This deck is saved here again, so it isn't deleted after all. */
export function noteDecksSaved(ids: string[]): void {
  const state = loadSyncState();
  if (!state || !ids.some(id => id in state.deleted)) return;
  saveSyncState({ ...state, deleted: Object.fromEntries(Object.entries(state.deleted).filter(([id]) => !ids.includes(id))) });
}
