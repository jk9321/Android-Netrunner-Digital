/** Datastream's cards as ours: by title (both sides take titles from NetrunnerDB), else by its id, the title as a slug. */
import { ALL_CARDS, type CardDefinition } from '../core';
import { findCardByTitle, normalizeTitle } from '../data/deckImport';

/** Our definition of a Datastream card, or undefined when our game doesn't have it. */
export function ourCard(card: { card_id?: string; title?: string }): CardDefinition | undefined {
  if (card.title) return findCardByTitle(card.title);
  return card.card_id ? BY_SLUG.get(card.card_id.replace(/_/g, '')) : undefined;
}

const BY_SLUG = new Map(ALL_CARDS.map(c => [normalizeTitle(c.title), c]));
