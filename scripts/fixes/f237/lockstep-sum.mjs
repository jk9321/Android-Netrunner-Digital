// F237 lockstep sum (scripts/fixes/f237/lockstep.ts).
//   node scripts/fixes/f237/lockstep-sum.mjs <dir with the shard .txt files>
// Per deck group (Corp deck with Cohort Guidance or AU Co.: 'f237', else 'plain') and pool: decisions, moved picks by tag
// ('turnStart', 'chainUse', 'other'; bar: 0 'chainUse', 0 moved on 'plain'), 'other' by prompt card or action type;
// Cohort's and AU Co.'s asks with each tree's draws (and flips) per game; Corp and Runner time tip over parent (the deal
// the unit, ratio and SE); errors, cuts, late deals.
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
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : '-');
const f3 = x => (Number.isFinite(x) ? x.toFixed(3) : '-');
const add = (to, from) => {
  for (const [k, n] of Object.entries(from ?? {})) to[k] = (to[k] ?? 0) + n;
};
function timeOf(ds, keep) {
  const per = [];
  for (const d of ds) {
    let p = 0;
    let t = 0;
    for (const [k, v] of Object.entries(d.dec)) if (keep(k)) (p += v.parentMs), (t += v.tipMs);
    if (p > 0) per.push({ p, t });
  }
  const P = per.reduce((a, x) => a + x.p, 0);
  const r = per.reduce((a, x) => a + x.t, 0) / P;
  const n = per.length;
  const resid = per.map(x => x.t - r * x.p);
  const se = n > 1 ? Math.sqrt((n / (n - 1)) * resid.reduce((a, e) => a + e * e, 0)) / P : NaN;
  return `${f3(r)} ± ${f3(se)} (${n} deals)`;
}
function report(name, ds) {
  if (!ds.length) return;
  const moved = {};
  const about = {};
  const asks = {};
  let decisions = 0;
  for (const d of ds) {
    for (const v of Object.values(d.dec)) decisions += v.n;
    for (const [k, n] of Object.entries(d.diffBy ?? {})) add(moved, { [k.split(':')[1]]: n });
    for (const [k, n] of Object.entries(d.otherBy ?? {})) if (!k.includes(':turnStart:')) add(about, { [k]: n });
    for (const [c, a] of Object.entries(d.asks ?? {})) add((asks[c] ??= {}), a);
  }
  console.log(`\n## ${name}: ${ds.length} deals, ${decisions} decisions, moved ${JSON.stringify(moved)}`);
  if (Object.keys(about).length) console.log(`  not turn-start, by prompt/action: ${JSON.stringify(about)}`);
  for (const [c, a] of Object.entries(asks))
    console.log(`  ${c}: ${a.n} asks; draws parent ${a.parentDraw} tip ${a.tipDraw} (per deal ${f2(a.parentDraw / ds.length)} -> ${f2(a.tipDraw / ds.length)}); flips parent ${a.parentFlip} tip ${a.tipFlip}`);
  console.log(`  time tip/parent: Corp ${timeOf(ds, k => k.startsWith('c'))}, Runner ${timeOf(ds, k => k.startsWith('r'))}`);
}
const group = d => (d.f237Deck ? 'f237' : 'plain');
for (const g of ['f237', 'plain']) {
  report(`${g} (all pools)`, deals.filter(d => group(d) === g));
  for (const pool of [...new Set(deals.map(d => d.pool))]) report(`${g} / ${pool}`, deals.filter(d => group(d) === g && d.pool === pool));
}
const errors = rows.filter(r => r.kind === 'error' || r.kind === 'fatal');
console.log(`\nerrors ${errors.length}, cuts ${rows.filter(r => r.kind === 'cut').length}, late ${deals.filter(d => d.late).length}`);
for (const e of errors.slice(0, 5)) console.log(`  ${e.pool}:${e.seed ?? e.file} ${String(e.error).slice(0, 300)}`);
