/**
 * What the site's Worker (worker/decksOfTheWeek.ts) and the import window agree
 * on. No imports: the card data and deck lists must stay out of the Worker.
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

export const DOTW_URL = 'https://netrunnerdb.com/en/decklists/dotw';
/** How far back the import window goes; a page is 30 decks, about seven months. */
export const DOTW_PAGES = 10;
