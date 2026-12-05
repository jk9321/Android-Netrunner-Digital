/**
 * Learned round 1 part 2 step 0: the pools (scripts only, never src/data).
 *   r1     the round 1 training pool's deals (scripts/learn/proofs/common.ts poolDeals: its seeds) whose Corp deck holds a
 *          stopper (LEO as identity, Proprionegation, The Red Room, Perfect Recall, Event Horizon, B-1001): 9 decks x 23.
 *   extra  U8's test-only Perfect Recall copy of Totes Undefeated Leo (no pool deck holds Perfect Recall) against every
 *          pool Runner, and a second seed of the decks with the stoppers whose start values step 0 measures (The Red Room,
 *          Event Horizon, Perfect Recall), so their kept-and-used-later counts are not one seed's.
 */
import type { DeckList } from '../../src/data/decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';
import { poolDeals } from '../learn/proofs/common';

const leo = NRDB_TEST_DECKS.find(d => d.id === 'vp-totes-undefeated-leo')!;
const prCards: Record<string, number> = { ...leo.cards };
delete prCards['The Red Room'];
delete prCards['Anoetic Void'];
prCards['Perfect Recall'] = 3;

/** U8's copy (scripts/untangle/u8-decks.ts at archive/ai-untangle-u8-count). */
export const PERFECT_RECALL_DECK: DeckList = { ...leo, id: 'u8-perfect-recall', name: 'U8 Perfect Recall (test-only)', credit: `${leo.credit}; U8 count copy: The Red Room x2 and Anoetic Void x1 swapped for Perfect Recall x3`, cards: prCards };

const STOP_TITLES = ['LEO Construction', 'Proprionegation', 'The Red Room', 'Perfect Recall', 'Event Horizon', 'B-1001'];
const holdsStopper = (d: DeckList) => [d.identity, ...Object.keys(d.cards)].some(t => STOP_TITLES.some(s => t.startsWith(s)));

export interface Deal {
  pool: string;
  seed: number;
  corp: DeckList;
  runner: DeckList;
}

export function stopDeals(): Deal[] {
  const all = poolDeals();
  const out: Deal[] = all.filter(d => holdsStopper(d.corp as DeckList)).map(d => ({ pool: 'r1', seed: d.seed, corp: d.corp as DeckList, runner: d.runner as DeckList }));
  const runners = [...new Map(all.map(d => [d.runner.id, d.runner as DeckList])).values()];
  const deck = (id: string) => (id === PERFECT_RECALL_DECK.id ? PERFECT_RECALL_DECK : (all.find(d => d.corp.id === id)!.corp as DeckList));
  let seed = 8001;
  for (const r of runners) out.push({ pool: 'extra', seed: seed++, corp: PERFECT_RECALL_DECK, runner: r });
  seed = 9001;
  for (const id of ['vp-totes-undefeated-leo', 'vp-de-profundis', 'vp-zwift-deth', PERFECT_RECALL_DECK.id]) for (const r of runners) out.push({ pool: 'extra', seed: seed++, corp: deck(id), runner: r });
  return out;
}
