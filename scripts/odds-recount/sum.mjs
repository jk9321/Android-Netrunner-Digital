// Adds up the odds-recount shards and prints each cell's rate, the whole pool.
//   node scripts/odds-recount/sum.mjs <dir or file> ...
import { read } from './read.mjs';
const { files, all: tot } = read(process.argv.slice(2));
console.log(`shards ${files}, games ${tot.games}, Runner turns ${tot.runnerTurns}, Corp turns ${tot.corpTurns}, crashed ${tot.crashed}`);
for (const [k, v] of Object.entries(tot)) {
  if (typeof v === 'number') continue;
  console.log(`\n${k}`);
  for (const [key, x] of Object.entries(v).sort()) {
    const se = x.n > 1 ? Math.sqrt(Math.max(0, (x.hit / x.n) * (1 - x.hit / x.n)) / x.n) : 0;
    console.log(`  ${key.padEnd(46)} n ${String(x.n).padStart(6)}  real ${(x.hit / x.n).toFixed(3)} ± ${se.toFixed(3)}  AI ${(x.pred / x.n).toFixed(3)}`);
  }
}
