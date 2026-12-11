// Install-chain audit: sums scripts/fixes/r305/audit.ts. Bar: 0 diffs, 0 errors.
//   node scripts/fixes/r305/audit-sum.mjs <dir with the shard .txt files>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt') || f.endsWith('.jsonl')) files.push(p);
  }
};
walk(process.argv[2]);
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
const byPool = {};
for (const d of deals) {
  const p = (byPool[d.pool] ??= { deals: 0, asks: 0, pruned: 0, cut: 0, diffs: 0, ms: 0 });
  p.deals++;
  p.asks += d.asks;
  p.pruned += d.pruned;
  p.cut += d.cut;
  p.diffs += d.diffs.length;
  p.ms += d.ms;
}
const all = Object.values(byPool).reduce((a, p) => ({ deals: a.deals + p.deals, asks: a.asks + p.asks, pruned: a.pruned + p.pruned, cut: a.cut + p.cut, diffs: a.diffs + p.diffs, ms: a.ms + p.ms }), { deals: 0, asks: 0, pruned: 0, cut: 0, diffs: 0, ms: 0 });
for (const [k, p] of [...Object.entries(byPool), ['ALL', all]]) console.log(`${k.padEnd(9)} deals ${p.deals}  asks ${p.asks}  pruned ${p.pruned}  answers cut ${p.cut}  diffs ${p.diffs}  game s ${Math.round(p.ms / 1000)}`);
const shards = rows.filter(r => r.kind === 'start');
console.log(`shards ${shards.length} (${new Set(shards.map(s => s.shards)).size === 1 ? `of ${shards[0]?.shards}` : 'mixed'}), ends ${rows.filter(r => r.kind === 'end').length}, errors ${rows.filter(r => r.kind === 'error').length}, cuts ${rows.filter(r => r.kind === 'cut').length}`);
for (const r of rows.filter(r => r.kind === 'error')) console.log('ERROR', r.pool, r.seed, r.file ?? '', r.error.split('\n')[0]);
for (const d of deals) for (const x of d.diffs) console.log('DIFF', d.pool, d.seed, d.file ?? `${d.corpDeck} v ${d.runnerDeck}`, x);
