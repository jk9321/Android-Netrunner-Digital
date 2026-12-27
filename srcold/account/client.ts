/**
 * The page's side of the optional account: who is signed in, and keeping the
 * saved decks in step with the account (merge.ts decides, this moves the
 * bytes). One store for the whole page. The decks in localStorage stay the
 * ones the game uses, so nothing here has to work for the game to be played.
 */
import { newCustomDeckId, storedEntries, subscribeCustomDecks, writeEntries } from '../data/customDecks';
import { loadFavoriteDecks, saveFavoriteDecks } from '../data/deckPrefs';
import { applyResponse, freshState, needsFullPull, nextChanges, pendingChanges, withoutRoom } from './merge';
import { AccountError, AccountInfo, SIGN_IN_RETURNS, SignInMethod, SignInReturn, SignInWay, SyncRequest, SyncResponse, toSyncDeck } from './protocol';
import { clearSyncState, loadSyncState, noteSignedOut, saveSyncState } from './syncState';

export type Provider = Exclude<SignInMethod, 'email'>;

export interface AccountView {
  /** 'off': this site has no accounts, or hasn't answered yet. */
  phase: 'off' | 'out' | 'in';
  turnstileKey?: string;
  providers: Provider[];
  id?: string;
  ways: SignInWay[];
  sync: 'idle' | 'syncing' | 'failed';
  /** When the decks were last in step, this visit. */
  syncedAt: number | null;
  /** The decks here last synced with another account: nothing syncs until the player says to add them. */
  otherAccount: boolean;
  /** New decks the account has no room for. */
  full: number;
  /** Saved decks that can't be synced (far too large, or damaged). */
  unsyncable: number;
  /** The page has just come back from Google or Discord: how it went, until the player has seen it. */
  back: SignInReturn | null;
}

const START: AccountView = { phase: 'off', providers: [], ways: [], sync: 'idle', syncedAt: null, otherAccount: false, full: 0, unsyncable: 0, back: null };

