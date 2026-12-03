// Untangle U5 V1's lockstep (brief u5-v1-one-pool.md rev 1, "Bars" and S5): sums scripts/archive/untangle/u5-lockstep.ts.
//   node scripts/archive/untangle/u5-lockstep-sum.mjs <dir with the shard .txt files> [--json out.json]
// Reads, per pool and over all: decisions and moved picks per kind (a prompt's card list compared as a set), moved per
// 100 decisions (bar: under 0.7 on every kind), the time per decision parent against tip by kind and over all (bar: the
// tip no more than +1%; the deal as the unit for the SE), the copy check, the errors, cuts and late deals, the errors each
// tree swallowed, and M6's first examples (the Corp's R&D agendas, the parent's count against the tip's).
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
const KINDS = ['cMain', 'cPrompt', 'cRez', 'cOther', 'rMain', 'rRun', 'rPrompt', 'rOff'];
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : '-');

function sum(ds) {
  const by = Object.fromEntries(KINDS.map(k => [k, { n: 0, moved: 0, parentMs: 0, tipMs: 0 }]));
  const perDeal = [];
  for (const d of ds) {
    let p = 0;
    let t = 0;
    for (const [k, v] of Object.entries(d.dec)) {
      const b = (by[k] ??= { n: 0, moved: 0, parentMs: 0, tipMs: 0 });
      b.n += v.n;
      b.parentMs += v.parentMs;
      b.tipMs += v.tipMs;
      p += v.parentMs;
      t += v.tipMs;
    }
    for (const [k, n] of Object.entries(d.diffBy)) by[k].moved += n;
    if (p > 0) perDeal.push({ p, t });
  }
  // The time ratio tip/parent over all decisions, SE by the deal (delta method on the two sums)
  const P = perDeal.reduce((a, x) => a + x.p, 0);
  const Tt = perDeal.reduce((a, x) => a + x.t, 0);
  const r = Tt / P;
  const n = perDeal.length;
  const resid = perDeal.map(x => x.t - r * x.p);
  const se = n > 1 ? Math.sqrt((n / (n - 1)) * resid.reduce((a, e) => a + e * e, 0)) / P : NaN;
  return { by, time: { ratio: r, se, deals: n } };
}

const pools = [...new Set(deals.map(d => d.pool))].sort();
const report = { deals: deals.length, errors: errors.length, cuts: cuts.length, late: deals.filter(d => d.late).length, pools: {}, all: null };
const lines = [];
const table = (name, s) => {
  lines.push(`\n## ${name}: ${s.deals} deals; time tip/parent ${f2(100 * (s.sum.time.ratio - 1))}% ± ${f2(100 * s.sum.time.se)} (SE, the deal the unit)`);
  lines.push('| kind | decisions | moved | per 100 | parent ms/dec | tip ms/dec | time |');
  lines.push('|---|--:|--:|--:|--:|--:|--:|');
  for (const k of KINDS) {
    const b = s.sum.by[k];
    if (!b || !b.n) continue;
    lines.push(`| ${k} | ${b.n} | ${b.moved} | ${f2((100 * b.moved) / b.n)} | ${f2(b.parentMs / b.n)} | ${f2(b.tipMs / b.n)} | ${f2(100 * (b.tipMs / b.parentMs - 1))}% |`);
  }
};
for (const p of [...pools, 'all']) {
  const ds = p === 'all' ? deals : deals.filter(d => d.pool === p);
  const s = { deals: ds.length, sum: sum(ds) };
  if (p === 'all') report.all = s;
  else report.pools[p] = s;
  table(p, s);
}
const worst = KINDS.map(k => ({ k, ...report.all.sum.by[k] }))
  .filter(b => b.n)
  .map(b => ({ k: b.k, per100: (100 * b.moved) / b.n }))
  .sort((a, b) => b.per100 - a.per100)[0];
const copy = deals.reduce((a, d) => a + d.copyDiff, 0);
const swallowed = deals.reduce((a, d) => ({ play: a.play + d.swallowed.play, parent: a.parent + d.swallowed.parent, tip: a.tip + d.swallowed.tip }), { play: 0, parent: 0, tip: 0 });
const m6 = deals.reduce((a, d) => ({ asked: a.asked + d.m6.asked, differ: a.differ + d.m6.differ }), { asked: 0, differ: 0 });
const m6ex = deals.flatMap(d => d.m6.ex.map(e => ({ pool: d.pool, seed: d.seed, file: d.file, ...e }))).slice(0, 6);
const head = [
  `# U5 V1 lockstep: ${deals.length} deals (${pools.map(p => `${p} ${report.pools[p].deals}`).join(', ')}), ${errors.length} errors, ${cuts.length} cut, ${report.late} late`,
  `Worst kind: ${worst.k} ${f2(worst.per100)} per 100 (bar: under 0.7 on every kind). Time tip/parent ${f2(100 * (report.all.sum.time.ratio - 1))}% ± ${f2(100 * report.all.sum.time.se)} (bar: no more than +1%).`,
  `Copy check (parent's pick against the played answer, self-play): ${copy}. Swallowed: play ${swallowed.play}, parent ${swallowed.parent}, tip ${swallowed.tip}.`,
  `M6: Corp boards where the parent's R&D agenda count differs from the tip's: ${m6.differ} of ${m6.asked} (${f2((100 * m6.differ) / Math.max(1, m6.asked))}%).`,
];
lines.unshift(...head);
lines.push('\n## M6 examples');
for (const e of m6ex) lines.push('- ' + JSON.stringify(e));
lines.push('\n## First moved picks (up to 12)');
for (const d of deals.filter(d => d.nDiff).slice(0, 12)) lines.push(`- ${d.pool} ${d.file ?? d.seed}: ${JSON.stringify(d.diffs[0])}`);
if (errors.length) {
  lines.push('\n## Errors');
  for (const e of errors.slice(0, 10)) lines.push(`- ${e.pool ?? ''} ${e.file ?? e.seed ?? ''}: ${String(e.error).split('\n')[0].slice(0, 200)}`);
}
console.log(lines.join('\n'));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ ...report, worst, copy, swallowed, m6, m6ex }, null, 1));
