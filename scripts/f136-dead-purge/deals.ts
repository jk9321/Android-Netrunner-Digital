/** F136: the g1 and NRDB g1 deals as corp-losses plays them (games=1: seed 1000 + (pairing - 1) * 10 + 1). */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ALL_DECKS as SHIPPED_DECKS } from '../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../nrdb-test-decks';

export type Deal = { pool: string; seed: number; corp: any; runner: any };
export function poolDeals(name: 'g1' | 'nrdb'): Deal[] {
  const decks = name === 'g1' ? SHIPPED_DECKS : [...SHIPPED_DECKS, ...NRDB_TEST_DECKS].filter(d => ['vp-', 'lib-'].some(p => d.id.startsWith(p)));
  const out: Deal[] = [];
  let pairing = 0;
  for (const c of decks.filter(d => d.side === 'corp'))
    for (const r of decks.filter(d => d.side === 'runner')) {
      pairing++;
      out.push({ pool: name, seed: 1000 + (pairing - 1) * 10 + 1, corp: c, runner: r });
    }
  return out;
}
