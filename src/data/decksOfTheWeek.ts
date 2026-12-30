import type { ImportResult } from './deckImport';
import { nrdbCardLookup, parseNrdbDeck, resolveImport } from './deckImport';
import { loadNrdbCards } from './nrdbCards';

/**
 * NetrunnerDB's decks of the week for the import window: the ones we have
 * every card for. The lists and their card codes come from our Worker
 * (worker/decksOfTheWeek.ts), which keeps a copy.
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
  deck: NonNullable<ImportResult['deck']>;
  result: ImportResult;
}

export const DOTW_URL = 'https://netrunnerdb.com/en/decklists/dotw';
/** How far back the import window goes; a page is 30 decks, about seven months. */
export const DOTW_PAGES = 10;

/** The fully playable decks on one page of the list, newest first. Throws when the page can't be loaded. */
export async function fetchWeekPage(page: number, fetchFn: typeof fetch = fetch): Promise<WeekDeck[]> {
  const res = await fetchFn(`/api/decks-of-the-week?page=${page}`);
  if (!res.ok) throw new Error(`The server answered ${res.status}`);
  const { decks } = (await res.json()) as DecksOfTheWeek;
  // A code we don't have can be a reprint of a card we do. With NetrunnerDB down, decks listed under our own codes still show
  const lookup = await loadNrdbCards(fetchFn).catch(() => nrdbCardLookup(async () => new Response('', { status: 503 })));
  const playable: WeekDeck[] = [];
  for (const d of decks) {
    const result = resolveImport(await parseNrdbDeck(d, lookup));
    if (!result.deck || !result.playable) continue;
    if (d.author) result.deck.credit = d.author;
    playable.push({ ...d, url: `https://netrunnerdb.com/en/decklist/${d.id}`, deck: result.deck, result });
  }
  return playable;
}

const loaded = new Map<number, Promise<WeekDeck[]>>();

/** fetchWeekPage, once per page for this visit; a failed load is tried again on the next call. */
export function loadWeekPage(page: number): Promise<WeekDeck[]> {
  let result = loaded.get(page);
  if (!result) {
    result = fetchWeekPage(page);
    loaded.set(page, result);
    result.catch(() => loaded.delete(page));
  }
  return result;
}
