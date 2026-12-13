// Sums odds-recount shards (odds-*.json anywhere under the given dirs, or files) and prints each cell's rate.
//   node scripts/odds-recount/sum.mjs <dir or file> ...
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
const files = [];
const walk = p => (statSync(p).isDirectory() ? readdirSync(p).forEach(f => walk(join(p, f))) : /odds-\d+\.json$/.test(p) && files.push(p));
process.argv.slice(2).forEach(walk);
const tot = {};
for (const f of files) {
  const c = JSON.parse(readFileSync(f, 'utf8'));
  for (const [k, v] of Object.entries(c)) {
    if (typeof v === 'number') tot[k] = (tot[k] ?? 0) + v;
    else for (const [key, x] of Object.entries(v)) {
      const t = ((tot[k] ??= {})[key] ??= { n: 0, hit: 0, pred: 0 });
      t.n += x.n; t.hit += x.hit; t.pred += x.pred;
    }
  }
}
console.log(`shards ${files.length}, games ${tot.games}, Runner turns ${tot.runnerTurns}, Corp turns ${tot.corpTurns}, crashed ${tot.crashed}`);
for (const [k, v] of Object.entries(tot)) {
  if (typeof v === 'number') continue;
  console.log(`\n${k}`);
  for (const [key, x] of Object.entries(v).sort()) {
    const se = x.n > 1 ? Math.sqrt(Math.max(0, (x.hit / x.n) * (1 - x.hit / x.n)) / x.n) : 0;
    console.log(`  ${key.padEnd(46)} n ${String(x.n).padStart(6)}  real ${(x.hit / x.n).toFixed(3)} ± ${se.toFixed(3)}  AI ${(x.pred / x.n).toFixed(3)}`);
  }
}
console.log(JSON.stringify(tot));
