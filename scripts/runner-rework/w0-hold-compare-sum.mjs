/**
 * Sums scripts/runner-rework/w0-hold-compare.ts (R-C1 W0 bar 2a): per pool, the deals, the serverHold calls, the distinct
 * calls compared whole against BASE's hold.ts, the differences and errors; the first differences shown.
 *
 *   node scripts/runner-rework/w0-hold-compare-sum.mjs <dir of shard outputs>
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('usage: w0-hold-compare-sum.mjs <dir>');
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt') && !f.startsWith('done-')) files.push(p);
  }
};
walk(dir);
const by = {};
const shown = [];
let errors = 0;
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.seed === undefined) continue;
    const p = (by[x.pool] ??= { deals: 0, calls: 0, distinct: 0, diffs: 0, errors: 0, dealsWithDiffs: 0 });
    p.deals++;
    p.calls += x.calls ?? 0;
    p.distinct += x.distinct ?? 0;
    p.diffs += x.diffs ?? 0;
    if (x.diffs) p.dealsWithDiffs++;
    if (x.kind === 'error') {
      p.errors++;
      errors++;
      if (shown.length < 10) shown.push({ pool: x.pool, seed: x.seed, error: x.error });
    }
    for (const d of x.first ?? []) if (shown.length < 10) shown.push({ pool: x.pool, seed: x.seed, ...d });
  }
console.log(`${files.length} shard files`);
for (const [pool, p] of Object.entries(by)) console.log(`${pool}: ${p.deals} deals, ${p.calls} serverHold calls, ${p.distinct} distinct compared, ${p.diffs} differences (${p.dealsWithDiffs} deals), ${p.errors} errors`);
const all = Object.values(by).reduce((a, p) => ({ distinct: a.distinct + p.distinct, diffs: a.diffs + p.diffs }), { distinct: 0, diffs: 0 });
console.log(`total: ${all.distinct} distinct compared, ${all.diffs} differences, ${errors} errors`);
for (const s of shown) console.log(JSON.stringify(s).slice(0, 600));
