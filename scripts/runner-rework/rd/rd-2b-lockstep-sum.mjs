// R-D 2b's lockstep (brief runner-rework/briefs/rd-2b-winning-steal.md, bar): sums scripts/runner-rework/rd/rd-2b-lockstep.ts.
//   node scripts/runner-rework/rd/rd-2b-lockstep-sum.mjs <dir with the shard .txt files> [--json out.json]
// Reads, per pool and over all: decisions and moved picks per kind, each moved pick classed by what the tip priced in that
// decision: 'win' (a winning steal priced: items 1-4), 'spend' (item 6 only), 'turn' (item 7, R-216: an ice's standing break price moved), 'both', or
// 'other' (bar: 0), by card or action type; the fact bar: Runner decisions where the tip priced a sure win, by kind and the
// Corp's score band, how often the tip and the parent take it (a tip miss is read by hand: a stop if it turns the win down);
// the time per decision tip against parent (the deal the unit for the SE); the copy check, errors, cuts and late deals.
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
  const classBoards = {};
  const about = {};
  const phase = {};
  const games = [];
  const sure = {};
  const sureMisses = [];
  let copy = 0;
  for (const d of ds) {
    let p = 0;
    let t = 0;
    for (const [k, v] of Object.entries(d.dec)) {
      const b = (by[k] ??= { n: 0, parentMs: 0, tipMs: 0, parentMax: 0, tipMax: 0 });
      b.n += v.n;
      b.parentMax = Math.max(b.parentMax, v.parentMax ?? 0);
      b.tipMax = Math.max(b.tipMax, v.tipMax ?? 0);
      b.parentMs += v.parentMs;
      b.tipMs += v.tipMs;
      p += v.parentMs;
      t += v.tipMs;
    }
    for (const [k, n] of Object.entries(d.diffBy)) moved[k] = (moved[k] ?? 0) + n;
    for (const [k, n] of Object.entries(d.classBoards ?? {})) classBoards[k] = (classBoards[k] ?? 0) + n;
    for (const [k, n] of Object.entries(d.otherBy ?? {})) about[k] = (about[k] ?? 0) + n;
    for (const [k, n] of Object.entries(d.phaseBy ?? {})) phase[k] = (phase[k] ?? 0) + n;
    for (const [k, v] of Object.entries(d.sure ?? {})) {
      const S = (sure[k] ??= { n: 0, tip: 0, parent: 0 });
      S.n += v.n;
      S.tip += v.tip;
      S.parent += v.parent;
    }
    for (const x of d.sureMisses ?? []) sureMisses.push({ pool: d.pool, seed: d.seed ?? d.file, ...x });
    if (d.nDiff) games.push(`${d.pool}:${d.seed ?? d.file} ${JSON.stringify(d.diffBy)}`);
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
  return { by, moved, about, phase, games, classBoards, sure, sureMisses, copy, perGame: { mean, se: mse }, time: { ratio: r, se, deals: n } };
}

const pools = [...new Set(deals.map(d => d.pool))].sort();
const report = { deals: deals.length, errors: errors.length, cuts: cuts.length, late: deals.filter(d => d.late).length, pools: {}, all: null };
const lines = [];
for (const p of [...pools, 'all']) {
  const ds = p === 'all' ? deals : deals.filter(d => d.pool === p);
  const s = sum(ds);
  if (p === 'all') report.all = s;
  else report.pools[p] = s;
  lines.push(`\n## ${p}: ${ds.length} deals; moved picks ${f3(s.perGame.mean)} ± ${f3(s.perGame.se)} a game; boards by class ${JSON.stringify(s.classBoards)}; copy check ${s.copy}`);
  lines.push(`moved by class and card or action: ${JSON.stringify(s.about)}`);
  lines.push(`moved by class and game phase: ${JSON.stringify(s.phase)}`);
  lines.push('fact bar, sure wins priced (kind:band): decisions, tip takes, parent takes');
  for (const [k, v] of Object.entries(s.sure).sort()) lines.push(`  ${k}: ${v.n}, tip ${v.tip}, parent ${v.parent}`);
  if (p === 'all') for (const x of s.sureMisses.slice(0, 20)) lines.push(`  tip miss: ${JSON.stringify(x)}`);
  lines.push(`games with moved picks (${s.games.length}): ${s.games.slice(0, 40).join('; ')}`);
  lines.push(`time tip/parent ${f2(100 * (s.time.ratio - 1))}% ± ${f2(100 * s.time.se)} (SE, the deal the unit)`);
  lines.push('| kind | decisions | parent ms/dec | tip ms/dec | time | parent worst ms | tip worst ms |');
  lines.push('|---|--:|--:|--:|--:|--:|--:|');
  for (const [k, b] of Object.entries(s.by).sort()) lines.push(`| ${k} | ${b.n} | ${f2(b.parentMs / b.n)} | ${f2(b.tipMs / b.n)} | ${f2(100 * (b.tipMs / b.parentMs - 1))}% | ${b.parentMax} | ${b.tipMax} |`);
  lines.push(`moved by kind and board: ${JSON.stringify(s.moved)}`);
}
const moved = deals.flatMap(d => d.diffs.map(x => ({ pool: d.pool, seed: d.seed, file: d.file, ...x })));
console.log(`R-D 2b lockstep: ${report.deals} deals, ${report.errors} errors, ${report.cuts} cuts, ${report.late} late`);
console.log(lines.join('\n'));
console.log(`\n## Moved picks (bar: 'other' 0): ${moved.length} kept`);
for (const x of moved.slice(0, 20)) console.log(JSON.stringify(x));
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 500));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
