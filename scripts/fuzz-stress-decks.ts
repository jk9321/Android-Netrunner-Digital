/**
 * Fuzz-only stress decks for a new card set: every card of the set on its side, so the engine fuzzer reaches the
 * cards no published list plays yet (RULE-ENGINE-FUZZER, RULE-READ-NEW-SET). Never in a picker and not in the tier 1
 * pool (FUZZ_DECKS): play them with the fuzzer's --decks option, e.g. --decks ph-stress-thule,ph-stress-nova.
 * Not built to be legal: two copies of each card (three of each agenda, so the agenda density stays near a real
 * deck's), plus Hedge Fund / Sure Gamble so both sides have money.
 */
import type { DeckList } from '../src/data/decks';
import PARHELION from '../src/data/parhelion-cards.json';

interface CardRow {
  title: string;
  side_code: string;
  type_code: string;
}

function setDeck(rows: CardRow[], id: string, side: 'corp' | 'runner', identity: string, money: string): DeckList {
  const cards: Record<string, number> = { [money]: 3 };
  for (const c of rows) if (c.side_code === side && c.type_code !== 'identity') cards[c.title] = c.type_code === 'agenda' ? 3 : 2;
  return { id, name: `Parhelion stress (${identity.split(':')[0]})`, side, identity, cards, source: 'custom' };
}

const ph = PARHELION as CardRow[];
const phIds = ph.filter(c => c.type_code === 'identity');

/** One Corp stress deck per Parhelion Corp identity, one Runner stress deck per Parhelion Runner identity. */
export const FUZZ_STRESS_DECKS: DeckList[] = phIds.map(i => {
  const side = i.side_code === 'corp' ? 'corp' : 'runner';
  const short = i.title.split(':')[0].split(' ')[0].normalize('NFD').toLowerCase().replace(/[^a-z]/g, '');
  return setDeck(ph, `ph-stress-${short}`, side, i.title, side === 'corp' ? 'Hedge Fund' : 'Sure Gamble');
});
