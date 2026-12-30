import { CardLookup, findCardByTitle } from './deckImport';

/**
 * Every NetrunnerDB card, fetched in one request, for reading many decks at
 * once (the single import asks card by card: nrdbCardLookup in deckImport.ts).
 */

const API = 'https://netrunnerdb.com/api/2.0/public';

interface NrdbCard {
  code: string;
  title: string;
  pack_code: string;
  type_code: string;
}

/** A list from NetrunnerDB's public API (it allows cross-origin requests), with a few retries. */
export async function getNrdb<T>(fetchFn: typeof fetch, path: string): Promise<T[]> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetchFn(`${API}/${path}`);
    if (res.ok) return ((await res.json()) as { data?: T[] }).data ?? [];
    if (attempt >= 2 || res.status === 404 || res.status === 403) throw new Error(`NetrunnerDB answered ${res.status}`);
    await new Promise(r => setTimeout(r, 800 * 2 ** attempt));
  }
}

let loaded: Promise<CardLookup> | null = null;

/** Titles and sets for every card code, fetched once and kept for the page's lifetime. */
export function loadNrdbCards(fetchFn: typeof fetch = fetch): Promise<CardLookup> {
  loaded ??= Promise.all([getNrdb<NrdbCard>(fetchFn, 'cards'), getNrdb<{ code: string; name: string }>(fetchFn, 'packs')])
    .then(([cardList, packList]): CardLookup => {
      const cards = new Map(cardList.map(c => [c.code, c]));
      const packs = new Map(packList.map(p => [p.code, p.name]));
      return async code => {
        const card = cards.get(code);
        if (!card) return { title: `Card ${code}`, isIdentity: false };
        return { title: card.title, isIdentity: card.type_code === 'identity', set: findCardByTitle(card.title) ? undefined : packs.get(card.pack_code) };
      };
    })
    .catch(e => {
      loaded = null; // let a later try fetch again
      throw e;
    });
  return loaded;
}

/** Test hook: forget the cards. */
export function resetNrdbCards(): void {
  loaded = null;
}
