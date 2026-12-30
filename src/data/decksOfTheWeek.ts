import type { ImportResult } from './deckImport';
import { nrdbCardLookup, parseNrdbDeck, resolveImport } from './deckImport';

/**
 * NetrunnerDB's decks of the week for the import window. The list and each
 * deck's card codes come from our Worker (worker/decksOfTheWeek.ts), which
 * keeps a copy; only cards outside our pool are looked up on NetrunnerDB.
 */

export interface WeekDecklist {
  /** NetrunnerDB's decklist id, as in its links. */
  id: string;
  name: string;
  author: string;
  /** Published, YYYY-MM-DD. */
  date: string;
  /** NetrunnerDB card code -> copies. */
  cards: Record<string, number>;
}

export interface DecksOfTheWeek {
  decks: WeekDecklist[];
}

export interface WeekDeck extends WeekDecklist {
  url: string;
  /** The identity as NetrunnerDB has it, which may not be in our pool. */
  identity?: string;
  result: ImportResult;
}

export const DOTW_URL = 'https://netrunnerdb.com/en/decklists/dotw';

/** The list, newest first, each deck matched to our cards. Throws when it can't be loaded. */
export async function fetchDecksOfTheWeek(fetchFn: typeof fetch = fetch): Promise<WeekDeck[]> {
  const res = await fetchFn('/api/decks-of-the-week');
  if (!res.ok) throw new Error(`The server answered ${res.status}`);
  const { decks } = (await res.json()) as DecksOfTheWeek;
  const lookup = nrdbCardLookup(fetchFn);
  return Promise.all(
    decks.map(async d => {
      const parsed = await parseNrdbDeck(d, lookup);
      const result = resolveImport(parsed);
      if (result.deck && d.author) result.deck.credit = d.author;
      return { ...d, url: `https://netrunnerdb.com/en/decklist/${d.id}`, identity: parsed.identity, result };
    }),
  );
}

let loaded: Promise<WeekDeck[]> | null = null;

/** The list, loaded once per page visit; a failed load is tried again on the next call. */
export function loadDecksOfTheWeek(): Promise<WeekDeck[]> {
  loaded ??= fetchDecksOfTheWeek().catch(e => {
    loaded = null;
    throw e;
  });
  return loaded;
}
