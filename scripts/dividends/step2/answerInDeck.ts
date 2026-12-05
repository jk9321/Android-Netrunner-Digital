/**
 * For holdSum's 'likely' windows (the server holds because the Runner's rig has no way in): does the Runner's DECK LIST
 * (public to the Corp, RULE-HIDDEN-INFO) hold a breaker, not installed, of the type of an ice on that server that its rig
 * cannot break? Read from card types only (Fracter / Decoder / Killer by Barrier / Code Gate / Sentry, AI any), so it
 * says whether the grip could hold the answer, never whether it does. Events that bypass or break are not read.
 *   npx vite-node scripts/dividends/step2/answerInDeck.ts -- out/s*.jsonl
 * Prints one JSON line per window: seed, card, server ice, uncovered ice types, deck answers not installed.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from 'node:fs';
import { ALL_DECKS } from '../../nsg-sample-decks';
import { NRDB_TEST_DECKS } from '../../nrdb-test-decks';

const CARDS: any[] = ['system-gateway', 'elevation', 'liberation', 'parhelion', 'vantage-point'].flatMap(n => {
  const j = JSON.parse(readFileSync(`src/data/${n}-cards.json`, 'utf8'));
  return Array.isArray(j) ? j : (j.data ?? Object.values(j));
});
const byTitle = new Map(CARDS.map(c => [c.title, c]));
const kw = (t: string): string => byTitle.get(t)?.keywords ?? '';
const TYPES = ['Barrier', 'Code Gate', 'Sentry'];
const BREAKS: Record<string, string> = { Fracter: 'Barrier', Decoder: 'Code Gate', Killer: 'Sentry' };
const breaks = (t: string): string[] => {
  const k = kw(t);
  if (!/Icebreaker/.test(k)) return [];
  if (/\bAI\b/.test(k)) return TYPES;
  return Object.entries(BREAKS).filter(([b]) => k.includes(b)).map(([, ty]) => ty);
};
const DECKS = [...ALL_DECKS, ...NRDB_TEST_DECKS];
for (const f of process.argv.slice(2))
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{"kind":"deal"')) continue;
    const d = JSON.parse(line);
    const deck = DECKS.find(x => x.side === 'runner' && x.name === d.runnerDeck);
    for (const w of d.windows) {
      if (!w.hold0.holds) continue;
      const ice: string[] = w.picture.ice.map((t: string) => t.replace(/\(u\)$/, ''));
      const iceTypes = [...new Set(ice.flatMap(t => TYPES.filter(ty => kw(t).includes(ty))))];
      const rig: string[] = w.picture.runner.rig;
      const rigTypes = new Set(rig.flatMap(breaks));
      const uncovered = iceTypes.filter(ty => !rigTypes.has(ty));
      const answers = Object.keys(deck?.cards ?? {}).filter(t => !rig.includes(t) && breaks(t).some(ty => uncovered.includes(ty)));
      console.log(JSON.stringify({ seed: d.seed, card: w.card, ice, iceTypes, rig: rig.filter(t => breaks(t).length), uncovered, answers, net: w.net }));
    }
  }
