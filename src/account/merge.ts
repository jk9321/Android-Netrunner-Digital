/**
 * How this browser's saved decks and the account's become one set. Pure: no
 * storage, no network (src/account/client.ts does both).
 *
 * The account numbers every version of a deck (`rev`). For each deck the
 * browser remembers the revision it last had in step and a fingerprint of the
 * contents then (`base`), so each side's changes show without any clock.
 *
 * A deck is deleted only where someone pressed Delete: the browser keeps a
 * marker until the account has heard, and the account keeps its own for good.
 * A deck that is merely missing here is fetched again. When one side edited
 * and the other deleted, the edit stays; when both edited, both stay.
 */
import { DeckChange, DeckRecord, MAX_CHANGES, MAX_DECKS, SyncDeck, SyncResponse, toSyncDeck } from './protocol';

export interface SyncState {
  /** The account these numbers belong to. */
  account: string;
  /** The account version this browser has seen; -1: never synced. */
  cursor: number;
  base: Record<string, { rev: number; hash: string }>;
  /** Decks deleted here that the account hasn't heard about, with the revision they had (0: never uploaded). */
  deleted: Record<string, number>;
  /** Nobody is signed in to the account here, so deletions aren't meant for it. */
  signedOut?: true;
}

export const freshState = (account: string): SyncState => ({ account, cursor: -1, base: {}, deleted: {} });

/** A deck's contents without its id, the same whatever order its cards were added in. */
function contents(deck: SyncDeck): string {
  return JSON.stringify([
    deck.name,
    deck.side,
    deck.identity,
    Object.entries(deck.cards).sort(([a], [b]) => (a < b ? -1 : 1)),
    deck.format ?? '',
    deck.credit ?? '',
    (deck.missing ?? []).map(m => [m.title, m.count, m.set ?? '']),
  ]);
}

