/**
 * R-C1 S: writes the two fixtures tests/subroutinePrices.test.ts reads, from the tree it runs on (run on the base):
 *  - tests/fixtures/s/subroutine-facts.json: subroutineFacts of every label of the step 0 set (bar 3);
 *  - tests/fixtures/s/grid-hashes.json: one hash per label of its grid.ts rows (the three price readers on every cell).
 *   npx vite-node scripts/runner-rework/s/fixtures.ts -- write
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { subroutineFacts } from '../../../src/ai/subroutineCosts';
import { labelSet } from './labels';
import { gridRows } from './grid';

export const FACTS_FILE = 'tests/fixtures/s/subroutine-facts.json';
export const GRID_FILE = 'tests/fixtures/s/grid-hashes.json';

export const factsOfSet = (): Record<string, unknown> => Object.fromEntries(labelSet().map(l => [l.label, subroutineFacts(l.label)]));

/** Per label: the hash of its grid rows (cell key and the three readers' values), keyed by the label. */
export function gridHashes(): Record<string, string> {
  const labels = labelSet();
  const h = labels.map(() => createHash('sha256'));
  for (const row of gridRows()) {
    const tab = row.indexOf('\t');
    h[Number(row.slice(0, tab))].update(row.slice(tab + 1) + '\n');
  }
  return Object.fromEntries(labels.map((l, i) => [l.label, h[i].digest('hex').slice(0, 16)]));
}

if (process.argv.includes('write')) {
  mkdirSync('tests/fixtures/s', { recursive: true });
  writeFileSync(FACTS_FILE, JSON.stringify(factsOfSet(), null, 1) + '\n');
  writeFileSync(GRID_FILE, JSON.stringify(gridHashes(), null, 1) + '\n');
  console.log('wrote', FACTS_FILE, GRID_FILE);
}
