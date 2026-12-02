/**
 * Untangle U8 step 0: the stopper pool's decks (scripts only, never src/data). No test deck holds Perfect Recall, so one
 * test-only list is made here from Totes Undefeated Leo (NRDB): its 2 The Red Room and 1 Anoetic Void swapped for 3
 * Perfect Recall (an upgrade of the same influence-free Vantage Point pool). The stopper pool plays each Corp deck that
 * holds a stopper against every Runner deck once.
 */
import type { DeckList } from '../../src/data/decks';
import { ALL_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';

const leo = NRDB_TEST_DECKS.find(d => d.id === 'vp-totes-undefeated-leo')!;
const prCards: Record<string, number> = { ...leo.cards };
delete prCards['The Red Room'];
delete prCards['Anoetic Void'];
prCards['Perfect Recall'] = 3;

export const U8_PERFECT_RECALL: DeckList = { ...leo, id: 'u8-perfect-recall', name: 'U8 Perfect Recall (test-only)', credit: `${leo.credit}; U8 count copy: The Red Room x2 and Anoetic Void x1 swapped for Perfect Recall x3`, cards: prCards };

export const U8_DECKS: DeckList[] = [...ALL_DECKS, ...NRDB_TEST_DECKS, U8_PERFECT_RECALL];

/** Corp decks holding a stopper (LEO as identity, Proprionegation, The Red Room, Perfect Recall, Event Horizon, B-1001). */
export const STOPPER_CORPS = ['core-agency', 'vp-totes-undefeated-leo', 'u8-perfect-recall', 'vp-de-profundis', 'vp-zwift-deth', 'lib-steal-a-stoke', 'lib-a-teia-startup', 'vp-reflections-on-the-past', 'core-hidden-funds'];

export function stopperDeals(): { seed: number; corpDeck: string; runnerDeck: string }[] {
  const runners = U8_DECKS.filter(d => d.side === 'runner');
  const out: { seed: number; corpDeck: string; runnerDeck: string }[] = [];
  let seed = 8001;
  for (const id of STOPPER_CORPS) {
    const c = U8_DECKS.find(d => d.id === id);
    if (!c) throw new Error(`u8: no deck ${id}`);
    for (const r of runners) out.push({ seed: seed++, corpDeck: c.name, runnerDeck: r.name });
  }
  return out;
}
