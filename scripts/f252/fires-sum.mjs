// Sums scripts/f252/fires.ts output: node scripts/f252/fires-sum.mjs <files or dirs>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = process.argv.slice(2).flatMap(p => (statSync(p).isDirectory() ? readdirSync(p).map(f => join(p, f)) : [p]));
const deals = [];
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const x = JSON.parse(line);
      if (x.kind === 'deal') deals.push(x);
    } catch {
      /* not a record */
    }
  }
const sum = (k, f = d => d[k]) => deals.reduce((n, d) => n + f(d), 0);
const withRoute = deals.filter(d => d.routeAsks > 0);
console.log(`deals ${deals.length} (errors ${deals.filter(d => d.error).length}); with a route card installed at some Corp decision: ${withRoute.length}`);
console.log(`Corp asks ${sum('asks')}, moved ${sum('moved')} (${(sum('moved') / Math.max(1, deals.length)).toFixed(2)} a game)`);
console.log(`on route boards: asks ${sum('routeAsks')}, moved ${sum('routeMoved')}; Archives ice picked base ${sum('', d => d.archIce.base)}, tip ${sum('', d => d.archIce.tip)}`);
console.log(`per route game: moved ${(sum('routeMoved') / Math.max(1, withRoute.length)).toFixed(2)}, Archives ice tip ${(sum('', d => d.archIce.tip) / Math.max(1, withRoute.length)).toFixed(2)} vs base ${(sum('', d => d.archIce.base) / Math.max(1, withRoute.length)).toFixed(2)}`);
const ms = { base: sum('', d => d.ms.base), tip: sum('', d => d.ms.tip) };
console.log(`Corp ms base ${Math.round(ms.base)}, tip ${Math.round(ms.tip)} (x${(ms.tip / Math.max(1, ms.base)).toFixed(3)})`);
for (const d of deals) for (const m of d.movedList ?? []) console.log(`  ${d.seed} ${d.corp} T${m.T} ${m.m} route=${m.route} archIce=${m.archIce} | base ${m.base} | tip ${m.tip}`);
