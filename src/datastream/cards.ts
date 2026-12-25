/** Datastream's cards as ours: by title (both sides take titles from NetrunnerDB), else by its id, the title as a slug. */
import { ALL_CARDS, type CardDefinition } from '../core';
import type { DeckList } from '../data/decks';
import { findCardByTitle, normalizeTitle } from '../data/deckImport';
import type { DsDeck } from './page';

/** Our definition of a Datastream card, or undefined when our game doesn't have it. */
export function ourCard(card: { card_id?: string; title?: string }): CardDefinition | undefined {
  if (card.title) return findCardByTitle(card.title);
  return card.card_id ? BY_SLUG.get(card.card_id.replace(/_/g, '')) : undefined;
}

const BY_SLUG = new Map(ALL_CARDS.map(c => [normalizeTitle(c.title), c]));

/** The site's id for a title: its words in lower case joined by underscores, apostrophes and trademark signs left out. */
export const cardIdOf = (title: string): string =>
  title
    .replace(/[™®'’ʼ]/g, '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

/** A decklist of ours as the site gives one. */
export function dsDeck(deck: DeckList): DsDeck {
  const id = (title: string) => cardIdOf(findCardByTitle(title)!.title);
  return { identity: id(deck.identity), cards: Object.entries(deck.cards).map(([title, count]) => ({ card_id: id(title), count })) };
}
