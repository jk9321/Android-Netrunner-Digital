// F173 + F171b's lockstep (brief untangle/briefs/f173-f171b-winning-steal.md, bar 1): sums scripts/archive/untangle/f173-lockstep.ts.
//   node scripts/archive/untangle/f173-lockstep-sum.mjs <dir with the shard .txt files> [--json out.json]
// Reads, per pool and over all: decisions and moved picks per kind, each moved pick tagged 'stopper' (at a Corp prompt of
// a stopper card), 'winSet' (commit 1's winning-set branches read), 'archives' (commit 2's), 'avAhead' (commit 3's paid
// board in a look-ahead) or 'other' (bar: 0), with the picks that are not 'stopper' by card or action type, per game; the stopper prompts asked,
// their answers on both trees by runLoss (0 or > 0) and their time (B4: median and worst, parent and tip); the time per
// decision tip against parent (bar: within +1%; the deal the unit for the SE), the slowest single decision per kind on
// each tree; the copy check, errors, cuts and late deals; the first moved picks.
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
  let stopBoards = 0;
  const stops = [];
  const about = {};
  const games = [];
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
    stopBoards += d.stopBoards ?? 0;
    stops.push(...(d.stopMs ?? []));
    for (const [k, n] of Object.entries(d.otherBy ?? {})) about[k] = (about[k] ?? 0) + n;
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
  const med = xs => {
    const v = [...xs].sort((a, b) => a - b);
    return v.length ? v[Math.floor((v.length - 1) / 2)] : NaN;
  };
  const stopRead = {};
  for (const [name, f] of [['loss0', x => !(x.loss > 0)], ['lossPos', x => x.loss > 0]]) {
    const xs = stops.filter(f);
    const answers = {};
    for (const x of xs) answers[`${x.parent}->${x.tip}`] = (answers[`${x.parent}->${x.tip}`] ?? 0) + 1;
    stopRead[name] = { n: xs.length, answers, parentMed: med(xs.map(x => x.p)), tipMed: med(xs.map(x => x.t)), parentMax: Math.max(...xs.map(x => x.p)), tipMax: Math.max(...xs.map(x => x.t)) };
  }
  return { by, moved, about, games, stopBoards, stopRead, copy, perGame: { mean, se: mse }, time: { ratio: r, se, deals: n } };
}

const pools = [...new Set(deals.map(d => d.pool))].sort();
const report = { deals: deals.length, errors: errors.length, cuts: cuts.length, late: deals.filter(d => d.late).length, pools: {}, all: null };
const lines = [];
for (const p of [...pools, 'all']) {
  const ds = p === 'all' ? deals : deals.filter(d => d.pool === p);
  const s = sum(ds);
  if (p === 'all') report.all = s;
  else report.pools[p] = s;
  lines.push(`\n## ${p}: ${ds.length} deals; moved picks ${f3(s.perGame.mean)} ± ${f3(s.perGame.se)} a game; stopper prompts asked ${s.stopBoards}; copy check ${s.copy}`);
  for (const [k, v] of Object.entries(s.stopRead)) lines.push(`stopper prompts, ${k}: ${v.n}; answers parent->tip ${JSON.stringify(v.answers)}; ms median ${f2(v.parentMed)} -> ${f2(v.tipMed)}, worst ${f2(v.parentMax)} -> ${f2(v.tipMax)}`);
  lines.push(`moved, not at a stopper prompt, by card or action: ${JSON.stringify(s.about)}`);
  lines.push(`games with moved picks (${s.games.length}): ${s.games.slice(0, 40).join('; ')}`);
  lines.push(`time tip/parent ${f2(100 * (s.time.ratio - 1))}% ± ${f2(100 * s.time.se)} (SE, the deal the unit)`);
  lines.push('| kind | decisions | parent ms/dec | tip ms/dec | time | parent worst ms | tip worst ms |');
  lines.push('|---|--:|--:|--:|--:|--:|--:|');
  for (const [k, b] of Object.entries(s.by).sort()) lines.push(`| ${k} | ${b.n} | ${f2(b.parentMs / b.n)} | ${f2(b.tipMs / b.n)} | ${f2(100 * (b.tipMs / b.parentMs - 1))}% | ${b.parentMax} | ${b.tipMax} |`);
  lines.push(`moved by kind and board: ${JSON.stringify(s.moved)}`);
}
const moved = deals.flatMap(d => d.diffs.map(x => ({ pool: d.pool, seed: d.seed, file: d.file, ...x })));
console.log(`F173 + F171b lockstep: ${report.deals} deals, ${report.errors} errors, ${report.cuts} cuts, ${report.late} late`);
console.log(lines.join('\n'));
console.log(`\n## Moved picks (bar: none 'other'): ${moved.length} kept`);
for (const x of moved.slice(0, 20)) console.log(JSON.stringify(x));
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 500));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
