/* Reactive-Corp count (12-17): Corp card instance id -> [code, type] for each teacher deal (deals.tsv: seed corp runner). */
import { readFileSync, writeFileSync } from 'node:fs';
import { createInitialGameState } from '../../src/core';
import { cardDef } from '../../src/core/cards';
import { deckGameSetup } from '../../src/data/decks';
import { STANDARD_POOL_DECKS } from '../../src/data/testDecks/standardPool';

const [inp, out] = process.argv.slice(2).filter(a => a !== '--');
const decks = new Map(STANDARD_POOL_DECKS.map(d => [d.id, d]));
const res: Record<string, Record<string, [string, string]>> = {};
for (const line of readFileSync(inp, 'utf8').trim().split('\n')) {
  const [seed, c, r] = line.split('\t');
  const s = createInitialGameState(deckGameSetup(Number(seed), decks.get(c)!, decks.get(r)!));
  const m: Record<string, [string, string]> = {};
  for (const card of [...s.corp.rd, ...s.corp.hq, ...Object.values(s.corp.servers).flatMap(sv => [...sv.ice, ...sv.root])]) m[card.instanceId] = [card.cardCode, cardDef(card)?.type_code ?? '?'];
  res[seed] = m;
}
writeFileSync(out, JSON.stringify(res));
console.log(Object.keys(res).length);
