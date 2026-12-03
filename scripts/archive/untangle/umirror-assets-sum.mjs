// Untangle U-M build, commit 3's reads: sums scripts/archive/untangle/umirror-assets.ts.
//   node scripts/archive/untangle/umirror-assets-sum.mjs <dir with the shard .txt files>
// Per pool: econ assets installed (bare), trashed by the Runner (bare), asset lines, Corp wins and points, each per game
// on both trees, and debt - tip paired by deal with its SE (the deal the unit).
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
const mean = xs => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const se = xs => (xs.length > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - mean(xs)) ** 2, 0) / (xs.length - 1) / xs.length) : 0);
const f3 = x => x.toFixed(3);
const deals = rows.filter(r => r.kind === 'deal');
const ok = deals.filter(d => d.tip && d.debt && !d.tip.err && !d.debt.err);
console.log(`U-M commit 3 reads: ${deals.length} deals (${files.length} files), ${deals.length - ok.length} with an error`);
for (const d of deals.filter(d => d.tip?.err || d.debt?.err).slice(0, 4)) console.log(`  ERROR ${d.pool} ${d.seed}: ${d.tip?.err ?? ''} ${d.debt?.err ?? ''}`);
const READS = {
  installed: g => g.installed,
  installedBare: g => g.installedBare,
  trashed: g => g.trashed,
  trashedBare: g => g.trashedBare,
  'trashed of installed': null,
  assetLines: g => g.assetLines,
  corpWin: g => (g.winner === 'corp' ? 1 : 0),
  corpPoints: g => g.cs,
  runnerPoints: g => g.rs,
  turns: g => g.T,
};
for (const pool of [...new Set(ok.map(d => d.pool)), 'all']) {
  const P = pool === 'all' ? ok : ok.filter(d => d.pool === pool);
  console.log(`\n== ${pool}: ${P.length} deals          tip (deleted)  debt (on)   debt - tip ± SE`);
  for (const [k, f] of Object.entries(READS)) {
    if (!f) {
      const sum = (t, x) => P.reduce((a, d) => a + d[t][x], 0);
      console.log(`  ${k.padEnd(22)} ${f3(sum('tip', 'trashed') / Math.max(1, sum('tip', 'installed'))).padStart(10)}  ${f3(sum('debt', 'trashed') / Math.max(1, sum('debt', 'installed'))).padStart(10)}`);
      continue;
    }
    const t = P.map(d => f(d.tip));
    const b = P.map(d => f(d.debt));
    const diff = P.map(d => f(d.debt) - f(d.tip));
    console.log(`  ${k.padEnd(22)} ${f3(mean(t)).padStart(10)}  ${f3(mean(b)).padStart(10)}   ${f3(mean(diff)).padStart(7)} ± ${f3(se(diff))}`);
  }
  const titles = { tip: {}, debt: {} };
  for (const d of P) for (const n of ['tip', 'debt']) for (const [c, v] of Object.entries(d[n].titles ?? {})) titles[n][c] = (titles[n][c] ?? 0) + v;
  for (const n of ['tip', 'debt'])
    console.log(`  trashed by title (${n}): ${Object.entries(titles[n]).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([c, v]) => `${c} ${v}`).join(', ')}`);
}
