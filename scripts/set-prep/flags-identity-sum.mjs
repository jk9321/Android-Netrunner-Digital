// Sums scripts/set-prep/flags-identity.ts (set-prep run/turn flags, play identity; brief flags-brief.md "Bars").
//   node scripts/set-prep/flags-identity-sum.mjs <dir with the shard .txt files> [--json out.json]
// Per pool: deals, steps, picks asked (human), full-state checks, differing deals (bar 0), refused human files (both
// trees the same), errors, cuts, late deals; time tip vs parent summed (bar within +-1%) with a per-deal SE.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const dir = args[0];
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt')) files.push(p);
  }
};
walk(dir);
const rows = [];
for (const f of files)
  for (const l of readFileSync(f, 'utf8').split('\n')) {
    const i = l.indexOf('{"kind"');
    if (i < 0) continue;
    try {
      rows.push(JSON.parse(l.slice(i)));
    } catch {
      /* a cut line */
    }
  }
const deals = rows.filter(r => r.kind === 'deal');
const pools = {};
for (const d of deals) {
  const p = (pools[d.pool] ??= { deals: 0, steps: 0, picks: 0, checks: 0, differ: 0, refused: 0, late: 0, parentMs: 0, tipMs: 0, ratios: [] });
  p.deals++;
  p.steps += d.steps;
  p.picks += d.picks ?? 0;
  p.checks += d.checks ?? 0;
  if (d.diff) p.differ++;
  if (d.illegalAt !== undefined) p.refused++;
  if (d.late) p.late++;
  p.parentMs += d.parentMs;
  p.tipMs += d.tipMs;
  if (d.parentMs > 0) p.ratios.push(d.tipMs / d.parentMs - 1);
}
const se = xs => {
  if (xs.length < 2) return NaN;
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const pct = x => `${(x * 100).toFixed(2)}%`;
const summary = {};
const all = { deals: 0, differ: 0, parentMs: 0, tipMs: 0, ratios: [] };
for (const [name, p] of Object.entries(pools)) {
  summary[name] = { deals: p.deals, steps: p.steps, picks: p.picks, checks: p.checks, differ: p.differ, refused: p.refused, late: p.late, time: pct(p.tipMs / p.parentMs - 1), timeSE: pct(se(p.ratios)) };
  all.deals += p.deals;
  all.differ += p.differ;
  all.parentMs += p.parentMs;
  all.tipMs += p.tipMs;
  all.ratios.push(...p.ratios);
}
const errors = rows.filter(r => r.kind === 'error');
const cuts = rows.filter(r => r.kind === 'cut');
const fatal = rows.filter(r => r.kind === 'fatal');
const ends = rows.filter(r => r.kind === 'end');
const total = { deals: all.deals, differ: all.differ, time: pct(all.tipMs / all.parentMs - 1), timeSE: pct(se(all.ratios)), errors: errors.length, cuts: cuts.length, fatal: fatal.length, shardsEnded: ends.length };
console.log('POOLS');
for (const [k, v] of Object.entries(summary)) console.log(`  ${k}: ${JSON.stringify(v)}`);
console.log(`TOTAL ${JSON.stringify(total)}`);
const differing = deals.filter(d => d.diff).slice(0, 20);
if (differing.length || errors.length || fatal.length || cuts.length) {
  console.log('UNUSUAL');
  for (const d of differing) console.log(`  differ ${d.pool} ${d.file ?? d.seed}: ${JSON.stringify(d.diff).slice(0, 400)}`);
  for (const e of [...errors, ...fatal].slice(0, 10)) console.log(`  ${e.kind} ${e.pool ?? ''} ${e.file ?? e.seed ?? ''}: ${String(e.error).slice(0, 300)}`);
  for (const c of cuts.slice(0, 10)) console.log(`  cut ${c.pool} ${c.file ?? c.seed}`);
}
console.log(`BAR: ${all.differ === 0 && errors.length === 0 && fatal.length === 0 ? 'identity MET' : 'identity NOT met'}; time ${total.time} (SE ${total.timeSE}), bar +-1%`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ summary, total, differing, errors, cuts }, null, 2));
