// F158's lockstep (brief small-f158-f165.md rev 1, "Bars"): sums scripts/untangle/small-f158-lockstep.ts.
//   node scripts/untangle/small-f158-lockstep-sum.mjs <dir with the shard .txt files> [--json out.json]
// Reads, per pool and over all: decisions and moved picks per kind, each moved pick tagged 'redirect' (a Maintenance
// Access redirect pending on the board) or 'other'; moved picks per game (bar: under 0.1 a game needs no strength pair);
// the Corp windows seen with a redirect pending; the time per decision tip against parent (bar: within +1%; the deal the
// unit for the SE); the copy check, errors, cuts and late deals; and the first examples of moved picks.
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
  for (const l of readFileSync(f, 'utf8').split('\n'))
    if (l.startsWith('{"kind"'))
      try {
        rows.push(JSON.parse(l));
      } catch {
        /* a cut line */
      }
const deals = rows.filter(r => r.kind === 'deal');
const errors = rows.filter(r => r.kind === 'error' || r.kind === 'fatal');
const cuts = rows.filter(r => r.kind === 'cut');
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : '-');
const f3 = x => (Number.isFinite(x) ? x.toFixed(3) : '-');

function sum(ds) {
  const by = {};
  const moved = {};
  const perDeal = [];
  let redirectBoards = 0;
  let copy = 0;
  for (const d of ds) {
    let p = 0;
    let t = 0;
    for (const [k, v] of Object.entries(d.dec)) {
      const b = (by[k] ??= { n: 0, parentMs: 0, tipMs: 0 });
      b.n += v.n;
      b.parentMs += v.parentMs;
      b.tipMs += v.tipMs;
      p += v.parentMs;
      t += v.tipMs;
    }
    for (const [k, n] of Object.entries(d.diffBy)) moved[k] = (moved[k] ?? 0) + n;
    redirectBoards += d.redirectBoards ?? 0;
    copy += d.copyDiff ?? 0;
    if (p > 0) perDeal.push({ p, t, moved: d.nDiff });
  }
  const P = perDeal.reduce((a, x) => a + x.p, 0);
  const Tt = perDeal.reduce((a, x) => a + x.t, 0);
  const r = Tt / P;
  const n = perDeal.length;
  const resid = perDeal.map(x => x.t - r * x.p);
  const se = n > 1 ? Math.sqrt((n / (n - 1)) * resid.reduce((a, e) => a + e * e, 0)) / P : NaN;
  const m = perDeal.map(x => x.moved);
  const mean = m.reduce((a, x) => a + x, 0) / Math.max(1, n);
  const mse = n > 1 ? Math.sqrt(m.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1) / n) : NaN;
  return { by, moved, redirectBoards, copy, perGame: { mean, se: mse }, time: { ratio: r, se, deals: n } };
}

const pools = [...new Set(deals.map(d => d.pool))].sort();
const report = { deals: deals.length, errors: errors.length, cuts: cuts.length, late: deals.filter(d => d.late).length, pools: {}, all: null };
const lines = [];
for (const p of [...pools, 'all']) {
  const ds = p === 'all' ? deals : deals.filter(d => d.pool === p);
  const s = sum(ds);
  if (p === 'all') report.all = s;
  else report.pools[p] = s;
  lines.push(`\n## ${p}: ${ds.length} deals; moved picks ${f3(s.perGame.mean)} ± ${f3(s.perGame.se)} a game; Corp windows with a redirect pending ${s.redirectBoards}; copy check ${s.copy}`);
  lines.push(`time tip/parent ${f2(100 * (s.time.ratio - 1))}% ± ${f2(100 * s.time.se)} (SE, the deal the unit)`);
  lines.push('| kind | decisions | parent ms/dec | tip ms/dec | time |');
  lines.push('|---|--:|--:|--:|--:|');
  for (const [k, b] of Object.entries(s.by).sort()) lines.push(`| ${k} | ${b.n} | ${f2(b.parentMs / b.n)} | ${f2(b.tipMs / b.n)} | ${f2(100 * (b.tipMs / b.parentMs - 1))}% |`);
  lines.push(`moved by kind and board: ${JSON.stringify(s.moved)}`);
}
const other = deals.flatMap(d => d.diffs.filter(x => !x.redirect).map(x => ({ pool: d.pool, seed: d.seed, file: d.file, ...x })));
const redirect = deals.flatMap(d => d.diffs.filter(x => x.redirect).map(x => ({ pool: d.pool, seed: d.seed, file: d.file, ...x })));
console.log(`F158 lockstep: ${report.deals} deals, ${report.errors} errors, ${report.cuts} cuts, ${report.late} late`);
console.log(lines.join('\n'));
console.log(`\n## Moved picks with NO redirect pending (bar: none for the Corp, none for the Runner): ${other.length} kept`);
for (const x of other.slice(0, 20)) console.log(JSON.stringify(x));
console.log(`\n## Moved picks at a redirect (first 20 of ${redirect.length} kept)`);
for (const x of redirect.slice(0, 20)) console.log(JSON.stringify(x));
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 500));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
