// R-C2 Part 2a bars 5 and 6: sums part2a-corp.ts. Per tree and pool: ms per Runner and per Corp decision, work per Corp
// look-ahead decision, the capped share, reply samples per Corp look-ahead decision; branch and control against base as a
// ratio of sums with an SE by game (each tree on its own games; control's games must equal base's).
//   node scripts/archive/runner-rework/rc2/part2a-corp-sum.mjs <dir of .txt files>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const rows = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt')))
  for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!l.startsWith('{')) continue;
    try {
      rows.push(JSON.parse(l));
    } catch {}
  }
const errs = rows.filter(r => r.kind === 'error');
console.log(`errors ${errs.length}${errs.length ? ': ' + JSON.stringify(errs.slice(0, 2)) : ''}; shards done ${rows.filter(r => r.kind === 'done').length}`);
const deals = rows.filter(r => r.kind === 'deal');
const key = d => `${d.pool}|${d.seed}`;
const by = {};
for (const d of deals) (by[d.tree] ??= new Map()).set(key(d), d);
const base = by.base ?? new Map();
let same = 0;
let diff = 0;
for (const [k, c] of by.control ?? new Map()) {
  const b = base.get(k);
  if (b && b.winner === c.winner && b.n.steps === c.n.steps) same++;
  else diff++;
}
console.log(`control's games equal base's: ${same} of ${same + diff}`);
/** A ratio of sums (num/den) per tree, and tree/base - 1 with an SE by game (delta method on the per-game pairs). */
const READS = [
  ['ms per Runner decision', 'runnerMs', 'runner'],
  ['ms per Corp decision', 'corpMs', 'corp'],
  ['work per Corp look-ahead decision', 'workSum', 'work'],
  ['capped share of Corp look-ahead decisions', 'capped', 'work'],
  ['reply samples per Corp look-ahead decision', 'samples', 'work'],
  ['Corp look-ahead decisions per game', 'work', null],
  ['Runner decisions per game', 'runner', null],
  ['tag clears per tagged main board', 'tagClear', 'tagged'],
  ['runs per tagged main board', 'tagRun', 'tagged'],
  ['tag clears per tagged one-click board', 'tagClear1', 'tagged1'],
  ['runs per tagged one-click board', 'tagRun1', 'tagged1'],
];
for (const pool of ['batch', 'nrdb', 'all']) {
  const keys = [...base.keys()].filter(k => pool === 'all' || k.startsWith(pool + '|'));
  if (!keys.length) continue;
  console.log(`\n== ${pool}: ${keys.length} deals`);
  for (const [name, num, den] of READS) {
    const ratio = t => {
      const m = by[t];
      if (!m) return null;
      const g = keys.map(k => m.get(k)).filter(Boolean);
      const N = g.reduce((s, d) => s + d.n[num], 0);
      const D = den ? g.reduce((s, d) => s + d.n[den], 0) : g.length;
      return { r: D ? N / D : NaN, g };
    };
    const b = ratio('base');
    const line = [`base ${fmt(b.r)}`];
    for (const t of ['branch', 'control']) {
      const x = ratio(t);
      if (!x) continue;
      // per-game pairs: x_i = num, y_i = den on the tree and on base; SE of R_t/R_b - 1 by the delta method
      const pairs = keys.map(k => [by[t].get(k), base.get(k)]).filter(([u, v]) => u && v);
      const n = pairs.length;
      const a = pairs.map(([u]) => u.n[num]);
      const c = pairs.map(([u]) => (den ? u.n[den] : 1));
      const e = pairs.map(([, v]) => v.n[num]);
      const f = pairs.map(([, v]) => (den ? v.n[den] : 1));
      const sum = v => v.reduce((s, z) => s + z, 0);
      const Rt = sum(a) / sum(c);
      const Rb = sum(e) / sum(f);
      const q = Rt / Rb;
      const z = pairs.map((_, i) => ((a[i] - Rt * c[i]) * n) / sum(c) / Rt - ((e[i] - Rb * f[i]) * n) / sum(f) / Rb);
      const mz = sum(z) / n;
      const se = q * Math.sqrt(sum(z.map(v => (v - mz) ** 2)) / (n - 1) / n);
      line.push(`${t} ${fmt(x.r)} (${q >= 1 ? '+' : ''}${(100 * (q - 1)).toFixed(1)}% ± ${(100 * se).toFixed(1)})`);
    }
    console.log(`  ${name}: ${line.join(' | ')}`);
  }
}
function fmt(x) {
  return Number.isFinite(x) ? (Math.abs(x) >= 100 ? x.toFixed(0) : x.toFixed(3)) : '-';
}
