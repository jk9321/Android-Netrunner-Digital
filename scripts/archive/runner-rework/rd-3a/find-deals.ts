/* eslint-disable @typescript-eslint/no-explicit-any */
// R-D 3a: which recorded deals give the Runner a run-beginning prompt card (Alarm Clock, Trick Shot, Aircheck, Beta Build) or Shred/Knickknack/Baker
import { readFileSync } from 'node:fs';
import { ALL_DECKS } from '../../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../../nrdb-test-decks';
const P = [...ALL_DECKS, ...NRDB_TEST_DECKS] as any[];
const CODES: Record<string, string> = { 'Alarm Clock': 'alarm', 'Trick Shot': 'trick', Aircheck: 'aircheck', 'Beta Build': 'betaBuild', Shred: 'shred', 'O’Brian': 'knick', Baker: 'baker', 'Hannah "Wheels"': 'hannah' };
for (const [pool, f] of [['batch', 'scripts/runner-rework/cp2-speed/deals-46375938025.json'], ['nrdb', 'scripts/runner-rework/cp2-speed/deals-46377390531.json']]) {
  const recs = JSON.parse(readFileSync(f, 'utf8'));
  const by: Record<string, number[]> = {};
  for (const d of recs) {
    const rd = P.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    const names = Object.keys(rd?.cards ?? {}).join('|');
    for (const [c, n] of Object.entries(CODES)) if (names.includes(c)) (by[n] ??= []).push(d.seed);
  }
  console.log(pool, recs.length, Object.entries(by).map(([k, v]) => `${k}: ${v.length} (${v.slice(0, 8).join(',')})`).join(' | '));
}
