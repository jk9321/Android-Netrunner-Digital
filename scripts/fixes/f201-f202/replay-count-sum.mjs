// F201/F202 review R1: sums scripts/fixes/f201-f202/replay-count.ts (shard .txt files under a directory).
//   node scripts/fixes/f201-f202/replay-count-sum.mjs <dir>
// Per named read, base and tip means a game and the paired diff (tip - base, the deal the unit) with its SE, over all deals
// and by Corp deck; and how often each tree's replayed winner matches its batch's recorded winner.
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
for (const f of files) for (const l of readFileSync(f, 'utf8').split('\n')) if (l.startsWith('{"kind"')) try { rows.push(JSON.parse(l)); } catch { /* cut */ }
const deals = rows.filter(r => r.kind === 'deal');
const errors = rows.filter(r => r.kind === 'error' || r.kind === 'fatal');
const by = {};
for (const d of deals) (by[d.seed] ??= {})[d.tree] = d;
const pairs = Object.values(by).filter(p => p.base && p.tip);
const sum = o => Object.values(o ?? {}).reduce((a, x) => a + x, 0);
const reads = {
  'Issuaq counters gained': d => d.issuaqCounters ?? 0,
  'win-now fires (decisions)': d => d.winNowFires,
  'cheapened agendas stolen (OD+FoI+RegCap)': d => sum(d.stolen),
  'cheapened agendas scored by the Corp': d => sum(d.scored),
  'Corp win': d => (d.winner === 'corp' ? 1 : 0),
};
const stat = (ps, f) => {
  const diffs = ps.map(p => f(p.tip) - f(p.base));
  const n = diffs.length;
  const m = diffs.reduce((a, x) => a + x, 0) / n;
  const se = n > 1 ? Math.sqrt(diffs.reduce((a, x) => a + (x - m) ** 2, 0) / (n - 1) / n) : NaN;
  const mean = side => ps.reduce((a, p) => a + f(p[side]), 0) / n;
  return `base ${mean('base').toFixed(3)} tip ${mean('tip').toFixed(3)} diff ${m >= 0 ? '+' : ''}${m.toFixed(3)} ± ${se.toFixed(3)}${se > 0 ? ` (${(m / se).toFixed(1)} SE)` : ''} n=${n}`;
};
console.log(`F201/F202 replay count: ${pairs.length} paired deals, ${errors.length} errors`);
for (const group of ['all', ...new Set(pairs.map(p => p.base.corpDeck))]) {
  const ps = group === 'all' ? pairs : pairs.filter(p => p.base.corpDeck === group);
  console.log(`\n## ${group} (${ps.length} deals)`);
  for (const [name, f] of Object.entries(reads)) console.log(`${name}: ${stat(ps, f)}`);
}
for (const t of ['base', 'tip']) {
  const ds = deals.filter(d => d.tree === t);
  console.log(`replayed winner matches the batch (${t}): ${ds.filter(d => d.winner === d.recorded).length} of ${ds.length}`);
}
for (const e of errors.slice(0, 5)) console.log(JSON.stringify(e).slice(0, 400));
