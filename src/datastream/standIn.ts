/**
 * A decklist for an opponent who keeps theirs hidden: a blend of our lists for their faction, of the size the page counts.
 * Every card the page shows is swapped in, and lists that hold the cards shown count more in the rest.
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

/** How many times as much a list counts for being for their very identity, and for each different card shown that it holds. */
const SAME_IDENTITY = 3;
const HOLDS_SEEN = 3;

const typeOf = (id: string): string => ourCard({ card_id: id })?.type_code ?? '';

/** The guess for this page: `before`, the last page's, with the cards shown since put in and the rest blended again. */
export function standIn(view: DsView, before: StandIn | null): StandIn {
  const side: SideCode = view.you === 'corp' ? 'runner' : 'corp';
  const { corp, runner, servers } = view;
  const open = [...corp.score_area, ...runner.score_area, ...view.archives, ...servers.flatMap(s => [...s.ice, ...s.root]), ...runner.rig, ...runner.heap, ...(view.play_area ?? []), ...(view.removed ?? []), ...(view.hosted ?? []), ...(view.run?.accessing ? [view.run.accessing] : [])];
  const shown = new Map(open.filter(c => c.card_id && ourCard(c)?.side_code === side).map(c => [c.oid, c.card_id!]));
  const identity = view[side].identity[0].card_id!;
  const size = shown.size + open.filter(c => !c.card_id).length + (side === 'corp' ? corp.hq_count + corp.rd_count : runner.grip_count + runner.stack_count);
  const deck: DsDeck = before ? structuredClone(before.deck) : { identity, cards: blend(side, identity, [], size).map(card_id => ({ card_id, count: 1 })) };
  const seen = new Set(before?.seen);
  const used = new Set<number>();
  for (const id of shown.values()) {
    let at = deck.cards.findIndex((c, i) => c.card_id === id && !used.has(i));
    if (at < 0) {
      const spare = deck.cards.map((_, i) => i).filter(i => !used.has(i)).sort((a, b) => Number(seen.has(a)) - Number(seen.has(b)));
      at = spare.find(i => typeOf(deck.cards[i].card_id) === typeOf(id)) ?? spare[0];
      deck.cards[at].card_id = id;
    }
    used.add(at);
    seen.add(at);
  }
  if (seen.size > (before?.seen.length ?? 0)) refill(deck, seen, blend(side, identity, [...seen].map(i => deck.cards[i].card_id), deck.cards.length));
  return { deck, seen: [...seen] };
}

/**
 * The places not seen yet take the cards of `wanted` that the seen ones don't account for. A place keeps its type, since a
 * facedown card on the table may stand on it, and its card where that is still wanted.
 */
function refill(deck: DsDeck, seen: Set<number>, wanted: string[]): void {
  const left = [...wanted];
  const take = (id: string) => {
    const at = left.indexOf(id);
    if (at >= 0) left.splice(at, 1);
    return at >= 0;
  };
  for (const i of seen) take(deck.cards[i].card_id);
  const open = deck.cards.map((c, i) => ({ c, i })).filter(({ c, i }) => !seen.has(i) && !take(c.card_id));
  for (const { c } of open) {
    const next = left.find(id => typeOf(id) === typeOf(c.card_id));
    if (next && take(next)) c.card_id = next;
  }
}

/**
 * `size` cards, each at the copies our lists hold of it on average, so the guess has ice, breakers and agendas in the
 * shares such decks have. The averages are fractions: going through each type's cards in order, a copy goes in each time
 * their sum passes the next half, so a card only few lists play still gets its turn and the same page gives the same guess.
 */
function blend(side: SideCode, identity: string, seen: string[], size: number): string[] {
  const theirs = ourCard({ card_id: identity });
  const lists = betaDefaultDecks().filter(d => identitySide(d) === side).map(d => ({ cards: dsDeck(d).cards, of: findCardByTitle(d.identity) }));
  const near = lists.filter(l => l.of?.faction_code === theirs?.faction_code);
  const copies = new Map<string, number>();
  for (const { cards, of } of near.length ? near : lists) {
    const held = new Set(cards.map(c => c.card_id));
    const weight = (of?.code === theirs?.code ? SAME_IDENTITY : 1) * HOLDS_SEEN ** [...new Set(seen)].filter(id => held.has(id)).length;
    for (const c of cards) copies.set(c.card_id, (copies.get(c.card_id) ?? 0) + weight * c.count);
  }
  const total = [...copies.values()].reduce((sum, n) => sum + n, 0);
  const ordered = [...copies].sort(([a, n], [b, m]) => typeOf(a).localeCompare(typeOf(b)) || m - n || a.localeCompare(b));
  const out: string[] = [];
  let sum = 0;
  for (const [id, n] of ordered) {
    sum += (n / total) * size;
    while (out.length < size && out.length + 0.5 <= sum) out.push(id);
  }
  while (out.length < size) out.push(ordered[0][0]);
  return out;
}
