// Untangle U1d bar 2: sums scripts/archive/untangle/u1d-tallies.ts. The bar: every deal `same` (the base's and the branch's
// `reply` and `planner` tallies equal), 0 errors. Prints the totals per tree and the deals that differ.
//   node scripts/archive/untangle/u1d-tallies-sum.mjs <dir with out/ or the .txt files>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
const dir = statSync(join(root, 'out'), { throwIfNoEntry: false }) ? join(root, 'out') : root;
const deals = [];
const fatal = [];
for (const f of readdirSync(dir, { recursive: true }).map(String)) {
  if (!f.endsWith('.txt')) continue;
  for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!l.startsWith('{')) continue;
    const o = JSON.parse(l);
    if (o.kind === 'deal') deals.push(o);
    if (o.kind === 'fatal') fatal.push(o.error);
  }
}
const add = (into, from) => {
  for (const [k, v] of Object.entries(from ?? {})) into[k] = (into[k] ?? 0) + v;
};
const tot = { base: { reply: {}, planner: {} }, branch: { reply: {}, planner: {} } };
let errors = 0;
for (const d of deals)
  for (const t of ['base', 'branch']) {
    if (d[t]?.error) errors++;
    add(tot[t].reply, d[t]?.reply);
    add(tot[t].planner, d[t]?.planner);
  }
const differ = deals.filter(d => !d.same);
console.log(`deals ${deals.length}; same ${deals.length - differ.length}; differ ${differ.length}; errors ${errors}; fatal ${fatal.length}`);
for (const t of ['base', 'branch']) console.log(`${t}: reply ${JSON.stringify(tot[t].reply)} planner ${JSON.stringify(tot[t].planner)}`);
for (const d of differ.slice(0, 20)) console.log(`DIFFER ${d.pool} ${d.seed}: base ${JSON.stringify(d.base)} branch ${JSON.stringify(d.branch)}`);
for (const f of fatal.slice(0, 5)) console.log(`FATAL ${f}`);
console.log(differ.length === 0 && errors === 0 && fatal.length === 0 ? 'BAR 2: PASS' : 'BAR 2: FAIL');