let view = START;
const listeners = new Set<() => void>();
export const accountView = () => view;
export function subscribeAccount(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function update(change: Partial<AccountView>) {
  view = { ...view, ...change };
  listeners.forEach(l => l());
}

/** Nobody is signed in here, on a site that has accounts. */
function showSignedOut() {
  noteSignedOut();
  update({ ...START, phase: 'out', id: undefined, turnstileKey: view.turnstileKey, providers: view.providers, back: view.back });
}

type Answer<T> = { ok: true; value: T } | { ok: false; error: AccountError | 'offline' };

async function call<T>(action: string, body?: unknown): Promise<Answer<T>> {
  try {
    const res = await fetch(`/api/account${action && `/${action}`}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const value = (await res.json()) as T & { error?: AccountError };
    return res.ok ? { ok: true, value } : { ok: false, error: value.error ?? 'server' };
  } catch {
    return { ok: false, error: 'offline' };
  }
}

/** Asks the site who is signed in, then syncs. A site without accounts (or a local one with no Worker) leaves everything off. */
export async function refreshAccount(): Promise<void> {
  const res = await call<AccountInfo>('');
  if (!res.ok || res.value.enabled !== true) return;
  const { account, turnstileKey, providers = [] } = res.value;
  update({ turnstileKey, providers });
  if (!account) {
    showSignedOut();
    return;
  }
  const state = loadSyncState();
  // This device's account became part of another: its decks are there already
  const joined = !!state && account.joined.includes(state.account);
  const otherAccount = !!state && !joined && state.account !== account.id && Object.keys(state.base).length > 0;
  if (!otherAccount && state?.account !== account.id) saveSyncState(freshState(account.id));
  else if (state?.signedOut && !otherAccount) saveSyncState({ ...state, signedOut: undefined });
  update({ phase: 'in', id: account.id, ways: account.ways, otherAccount });
  await syncNow();
}

/** Rounds one sync may take: a big first upload goes in batches of MAX_CHANGES, and a conflict's copy goes up in a round of its own. */
const MAX_ROUNDS = 12;

async function syncRounds(account: string): Promise<boolean> {
  const full = new Set<string>();
  // Past the day's allowance for saving, the account's decks still come down
  let onlyFetch = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const state = loadSyncState();
    if (!state || state.account !== account) return false;
    const entries = storedEntries();
    withoutRoom(entries, state).forEach(id => full.add(id));
    const sent = onlyFetch ? [] : nextChanges(entries, state, full);
    const res = await call<SyncResponse>('sync', { account, since: needsFullPull(entries, state) ? 0 : Math.max(0, state.cursor), changes: sent } satisfies SyncRequest);
    if (!res.ok) {
      if (res.error === 'limit' && sent.length > 0) {
        onlyFetch = true;
        continue;
      }
      // Signed out elsewhere, or another tab signed in as someone else
      if (res.error === 'signed-out' || res.error === 'account') showSignedOut();
      return false;
    }
    if (res.value.version < state.cursor) {
      // The account was put back to an earlier day: these numbers describe decks it may not have
      if (!saveSyncState(freshState(account))) return false;
      continue;
    }
    res.value.full.forEach(id => full.add(id));
    // Read again: a deck may have been saved or deleted here while the request was out
    const now = loadSyncState();
    if (!now || now.account !== account || (now.signedOut && !state.signedOut)) return false;
    const before = storedEntries();
    const merged = applyResponse(before, now, sent, res.value, newCustomDeckId);
    if (Object.keys(merged.replaced).length > 0) saveFavoriteDecks([...new Set(loadFavoriteDecks().map(id => merged.replaced[id] ?? id))]);
    // The decks first: numbers without the decks they describe would look like decks someone lost
    if (JSON.stringify(merged.entries) !== JSON.stringify(before) && !writeQuietly(merged.entries)) return false;
    if (!saveSyncState(merged.state)) return false;
    withoutRoom(merged.entries, merged.state).forEach(id => full.add(id));
    const left = pendingChanges(merged.entries, merged.state).filter(c => !full.has(c.id));
    if (left.length === 0) {
      update({ full: full.size, unsyncable: merged.entries.filter(e => !toSyncDeck(e)).length });
      return true;
    }
    if (onlyFetch) return false;
  }
  return false;
}

let writing = false;
function writeQuietly(entries: unknown[]): boolean {
  writing = true;
  try {
    return writeEntries(entries);
  } finally {
    writing = false;
  }
}

let running: Promise<boolean> | null = null;
let again = false;

/** Brings the decks here and in the account in step. Calls made while one is running become one more run after it. Says whether they are in step now. */
export function syncNow(): Promise<boolean> {
  const account = view.id;
  if (view.phase !== 'in' || view.otherAccount || !account) return Promise.resolve(false);
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    let ok: boolean;
    do {
      again = false;
      update({ sync: 'syncing' });
      const rounds = () => syncRounds(account).catch(() => false);
      // Two tabs syncing at once would each answer for the other's half-done work
      ok = await (typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request('netrunner-deck-sync', rounds) : rounds());
      if (view.phase === 'in') update(ok ? { sync: 'idle', syncedAt: Date.now() } : { sync: 'failed' });
    } while (again && view.phase === 'in');
    return ok && view.phase === 'in';
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Reads how a trip to Google or Discord ended off the address, once. */
function takeReturn() {
  const url = new URL(window.location.href);
  const back = SIGN_IN_RETURNS.find(r => r === url.searchParams.get('account'));
  if (!back) return;
  url.searchParams.delete('account');
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
  update({ back });
}
/** The player has seen how the trip ended. */
export const clearReturn = () => {
  if (view.back) update({ back: null });
};

/** Starts the account for this page: now, when a deck is saved or deleted, and when the player comes back to the tab or online. Returns a stop. */
export function startAccount(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stopDecks = subscribeCustomDecks(() => {
    if (writing) return;
    clearTimeout(timer);
    timer = setTimeout(() => void syncNow(), 800);
  });
  const onVisible = () => {
    if (document.visibilityState === 'visible') void (view.phase === 'in' ? syncNow() : refreshAccount());
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('online', onVisible);
  takeReturn();
  void refreshAccount();
  return () => {
    clearTimeout(timer);
    stopDecks();
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('online', onVisible);
  };
}

export const requestCode = (email: string, robot: string | null) => call<{ ok: true }>('code', { email, robot });

/** Leaves for Google or Discord; the page comes back to `/?account=...`. `add`: another way into the account signed in, not a new sign-in. */
export async function leaveFor(provider: Provider, add: boolean): Promise<Answer<{ url: string }>> {
  const res = await call<{ url: string }>('start', { provider, add });
  if (res.ok) window.location.assign(res.value.url);
  return res;
}

export async function verifyCode(code: string, add = false): Promise<Answer<{ ok: true; result?: SignInReturn }>> {
  const res = await call<{ ok: true; result?: SignInReturn }>('verify', { code, add, account: add ? view.id : undefined });
  if (res.ok) {
    await refreshAccount();
    if (res.value.result) update({ back: res.value.result });
  }
  return res;
}

/** The player agreed to add this device's decks, last synced with another account, to this one. */
export async function addDecksToThisAccount(): Promise<void> {
  if (!view.id) return;
  saveSyncState(freshState(view.id));
  update({ otherAccount: false });
  await syncNow();
}

/** Takes away a way to sign in (the server keeps the last one). Returns what went wrong, if anything. */
export async function removeSignInWay(way: string): Promise<AccountError | 'offline' | null> {
  const res = await call<{ ways: SignInWay[] }>('remove-way', { account: view.id, way });
  if (res.ok) update({ ways: res.value.ways });
  return res.ok ? null : res.error;
}

/** Ends the account's sign-ins everywhere but here. */
export const signOutOthers = async (): Promise<boolean> => (await call('sign-out-others', { account: view.id })).ok;

/**
 * Signs out. With `removeDecks`, takes the decks the account surely holds off
 * this device; anything else stays, and 'kept' says so. Without it they stay,
 * with their sync numbers, so signing in again picks up where it left off.
 */
export async function signOut(removeDecks: boolean): Promise<'out' | 'kept' | 'failed'> {
  const account = view.id;
  const inStep = removeDecks && (await syncNow());
  const res = await call('sign-out', {});
  if (!res.ok && res.error !== 'signed-out') return 'failed';
  const state = loadSyncState();
  // An answer of 'signed-out' can mean the account is gone, and these the only copies
  if (inStep && res.ok && state && state.account === account) {
    const unsent = new Set(pendingChanges(storedEntries(), state).map(c => c.id));
    const held = (e: unknown) => {
      const id = toSyncDeck(e)?.id;
      return !!id && id in state.base && !unsent.has(id);
    };
    if (writeQuietly(storedEntries().filter(e => !held(e)))) clearSyncState();
  }
  showSignedOut();
  return removeDecks && storedEntries().length > 0 ? 'kept' : 'out';
}

/** Erases the account on the server. The decks on this device stay. */
export async function deleteAccount(): Promise<boolean> {
  const res = await call('delete', { account: view.id });
  if (!res.ok) return false;
  clearSyncState();
  showSignedOut();
  return true;
}
