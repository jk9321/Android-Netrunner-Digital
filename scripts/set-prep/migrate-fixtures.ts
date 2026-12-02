/**
 * One-time rewrite of test fixtures into today's state shape (set-prep run/turn flags, 2026-12-02; brief
 * netrunner-ai/set-prep/flags-brief.md, red team B2). Walks every JSON file under the given folders (default: tests),
 * runs migrateState on every object that looks like a GameState (has corp, runner and activeRun keys), and writes the
 * file back only if something changed, keeping its indentation and final newline. Idempotent.
 *   npx vite-node scripts/set-prep/migrate-fixtures.ts [dir ...] [--check]
 * --check: write nothing, exit 1 if any file would change (tests/fixturesMigrated.test.ts does the same per file).
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { migrateTree } from '../../src/core/migrateState';

const args = process.argv.slice(2);
const check = args.includes('--check');
const dirs = args.filter(a => !a.startsWith('--'));
const files: string[] = [];
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (p.replace(/\\/g, '/').endsWith('fixtures/set-prep')) continue; // the old-shape copies the migration test reads
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.json')) files.push(p);
  }
};
for (const d of dirs.length ? dirs : ['tests']) walk(d);

let changed = 0;
for (const f of files) {
  const text = readFileSync(f, 'utf8');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    continue;
  }
  const out = migrateTree(data);
  if (out === data) continue;
  changed++;
  if (check) {
    console.log(`old shape: ${f}`);
    continue;
  }
  const indent = /^[[{]\n( +)/.exec(text)?.[1].length ?? 0;
  writeFileSync(f, JSON.stringify(out, null, indent || undefined) + (text.endsWith('\n') ? '\n' : ''));
}
console.log(`${files.length} JSON files, ${changed} ${check ? 'in the old shape' : 'rewritten'}`);
if (check && changed) process.exit(1);
