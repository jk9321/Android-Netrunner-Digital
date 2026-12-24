/** Decklists for Datastream's practice pages, which give none: ours counted from the page, a stand-in for the opponent's. */
import type { SideCode } from '../../src/core';
import { identitySide, STARTER_DECKS } from '../../src/data/decks';
import { ourCard } from '../../src/datastream/cards';
import type { DsDeck, DsPage } from '../../src/datastream/page';
import { dsDeck } from '../../tests/datastream/mirror';

interface Lane { cards: { card_id: string; count: number }[] }
export type Practice = { game: { id: string }; view: DsPage['view'] & { telemetry?: { lanes: Lane[] } }; log: DsPage['log']; outcome?: unknown };

/** Our decklist as the page's own count of our cards gives it. */
export function deckOf(view: Practice['view']): DsDeck {
  const n = new Map<string, number>();
  for (const c of (view.telemetry?.lanes ?? []).flatMap(l => l.cards)) n.set(c.card_id, (n.get(c.card_id) ?? 0) + c.count);
  return { identity: view[view.you].identity[0].card_id!, cards: [...n].map(([card_id, count]) => ({ card_id, count })) };
}

/**
 * The practice pages keep the opponent's decklist hidden, which the bridge refuses. A stand-in of the right size does for
 * reading pages: our starter deck, a card changed for each one the page shows that it lacks (`seen` keeps those in).
 */
export function standIn(view: Practice['view'], deck: DsDeck | null, seen: Set<number>): DsDeck {
  const side: SideCode = view.you === 'corp' ? 'runner' : 'corp';
  const { corp, runner, servers } = view;
  const open = [...corp.score_area, ...runner.score_area, ...view.archives, ...servers.flatMap(s => [...s.ice, ...s.root]), ...runner.rig, ...runner.heap, ...(view.play_area ?? []), ...(view.removed ?? []), ...(view.hosted ?? []), ...(view.run?.accessing ? [view.run.accessing] : [])];
  const shown = new Map(open.filter(c => c.card_id && ourCard(c)?.side_code === side).map(c => [c.oid, c.card_id!]));
  if (!deck) {
    const facedown = open.filter(c => !c.card_id).length;
    const size = shown.size + facedown + (side === 'corp' ? corp.hq_count + corp.rd_count : runner.grip_count + runner.stack_count);
    const base = dsDeck(STARTER_DECKS.find(d => identitySide(d) === side)!).cards.flatMap(c => Array.from({ length: c.count }, () => c.card_id));
    deck = { identity: view[side].identity[0].card_id!, cards: Array.from({ length: size }, (_, i) => ({ card_id: base[i % base.length], count: 1 })) };
  }
  const left = [...shown.values()];
  const used = new Set<number>();
  for (const id of left) {
    let at = deck.cards.findIndex((c, i) => c.card_id === id && !used.has(i));
    if (at < 0) {
      const type = ourCard({ card_id: id })?.type_code;
      const spare = deck.cards.map((_, i) => i).filter(i => !used.has(i)).sort((a, b) => Number(seen.has(a)) - Number(seen.has(b)));
      at = spare.find(i => ourCard(deck!.cards[i])?.type_code === type) ?? spare[0];
      deck.cards[at].card_id = id;
    }
    used.add(at);
    seen.add(at);
  }
  return deck;
}
