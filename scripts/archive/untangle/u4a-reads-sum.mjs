// Untangle U4a named reads, summed (scripts/archive/untangle/u4a-reads.ts): per read, a game's mean on each tree and the paired
// differences mid - base (commit 1) and branch - mid (commit 2), SE over deals; win rate and points alike.
//   node scripts/archive/untangle/u4a-reads-sum.mjs <dir of shard .txt files>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const deals = [];
let errors = 0;
let cut = 0;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'deal') deals.push(x);
    else if (x.kind === 'fatal') errors++;
    else if (x.kind === 'cut') cut++;
  }
}
const N = ['base', 'mid', 'branch'];
const ok = deals.filter(d => N.every(n => d[n] && !d[n].err));
console.log(`deals ${deals.length}, all three trees played ${ok.length}, tree errors ${deals.length - ok.length}, fatal ${errors}, cut ${cut}`);
for (const d of deals.filter(d => !ok.includes(d)).slice(0, 3)) console.log(`  ${d.pool} ${d.seed}: ${N.map(n => d[n]?.err?.split('\n')[0]).filter(Boolean).join(' | ')}`);
const mean = xs => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const se = xs => (xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean(xs)) ** 2, 0) / (xs.length - 1) / xs.length) : NaN);
const f = (x, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : '-');
const pm = xs => `${f(mean(xs))} ± ${f(se(xs))}`;

for (const pool of ['all', ...new Set(ok.map(d => d.pool))]) {
  const ds = pool === 'all' ? ok : ok.filter(d => d.pool === pool);
  console.log(`\n## ${pool}: ${ds.length} deals`);
  const rows = {
    'Corp win': g => (g.winner === 'corp' ? 1 : 0),
    'points (Corp - Runner)': g => g.cs - g.rs,
    'deck-outs': g => (g.decked ? 1 : 0),
    'agendas held at a deck-out (F157)': g => g.heldAgendas ?? 0,
    'assetFromPick (M8)': g => g.playoutLine?.assetFromPick ?? 0,
    'assetCover begun': g => g.assetCover?.begun ?? 0,
  };
  const keys = [...new Set(ds.flatMap(d => N.flatMap(n => Object.keys(d[n].reads ?? {}))))].sort();
  for (const k of keys) rows[k] = g => g.reads?.[k] ?? 0;
  console.log('  read | base | mid | branch | mid - base (commit 1) | branch - mid (commit 2)');
  for (const [k, fn] of Object.entries(rows)) {
    const v = n => ds.map(d => fn(d[n]));
    const diff = (a, b) => ds.map(d => fn(d[b]) - fn(d[a]));
    console.log(`  ${k} | ${f(mean(v('base')))} | ${f(mean(v('mid')))} | ${f(mean(v('branch')))} | ${pm(diff('base', 'mid'))} | ${pm(diff('mid', 'branch'))}`);
  }
}
