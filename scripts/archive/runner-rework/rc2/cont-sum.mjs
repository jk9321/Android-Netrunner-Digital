// R-C2 Part 3 bar 2: sums scripts/runner-rework/rc2/cont.ts shards (the port of cp2-o/cont-sum.mjs). Per arm and site (the
// arm's families whose term fired in the base Runner's own ranking or prompt answer in the call where the base and the arm
// answered differently; `other` where none did: noise), the pairs' Runner points less Corp points at the game's end,
// del - keep: mean, SE, and the bar (a loss is mean + 2 SE < 0). Runner wins beside it; each arm's sites pooled too (`*`).
//   node scripts/archive/runner-rework/rc2/cont-sum.mjs <dir with the shard .txt files> [--list]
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
const times = [];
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
    else if (j.kind === 'time') times.push(j.s);
    else if (j.kind === 'start') starts++;
    else if (j.kind === 'done') done++;
  }
}
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
const ng = deals.length;
console.log(`shards started ${starts}, done ${done}; games ${ng} (stopped with an engine error ${deals.filter(d => d.err).length}), errors ${errors.length}`);
const arms = [...new Set(deals.flatMap(d => Object.keys(d.differ ?? {})).concat(pairs.map(p => p.arm)))].sort();
console.log(`Runner asks ${sum(deals, d => d.asked ?? 0)}; per arm, answers that differ (a game) / pairs played: ${arms.map(a => `${a} ${sum(deals, d => d.differ?.[a] ?? 0)} (${(sum(deals, d => d.differ?.[a] ?? 0) / Math.max(1, ng)).toFixed(2)}) / ${pairs.filter(p => p.arm === a).length}`).join('; ')}`);
const fires = {};
for (const d of deals) for (const [k, v] of Object.entries(d.perSite ?? {})) fires[k] = (fires[k] ?? 0) + v;
const margin = c => c.rs - c.cs;
const groups = {};
for (const p of pairs) for (const s of [p.site, `${p.arm}:*`]) (groups[s] ??= []).push(p);
console.log('\narm:site | differing answers | pairs (both played out) | del - keep, Runner points less Corp | SE | mean + 2 SE | Runner wins del / keep | verdict');
for (const [site, ps] of Object.entries(groups).sort()) {
  const ok = ps.filter(p => !p.ck.err && !p.cdel.err);
  const xs = ok.map(p => margin(p.cdel) - margin(p.ck));
  const n = xs.length;
  const mean = n ? sum(xs, x => x) / n : 0;
  const sd = n > 1 ? Math.sqrt(sum(xs, x => (x - mean) ** 2) / (n - 1)) : 0;
  const se = n ? sd / Math.sqrt(n) : 0;
  const wins = side => ok.filter(p => p[side].winner === 'runner').length;
  const verdict = n < 2 ? 'too few pairs' : mean + 2 * se < 0 ? 'LOSS (mean + 2 SE < 0)' : 'no loss at 2 SE';
  console.log(`${site} | ${fires[site] ?? '-'} | ${n} (errors ${ps.length - n}) | ${mean.toFixed(3)} | ${se.toFixed(3)} | ${(mean + 2 * se).toFixed(3)} | ${wins('cdel')} / ${wins('ck')} | ${verdict}`);
}
// The pairs by the families that fired anywhere in the call (the planner's playouts too), for the arm's own family
console.log('\nBy `deep` (the family fired anywhere in the call, rollouts included), arm:yes/no | pairs | mean | SE');
for (const a of arms) {
  for (const yes of [true, false]) {
    const ps = pairs.filter(p => p.arm === a && !p.ck.err && !p.cdel.err && (p.deep ?? []).length > 0 === yes);
    if (!ps.length) continue;
    const xs = ps.map(p => margin(p.cdel) - margin(p.ck));
    const mean = sum(xs, x => x) / xs.length;
    const se = xs.length > 1 ? Math.sqrt(sum(xs, x => (x - mean) ** 2) / (xs.length - 1)) / Math.sqrt(xs.length) : 0;
    console.log(`${a}:${yes ? 'fired' : 'none'} | ${ps.length} | ${mean.toFixed(3)} | ${se.toFixed(3)}`);
  }
}
times.sort((a, b) => a - b);
if (times.length) console.log(`\nseconds a source game: mean ${(sum(times, x => x) / times.length).toFixed(1)}, p95 ${times[Math.floor(0.95 * (times.length - 1))]}, max ${times[times.length - 1]}`);
if (list) for (const p of pairs.slice(0, 200)) console.log(JSON.stringify(p).slice(0, 400));
for (const e of errors.slice(0, 5)) console.log('error', JSON.stringify(e).slice(0, 300));
