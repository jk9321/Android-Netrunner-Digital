// R-C1 CP2 O bar 3: sums scripts/runner-rework/cp2-o/cont.ts shards. Per site (the base's override hooks hit in the call
// where the base and branch Runners answered differently; `other` where none did), the pairs' Runner points less Corp
// points at the game's end, del - keep: mean, SE, and the bar (the deletion stands unless mean + 2 SE < 0). Runner wins
// beside it. A site's rows are pooled over its card codes too (entry:*).
//   node scripts/runner-rework/cp2-o/cont-sum.mjs <dir with the shard .txt files> [--list]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const list = process.argv.includes('--list');
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(txt|json|out)$/.test(f)) files.push(p);
  }
};
walk(dir);
const pairs = [];
const deals = [];
const errors = [];
let starts = 0;
let done = 0;
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const i = line.indexOf('{"kind"');
    if (i < 0) continue;
    let j;
    try {
      j = JSON.parse(line.slice(i));
    } catch {
      continue;
    }
    if (j.kind === 'c') pairs.push(j);
    else if (j.kind === 'deal') deals.push(j);
    else if (j.kind === 'error') errors.push(j);
    else if (j.kind === 'start') starts++;
    else if (j.kind === 'done') done++;
  }
}
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
console.log(`shards started ${starts}, done ${done}; games ${deals.length} (stopped with an engine error ${deals.filter(d => d.err).length}), errors ${errors.length}`);
console.log(`Runner asks ${sum(deals, d => d.asked ?? 0)}, answers that differ ${sum(deals, d => d.differ ?? 0)}, pairs played ${pairs.length}`);
const fires = {};
for (const d of deals) for (const [k, v] of Object.entries(d.perSite ?? {})) fires[k] = (fires[k] ?? 0) + v;
const margin = c => c.rs - c.cs;
const groups = {};
for (const p of pairs) {
  const sites = [p.site, ...(p.site.startsWith('entry:') ? ['entry:*'] : [])];
  for (const s of sites) (groups[s] ??= []).push(p);
}
console.log('\nsite | differing answers | pairs (both played out) | del - keep, Runner points less Corp | SE | mean + 2 SE | Runner wins del / keep | verdict');
for (const [site, ps] of Object.entries(groups).sort()) {
  const ok = ps.filter(p => !p.ck.err && !p.cdel.err);
  const xs = ok.map(p => margin(p.cdel) - margin(p.ck));
  const n = xs.length;
  const mean = n ? sum(xs, x => x) / n : 0;
  const sd = n > 1 ? Math.sqrt(sum(xs, x => (x - mean) ** 2) / (n - 1)) : 0;
  const se = n ? sd / Math.sqrt(n) : 0;
  const wins = side => ok.filter(p => p[side].winner === 'runner').length;
  const verdict = n < 2 ? 'too few pairs' : mean + 2 * se < 0 ? 'RESTORE (L-48)' : 'deletion stands';
  console.log(`${site} | ${fires[site] ?? '-'} | ${n} (errors ${ps.length - n}) | ${mean.toFixed(3)} | ${se.toFixed(3)} | ${(mean + 2 * se).toFixed(3)} | ${wins('cdel')} / ${wins('ck')} | ${verdict}`);
}
if (list) for (const p of pairs.slice(0, 200)) console.log(JSON.stringify(p).slice(0, 400));
for (const e of errors.slice(0, 5)) console.log('error', JSON.stringify(e).slice(0, 300));