/** A 64-bit fingerprint (two 32-bit FNV-1a runs): tells versions apart, protects nothing. */
export function deckHash(deck: SyncDeck): string {
  const s = contents(deck);
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

const localDecks = (entries: unknown[]) => new Map(entries.map(toSyncDeck).flatMap(d => (d ? [[d.id, d] as const] : [])));

/** A deck this browser had in step is gone without a Delete (cleared or overwritten storage): fetch everything again. */
export function needsFullPull(entries: unknown[], state: SyncState): boolean {
  const present = new Set(entries.map(e => (e as { id?: unknown } | null)?.id));
  return Object.keys(state.base).some(id => !present.has(id) && !(id in state.deleted));
}

/** What the account hasn't heard from this browser. */
export function pendingChanges(entries: unknown[], state: SyncState): DeckChange[] {
  const local = localDecks(entries);
  const changes: DeckChange[] = [];
  for (const [id, deck] of local) {
    const base = state.base[id];
    if (!base || base.hash !== deckHash(deck)) changes.push({ id, base: base?.rev ?? 0, deck });
  }
  for (const [id, rev] of Object.entries(state.deleted)) {
    if (rev > 0 && !local.has(id)) changes.push({ id, base: rev, deck: null });
  }
  return changes;
}

/** New decks the account has no room for, going by what this browser knows of it: sending them would only use up the day's allowance. */
export function withoutRoom(entries: unknown[], state: SyncState): string[] {
  if (state.cursor < 0) return [];
  const pending = pendingChanges(entries, state);
  const room = MAX_DECKS - Object.keys(state.base).length + pending.filter(c => !c.deck).length;
  return pending
    .filter(c => c.base === 0)
    .slice(Math.max(0, room))
    .map(c => c.id);
}

/** The next request's changes, without those the account has refused; new decks go last, so any number of them can't hold up an edit. The first sync only fetches, so copies already in the account aren't uploaded again. */
export const nextChanges = (entries: unknown[], state: SyncState, refused: ReadonlySet<string>): DeckChange[] =>
  state.cursor < 0
    ? []
    : pendingChanges(entries, state)
        .filter(c => !refused.has(c.id))
        .sort((a, b) => Number(a.base === 0) - Number(b.base === 0))
        .slice(0, MAX_CHANGES);

const SUFFIX = ' (from this device)';
/** The name of a deck kept beside the version that took its place. */
export const copyName = (name: string) => (name.endsWith(SUFFIX) ? name : name + SUFFIX);

export interface Merged {
  entries: unknown[];
  state: SyncState;
  /** Decks dropped here because the account had an exact copy under another id: old id -> kept id. */
  replaced: Record<string, string>;
}

/**
 * Takes in the account's answer. `entries` and `state` are what the browser
 * holds now, which may have moved on since `sent` left.
 */
export function applyResponse(entries: unknown[], state: SyncState, sent: DeckChange[], res: SyncResponse, newId: () => string): Merged {
  const out = [...entries];
  const base = { ...state.base };
  const deleted = { ...state.deleted };
  const replaced: Record<string, string> = {};
  const first = state.cursor < 0;
  const local = localDecks(entries);
  const present = new Set(entries.map(e => (e as { id?: unknown } | null)?.id));
  const indexOf = (id: string) => out.findIndex(e => (e as { id?: unknown } | null)?.id === id);
  const put = (r: DeckRecord & { deck: SyncDeck }) => {
    const entry = { ...r.deck, source: 'custom' };
    const at = indexOf(r.id);
    if (at < 0) out.push(entry);
    else out[at] = entry;
    base[r.id] = { rev: r.rev, hash: deckHash(r.deck) };
  };
  const drop = (id: string) => {
    const at = indexOf(id);
    if (at >= 0) out.splice(at, 1);
  };

  const sentById = new Map(sent.map(c => [c.id, c]));
  for (const [id, rev] of Object.entries(res.accepted)) {
    const change = sentById.get(id);
    if (!change) continue;
    if (change.deck) {
      base[id] = { rev, hash: deckHash(change.deck) };
      // Deleted here while the upload was on its way: the deletion goes next
      if (id in deleted) deleted[id] = rev;
    } else {
      delete deleted[id];
      // Saved here again meanwhile: goes up as an edit of the deletion
      if (present.has(id)) base[id] = { rev, hash: '' };
      else delete base[id];
    }
  }

  // The account has no trace of these: a deck goes up as a new one, and a deletion is done
  for (const id of res.unknown) {
    delete base[id];
    if (sentById.get(id)?.deck === null) delete deleted[id];
  }

  const takenCopies = new Set<string>();
  for (const r of res.records) {
    if (r.id in res.accepted) continue;
    const mine = local.get(r.id);
    const was = base[r.id];
    if (!r.deck) {
      if (mine && was?.hash !== deckHash(mine)) {
        // Edited here, deleted there: the edit stays
        base[r.id] = { rev: r.rev, hash: '' };
      } else {
        if (mine) drop(r.id);
        delete base[r.id];
      }
      delete deleted[r.id];
      continue;
    }
    const record = { ...r, deck: r.deck };
    if (!mine) {
      // An entry under this id that can't be synced is left alone
      if (present.has(r.id)) continue;
      // Deleted here, and unchanged there: the deletion is still to be sent
      if (deleted[r.id] === r.rev) continue;
      delete deleted[r.id];
      if (first) {
        const hash = deckHash(record.deck);
        const copy = [...local.values()].find(d => !takenCopies.has(d.id) && !base[d.id] && !res.records.some(o => o.id === d.id) && deckHash(d) === hash);
        if (copy) {
          takenCopies.add(copy.id);
          out[indexOf(copy.id)] = { ...record.deck, source: 'custom' };
          base[r.id] = { rev: r.rev, hash };
          replaced[copy.id] = r.id;
          continue;
        }
      }
      put(record);
      continue;
    }
    const mineHash = deckHash(mine);
    if (mineHash === was?.hash || mineHash === deckHash(record.deck)) put(record);
    else if (was?.rev !== r.rev) {
      // Edited in both places: the account's version keeps the id, this one becomes a new deck
      const at = indexOf(r.id);
      put(record);
      out.splice(at + 1, 0, { ...mine, id: newId(), name: copyName(mine.name), source: 'custom' });
    }
  }
  return { entries: out, state: { account: state.account, cursor: res.version, base, deleted }, replaced };
}
