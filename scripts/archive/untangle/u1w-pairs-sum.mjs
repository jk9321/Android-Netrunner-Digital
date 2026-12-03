// Untangle U1w bar 4: u1w-pairs.ts's records read. Paired leaf (the Corp wins 1, the Runner 0, unfinished 0.5), the
// capped pick against the uncapped pick and against the ladder's first; SE by fire (a fire's re-deals are one cluster).
//   node scripts/archive/untangle/u1w-pairs-sum.mjs <dir of shard .txt files> [--heavy batch:1321,batch:1141,...]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const pairs = [];
const errors = [];
let done = 0;
let start = null;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let x;
    try {
      x = JSON.parse(line);
    } catch {
      continue;
    }
    if (x.kind === 'pair') pairs.push(x);
    else if (x.kind === 'error') errors.push(x);
    else if (x.kind === 'done') done++;
    else if (x.kind === 'start') start = x;
  }
}
const dk = x => `${x.pool}:${x.seed}`;
const seen = new Set();
const P = pairs.filter(x => !seen.has(`${dk(x)}:${x.step}:${x.r}`) && seen.add(`${dk(x)}:${x.step}:${x.r}`));
console.log(`shards done ${done}${start ? ` of ${start.shards}` : ''}; fires ${start?.fires ?? '?'}, re-deals ${start?.R ?? '?'}; pairs ${P.length}; errors ${errors.length}`);
for (const e of errors.slice(0, 5)) console.log(`  error ${dk(e)} s${e.step} r${e.r}: ${String(e.error).split('\n')[0]}`);
const fired = P.filter(x => x.picks.cap.capped);
console.log(`the fresh capped Corp capped on ${fired.length} of ${P.length} (the game's Corp did, step 0b); picks: cap = unc on ${P.filter(x => x.same.capUnc).length}, cap = lad on ${P.filter(x => x.same.capLad).length}`);

function read(rows, b, title) {
  const ok = rows.filter(x => x.conts.cap.leaf !== null && x.conts[b].leaf !== null);
  if (!ok.length) return console.log(`  ${title}: no pairs`);
  // Clusters: one fire's re-deals
  const by = new Map();
  for (const x of ok) {
    const k = `${dk(x)}:${x.step}`;
    const v = by.get(k) ?? [];
    v.push(x.conts.cap.leaf - x.conts[b].leaf);
    by.set(k, v);
  }
  const sums = [...by.values()].map(v => [v.reduce((a, b) => a + b, 0), v.length]);
  const n = ok.length;
  const mean = sums.reduce((a, [s]) => a + s, 0) / n;
  const g = sums.length;
  const se = g > 1 ? Math.sqrt((g / (g - 1)) * sums.reduce((a, [s, m]) => a + (s - mean * m) ** 2, 0)) / n : NaN;
  const diff = ok.filter(x => x.conts.cap.leaf !== x.conts[b].leaf).length;
  console.log(`  ${title}: ${(mean * 100).toFixed(1)} ± ${(se * 100).toFixed(1)} points (pairs ${n}, fires ${g}, leaves that differ ${diff})${mean + 2 * se < 0 ? '  <- mean + 2 SE < 0: to Jeff with the time it buys' : ''}`);
}
console.log('\nCapped pick against (Corp leaf, points of win rate):');
read(P, 'unc', 'the uncapped pick');
read(P, 'lad', "the ladder's first");
const heavy = (arg('--heavy', '') || '').split(',').filter(Boolean);
if (heavy.length) {
  console.log(`\nThe heaviest games apart (${heavy.join(', ')}):`);
  for (const h of heavy) {
    const rows = P.filter(x => dk(x) === h);
    console.log(` ${h}: ${rows.length} pairs`);
    read(rows, 'unc', '  vs uncapped');
    read(rows, 'lad', '  vs ladder first');
  }
  const rest = P.filter(x => !heavy.includes(dk(x)));
  console.log(` the rest: ${rest.length} pairs`);
  read(rest, 'unc', '  vs uncapped');
  read(rest, 'lad', '  vs ladder first');
}
const ms = k => P.reduce((a, x) => a + x.picks[k].ms, 0) / Math.max(1, P.length);
console.log(`\nask time per fire (fresh Corp): capped ${(ms('cap') / 1000).toFixed(1)} s, uncapped ${(ms('unc') / 1000).toFixed(1)} s, ladder ${(ms('lad') / 1000).toFixed(1)} s`);
