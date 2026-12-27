/**
 * What the browser and the site Worker say to each other about accounts and
 * saved decks (worker/accounts). Shared by both sides, so it imports no
 * engine and no card data: the Worker never judges whether a card exists,
 * which lets an old open tab carry decks with cards it doesn't know.
 */

/** A saved deck as it travels: the DeckList fields worth keeping (src/data/decks.ts). */
export interface SyncDeck {
  id: string;
  name: string;
  side: 'corp' | 'runner';
  identity: string;
  cards: Record<string, number>;
  format?: string;
  credit?: string;
  missing?: { title: string; count: number; set?: string }[];
}

/** One local change. `base` is the revision it was made on (0: the account has never had this deck); a null deck is a deletion. */
export interface DeckChange {
  id: string;
  base: number;
  deck: SyncDeck | null;
}

/** A deck as the account has it now; null: deleted. */
export interface DeckRecord {
  id: string;
  rev: number;
  deck: SyncDeck | null;
}

export interface SyncRequest {
  /** The account id the browser thinks it is syncing with. */
  account: string;
  /** Send back everything changed after this account version (0: everything). */
  since: number;
  changes: DeckChange[];
}

export interface SyncResponse {
  version: number;
  /** Changes that went in, with their new revision. */
  accepted: Record<string, number>;
  /** Decks changed since `since`, and the account's copy of every change sent. */
  records: DeckRecord[];
  /** New decks refused because the account holds MAX_DECKS. */
  full: string[];
  /** Changes to decks the account has never had, or has forgotten. */
  unknown: string[];
}

export type SignInMethod = 'email' | 'google' | 'discord';

/** One way into an account. An account has at most one of each kind, unless two accounts were joined. */
export interface SignInWay {
  /** Names it to the server; says nothing about the person. */
  id: string;
  method: SignInMethod;
  added: number;
}

export interface AccountInfo {
  /** False when this server has no accounts set up: the page then shows no sign-in at all. */
  enabled: boolean;
  /** The public key of the bot check, when there is one. */
  turnstileKey?: string;
  /** The buttons to offer beside email. */
  providers?: Exclude<SignInMethod, 'email'>[];
  /** `joined`: earlier accounts that became part of this one. */
  account?: { id: string; ways: SignInWay[]; joined: string[] };
}

/** How a trip to Google or Discord ended, as `/?account=...`. 'second': the account already has another of that kind. */
export const SIGN_IN_RETURNS = ['in', 'added', 'joined', 'second', 'cancelled', 'failed'] as const;
export type SignInReturn = (typeof SIGN_IN_RETURNS)[number];

export type AccountError =
  | 'email' // not an email address
  | 'wait' // this address was sent a code moments ago
  | 'limit' // too many codes for this address or connection today, or too many requests
  | 'busy' // the site's emails for today are used up
  | 'robot' // the bot check failed
  | 'send' // the email could not be sent
  | 'code' // wrong code
  | 'expired' // no code waiting, too old, or too many tries
  | 'recent' // a newer way to sign in was added only days ago
  | 'signed-out'
  | 'account' // the browser and the session disagree about the account
  | 'bad-request'
  | 'server';

export const MAX_DECKS = 100;
export const MAX_CHANGES = 50;
export const MAX_DECK_BYTES = 8_000;
export const MAX_SYNC_BYTES = MAX_CHANGES * (MAX_DECK_BYTES + 200);

const text = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
export const validDeckId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);

/** The deck in a saved or received value, with only the fields above, or null when it isn't one that can be synced. */
export function toSyncDeck(value: unknown): SyncDeck | null {
  if (!value || typeof value !== 'object') return null;
  const d = value as Record<string, unknown>;
  if (!validDeckId(d.id) || typeof d.name !== 'string' || d.name.length > 300 || !text(d.identity, 200)) return null;
  if (d.side !== 'corp' && d.side !== 'runner') return null;
  if (!d.cards || typeof d.cards !== 'object' || Array.isArray(d.cards)) return null;
  const cards = Object.entries(d.cards as Record<string, unknown>);
  if (!cards.every(([title, n]) => text(title, 200) && Number.isInteger(n) && (n as number) > 0 && (n as number) < 1000)) return null;
  const deck: SyncDeck = {
    id: d.id,
    name: d.name,
    side: d.side,
    identity: d.identity,
    cards: Object.fromEntries(cards) as Record<string, number>,
  };
  if (text(d.format, 40)) deck.format = d.format;
  if (text(d.credit, 300)) deck.credit = d.credit;
  if (Array.isArray(d.missing) && d.missing.length > 0) {
    const missing = d.missing.filter(m => m && text(m.title, 200) && Number.isInteger(m.count));
    if (missing.length > 0) deck.missing = missing.map(m => ({ title: m.title, count: m.count, ...(text(m.set, 200) ? { set: m.set } : {}) }));
  }
  return new TextEncoder().encode(JSON.stringify(deck)).length <= MAX_DECK_BYTES ? deck : null;
}
