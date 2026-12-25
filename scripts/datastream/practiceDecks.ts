/** Our decklist for one of Datastream's practice pages, which give none: counted from the page. */
import type { DsDeck, DsPage } from '../../src/datastream/page';

interface Lane { cards: { card_id: string; count: number }[] }
export type Practice = { game: { id: string }; view: DsPage['view'] & { telemetry?: { lanes: Lane[] } }; log: DsPage['log']; outcome?: unknown };

/** Our decklist as the page's own count of our cards gives it. */
export function deckOf(view: Practice['view']): DsDeck {
  const n = new Map<string, number>();
  for (const c of (view.telemetry?.lanes ?? []).flatMap(l => l.cards)) n.set(c.card_id, (n.get(c.card_id) ?? 0) + c.count);
  return { identity: view[view.you].identity[0].card_id!, cards: [...n].map(([card_id, count]) => ({ card_id, count })) };
}
