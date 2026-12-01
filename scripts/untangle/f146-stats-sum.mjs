/**
 * Sums scripts/untangle/f146-stats.ts's deal lines (bars 4 and 5): deals with any difference (answer, hold cache stats,
 * work meter), and the totals on both trees.
 *
 *   node scripts/untangle/f146-stats-sum.mjs out/*.txt
 */
import { readFileSync } from 'node:fs';

const deals = [];
const errors = [];
let cut = 0;
for (const f of process.argv.slice(2))
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'deal') deals.push(x);
    if (x.kind === 'error') errors.push(x);
    if (x.kind === 'cut') cut++;
  }
const by = p => deals.filter(d => d.pool === p);
const sum = (list, side, k) => list.reduce((s, d) => s + d[side][k], 0);
for (const [label, list] of [['all', deals], ...[...new Set(deals.map(d => d.pool))].map(p => [p, by(p)])]) {
  const diff = list.filter(d => d.first);
  const sd = list.filter(d => d.statsDiff);
  const wd = list.filter(d => d.workDiff);
  console.log(`${label}: ${list.length} deals, ${list.reduce((s, d) => s + d.answers, 0)} agent answers compared; answer differences ${diff.length} deals, hold cache stats differences ${sd.length} deals (${list.reduce((s, d) => s + d.statsDiff, 0)} answers), work differences ${wd.length} deals (${list.reduce((s, d) => s + d.workDiff, 0)} answers)`);
  for (const k of ['asked', 'searched', 'work', 'worked', 'capped', 'mains']) console.log(`  ${k}: base ${sum(list, 'totBase', k)}, branch ${sum(list, 'totBranch', k)}`);
  for (const d of [...diff, ...sd, ...wd].slice(0, 10)) console.log('  DIFF', d.pool, d.seed, JSON.stringify(d.first ?? d.firstStats ?? d.firstWork));
}
console.log(`errors ${errors.length}, cut ${cut}`);
for (const e of errors.slice(0, 5)) console.log('  ERROR', e.pool, e.seed, (e.error ?? '').split('\n')[0]);
