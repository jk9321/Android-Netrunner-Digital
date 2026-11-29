import { CardDefinition, CardInstance, CardTypeCode, SideCode } from '../core/types/card';
import { getCardScript, influenceCost } from '../core';
import { ALL_CARDS } from '../data/cards';
import type { DeckList } from '../data/decks';

export const TYPE_ORDER: Record<SideCode, CardTypeCode[]> = {
  corp: ['agenda', 'asset', 'upgrade', 'operation', 'ice'],
  runner: ['event', 'hardware', 'resource', 'program'],
};

export const TYPE_LABEL: Partial<Record<CardTypeCode, string>> = {
  agenda: 'Agendas',
  asset: 'Assets',
  upgrade: 'Upgrades',
  operation: 'Operations',
  ice: 'Ice',
  event: 'Events',
  hardware: 'Hardware',
  resource: 'Resources',
  program: 'Programs',
};

export const byTitle = new Map(ALL_CARDS.map(c => [c.title, c]));

/** Elevation cards whose abilities aren't in the engine yet (every System Gateway card is). */
export const unscripted = (c: CardDefinition) => c.pack_code !== 'sg' && !!c.text && !getCardScript(c.code);

export const typeRank = (c: CardDefinition) => TYPE_ORDER[c.side_code].indexOf(c.type_code);

/** A faceup stand-in for a card in the pool, for the popout and the inspect window. */
export const asInstance = (code: string): CardInstance => ({
  instanceId: `deckbuilder-${code}`,
  cardCode: code,
  isRezzed: true,
  advancementCounters: 0,
  tokens: {},
  hostedCardIds: [],
});

export const sortCards = (a: CardDefinition, b: CardDefinition) => typeRank(a) - typeRank(b) || a.title.localeCompare(b.title);

export type DeckSortKey = 'type' | 'cost' | 'influence' | 'title';

export function sortPoolCards(cards: CardDefinition[], sortKey: DeckSortKey, identity: CardDefinition): CardDefinition[] {
  const list = [...cards];
  if (sortKey === 'title') return list.sort((a, b) => a.title.localeCompare(b.title));
  if (sortKey === 'cost') {
    const costVal = (c: CardDefinition) => c.cost ?? c.advancement_cost ?? 99;
    return list.sort((a, b) => costVal(a) - costVal(b) || a.title.localeCompare(b.title));
  }
  if (sortKey === 'influence') {
    return list.sort((a, b) => influenceCost(identity, a) - influenceCost(identity, b) || sortCards(a, b));
  }
  return list.sort(sortCards);
}

/** Formats a deck as NetrunnerDB / jinteki.net compatible plain text (re-importable by ImportDeckModal). */
export function exportDeckText(deck: DeckList): string {
  const lines: string[] = [deck.name, '', deck.identity];
  const entries = Object.entries(deck.cards)
    .filter(([, count]) => count > 0)
    .map(([title, count]) => ({ title, count, def: byTitle.get(title) }));
  for (const t of TYPE_ORDER[deck.side]) {
    const group = entries
      .filter(e => e.def?.type_code === t)
      .sort((a, b) => a.title.localeCompare(b.title));
    if (group.length === 0) continue;
    const total = group.reduce((n, e) => n + e.count, 0);
    lines.push('', `${TYPE_LABEL[t]} (${total})`);
    for (const e of group) lines.push(`${e.count}x ${e.title}`);
  }
  return `${lines.join('\n')}\n`;
}

export interface DeckComposition {
  costCurve: { label: string; count: number }[];
  corpIce?: { barrier: number; codeGate: number; sentry: number; other: number; total: number };
  runnerRig?: { fracter: number; decoder: number; killer: number; ai: number; totalMu: number };
}

/** Computes a compact cost curve and Corp ice / Runner breaker & MU summary for the deckbuilder sidebar. */
export function deckComposition(defs: CardDefinition[], side: SideCode): DeckComposition {
  const buckets = [0, 0, 0, 0];
  for (const d of defs) {
    const c = d.cost;
    if (c === undefined || c === null) continue;
    if (c === 0) buckets[0]++;
    else if (c <= 2) buckets[1]++;
    else if (c <= 4) buckets[2]++;
    else buckets[3]++;
  }
  const costCurve = [
    { label: '0¢', count: buckets[0] },
    { label: '1-2¢', count: buckets[1] },
    { label: '3-4¢', count: buckets[2] },
    { label: '5+¢', count: buckets[3] },
  ];

  if (side === 'corp') {
    let barrier = 0;
    let codeGate = 0;
    let sentry = 0;
    let other = 0;
    let total = 0;
    for (const d of defs) {
      if (d.type_code !== 'ice') continue;
      total++;
      const kw = (d.keywords ?? '').toLowerCase();
      let matched = false;
      if (kw.includes('barrier')) { barrier++; matched = true; }
      if (kw.includes('code gate')) { codeGate++; matched = true; }
      if (kw.includes('sentry')) { sentry++; matched = true; }
      if (!matched) other++;
    }
    return { costCurve, corpIce: { barrier, codeGate, sentry, other, total } };
  }

  let fracter = 0;
  let decoder = 0;
  let killer = 0;
  let ai = 0;
  let totalMu = 0;
  for (const d of defs) {
    if (d.type_code !== 'program') continue;
    totalMu += d.memory_cost ?? 0;
    const kw = (d.keywords ?? '').toLowerCase();
    if (kw.includes('fracter')) fracter++;
    if (kw.includes('decoder')) decoder++;
    if (kw.includes('killer')) killer++;
    if (/\bai\b/.test(kw)) ai++;
  }
  return { costCurve, runnerRig: { fracter, decoder, killer, ai, totalMu } };
}

