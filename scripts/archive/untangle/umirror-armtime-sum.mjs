// Untangle U-M fail split: sums scripts/archive/untangle/umirror-armtime.ts.
//   node scripts/archive/untangle/umirror-armtime-sum.mjs <dir with the shard .txt files>
// Per pool and arm: Corp decision time by kind against the tip (arm/tip - 1 per deal, the deal the unit, with its SE),
// the total seconds, and the arm's picks unlike the tip's per game. The tip's own time against the parent is the lockstep's.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [dir] = process.argv.slice(2);
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt')) files.push(p);
  }
};
walk(dir);
const rows = [];
for (const f of files)
  for (const l of readFileSync(f, 'utf8').split('\n'))
    if (l.startsWith('{"kind"'))
      try {
        rows.push(JSON.parse(l));
      } catch {
        /* a cut line */
      }
const deals = rows.filter(r => r.kind === 'deal');
const errors = rows.filter(r => r.kind === 'error');
const mean = xs => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const se = xs => (xs.length > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - mean(xs)) ** 2, 0) / (xs.length - 1) / xs.length) : 0);
const arms = rows.find(r => r.kind === 'start')?.arms?.map(([n]) => n) ?? [];
console.log(`U-M arm time: ${deals.length} deals (${files.length} files), ${errors.length} errors, ${rows.filter(r => r.kind === 'cut').length} cut, ${deals.filter(d => d.late).length} late; arms ${arms.join(', ')}`);
for (const pool of [...new Set(deals.map(d => d.pool)), 'all']) {
  const P = pool === 'all' ? deals : deals.filter(d => d.pool === pool);
  console.log(`\n== ${pool}: ${P.length} deals`);
  const kinds = [...new Set(P.flatMap(d => Object.keys(d.dec)))].sort();
  for (const k of kinds) {
    const tipS = P.reduce((a, d) => a + (d.dec[k]?.tip?.[1] ?? 0), 0) / 1000;
    const n = P.reduce((a, d) => a + (d.dec[k]?.tip?.[0] ?? 0), 0);
    const parts = arms.map(a => {
      const armS = P.reduce((x, d) => x + (d.dec[k]?.[a]?.[1] ?? 0), 0) / 1000;
      const r = P.filter(d => d.dec[k]?.tip?.[1] > 0).map(d => d.dec[k][a][1] / d.dec[k].tip[1] - 1);
      const diffs = P.reduce((x, d) => x + (d.diff?.[k]?.[a] ?? 0), 0);
      return `${a} ${armS.toFixed(0)} s, ${(100 * mean(r)).toFixed(1)}% ± ${(100 * se(r)).toFixed(1)}, ${(diffs / P.length).toFixed(2)} diffs a game`;
    });
    console.log(`  corp:${k.padEnd(7)} n ${String(n).padStart(6)}  tip ${tipS.toFixed(0)} s | ${parts.join(' | ')}`);
  }
}
for (const e of errors.slice(0, 5)) console.log(`ERROR ${e.pool} ${e.seed}: ${e.error.slice(0, 300)}`);
