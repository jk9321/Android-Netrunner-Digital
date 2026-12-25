/**
 * A decklist for an opponent who keeps theirs hidden: one of our lists for their identity, else for their faction, of the
 * size the page counts, with every card the page shows swapped in.
 */
import type { SideCode } from '../core';
import { betaDefaultDecks, identitySide } from '../data/decks';
import { findCardByTitle } from '../data/deckImport';
import { dsDeck, ourCard } from './cards';
import type { DsDeck, DsView } from './page';

/** The guess, one entry a copy. `seen`: the places in it that hold cards the page has shown, which stay. */
export interface StandIn {
  deck: DsDeck;
  seen: number[];
}

/** The guess for this page: `before`, the last page's, with the cards shown since put in. */
export function standIn(view: DsView, before: StandIn | null): StandIn {
  const side: SideCode = view.you === 'corp' ? 'runner' : 'corp';
  const { corp, runner, servers } = view;
  const open = [...corp.score_area, ...runner.score_area, ...view.archives, ...servers.flatMap(s => [...s.ice, ...s.root]), ...runner.rig, ...runner.heap, ...(view.play_area ?? []), ...(view.removed ?? []), ...(view.hosted ?? []), ...(view.run?.accessing ? [view.run.accessing] : [])];
  const shown = new Map(open.filter(c => c.card_id && ourCard(c)?.side_code === side).map(c => [c.oid, c.card_id!]));
  const deck = before ? structuredClone(before.deck) : guess(view, side, shown.size + open.filter(c => !c.card_id).length + (side === 'corp' ? corp.hq_count + corp.rd_count : runner.grip_count + runner.stack_count));
  const seen = new Set(before?.seen);
  const used = new Set<number>();
  for (const id of shown.values()) {
    let at = deck.cards.findIndex((c, i) => c.card_id === id && !used.has(i));
    if (at < 0) {
      const type = ourCard({ card_id: id })?.type_code;
      const spare = deck.cards.map((_, i) => i).filter(i => !used.has(i)).sort((a, b) => Number(seen.has(a)) - Number(seen.has(b)));
      at = spare.find(i => ourCard(deck.cards[i])?.type_code === type) ?? spare[0];
      deck.cards[at].card_id = id;
    }
    used.add(at);
    seen.add(at);
  }
  return { deck, seen: [...seen] };
}

function guess(view: DsView, side: SideCode, size: number): DsDeck {
  const identity = view[side].identity[0];
  const theirs = ourCard(identity);
  const lists = betaDefaultDecks().filter(d => identitySide(d) === side);
  const of = (d: (typeof lists)[number]) => findCardByTitle(d.identity);
  const base = lists.find(d => of(d)?.code === theirs?.code) ?? lists.find(d => of(d)?.faction_code === theirs?.faction_code) ?? lists[0];
  const copies = dsDeck(base).cards.flatMap(c => Array.from({ length: c.count }, () => c.card_id));
  return { identity: identity.card_id!, cards: Array.from({ length: size }, (_, i) => ({ card_id: copies[i % copies.length], count: 1 })) };
}
