// Cleanup lane 6 brief C's lockstep (brief netrunner-ai/cleanup/lane6/brief-c-stoppers.md, bar 1 and item 1's step 0):
// sums scripts/cleanup/lane6-c/lockstep.ts.
//   node scripts/cleanup/lane6-c/lockstep-sum.mjs <dir with the shard .txt files> [--json out.json]
// Reads, per pool and over all: decisions and moved picks per kind, each moved pick tagged 'b1001' (item 2),
// 'archivesFaceup' (item 1) or 'other' (bar: 0), by card or action type; the time per decision tip against parent (the deal
// the unit for the SE), Corp and Runner apart; item 1's step 0 (decisions reading a faceup-only Archives agenda, by
// reader); B-1001's fires per game on the deals whose Corp deck runs it; the copy check, errors, cuts and late deals; the
// first moved picks and fires.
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
    else if (f.endsWith('.txt') || f.endsWith('.jsonl')) files.push(p);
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
const add = (to, from) => {
  for (const [k, n] of Object.entries(from ?? {})) to[k] = (to[k] ?? 0) + n;
};

/** Tip over parent time, the deal the unit (ratio estimator and its SE), over the kinds `keep` picks. */
function timeOf(ds, keep) {
  const perDeal = [];
  for (const d of ds) {
    let p = 0;
    let t = 0;
    for (const [k, v] of Object.entries(d.dec)) if (keep(k)) (p += v.parentMs), (t += v.tipMs);
    if (p > 0) perDeal.push({ p, t });
  }
  const P = perDeal.reduce((a, x) => a + x.p, 0);
  const r = perDeal.reduce((a, x) => a + x.t, 0) / P;
  const n = perDeal.length;
  const resid = perDeal.map(x => x.t - r * x.p);
  const se = n > 1 ? Math.sqrt((n / (n - 1)) * resid.reduce((a, e) => a + e * e, 0)) / P : NaN;
  return { ratio: r, se, deals: n };
}

function sum(ds) {
  const by = {};
  const moved = {};
  const about = {};
  const games = [];
  const step0 = { faceup: 0, imp: 0, redirect: 0, b1001Legal: 0, deals: 0 };
  let b1001Deals = 0;
  let fires = 0;
  let copy = 0;
  for (const d of ds) {
    for (const [k, v] of Object.entries(d.dec)) {
      const b = (by[k] ??= { n: 0, parentMs: 0, tipMs: 0, parentMax: 0, tipMax: 0 });
      b.n += v.n;
      b.parentMax = Math.max(b.parentMax, v.parentMax ?? 0);
      b.tipMax = Math.max(b.tipMax, v.tipMax ?? 0);
      b.parentMs += v.parentMs;
      b.tipMs += v.tipMs;
    }
    add(moved, d.diffBy);
    add(about, d.otherBy);
    if (d.nDiff) games.push(`${d.pool}:${d.seed ?? d.file} ${JSON.stringify(d.diffBy)}`);
    copy += d.copyDiff ?? 0;
    for (const k of ['faceup', 'imp', 'redirect', 'b1001Legal']) step0[k] += d.step0?.[k] ?? 0;
    if (d.step0?.faceup) step0.deals++;
    if (d.b1001Deck) (b1001Deals++, (fires += (d.fires ?? []).length));
  }
  const tags = {};
  for (const [k, n] of Object.entries(moved)) tags[k.split(':')[1]] = (tags[k.split(':')[1]] ?? 0) + n;
  const n = ds.length;
  const m = ds.map(d => d.nDiff);
  const mean = m.reduce((a, x) => a + x, 0) / Math.max(1, n);
  const mse = n > 1 ? Math.sqrt(m.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1) / n) : NaN;
  return { by, moved, tags, about, games, copy, step0, b1001Deals, fires, perGame: { mean, se: mse }, time: timeOf(ds, () => true), corpTime: timeOf(ds, k => k.startsWith('c')), runnerTime: timeOf(ds, k => k.startsWith('r')) };
}

const pools = [...new Set(deals.map(d => d.pool))].sort();
const report = { deals: deals.length, errors: errors.length, cuts: cuts.length, late: deals.filter(d => d.late).length, pools: {}, all: null };
const lines = [];
for (const p of [...pools, 'all']) {
  const ds = p === 'all' ? deals : deals.filter(d => d.pool === p);
  const s = sum(ds);
  if (p === 'all') report.all = s;
  else report.pools[p] = s;
  lines.push(`\n## ${p}: ${ds.length} deals; moved picks ${f3(s.perGame.mean)} ± ${f3(s.perGame.se)} a game; copy check ${s.copy}`);
  lines.push(`moved by tag: ${JSON.stringify(s.tags)}`);
  lines.push(`moved by tag and card or action: ${JSON.stringify(s.about)}`);
  lines.push(`games with moved picks (${s.games.length}): ${s.games.slice(0, 40).join('; ')}`);
  lines.push(`time tip/parent, all ${f2(100 * (s.time.ratio - 1))}% ± ${f2(100 * s.time.se)}; Corp ${f2(100 * (s.corpTime.ratio - 1))}% ± ${f2(100 * s.corpTime.se)}; Runner ${f2(100 * (s.runnerTime.ratio - 1))}% ± ${f2(100 * s.runnerTime.se)} (SE, the deal the unit)`);
  lines.push(`item 1 step 0: decisions reading a faceup-only Archives agenda ${s.step0.faceup} (in ${s.step0.deals} deals; serverImportance on an Archives run ${s.step0.imp}, a redirect to Archives ${s.step0.redirect}); decisions reaching the removeTag step with a legal B-1001 use ${s.step0.b1001Legal}`);
  lines.push(`B-1001 fires: ${s.fires} in ${s.b1001Deals} deals whose Corp deck runs it (${f3(s.fires / Math.max(1, s.b1001Deals))} a game)`);
  lines.push('| kind | decisions | parent ms/dec | tip ms/dec | time | parent worst ms | tip worst ms |');
  lines.push('|---|--:|--:|--:|--:|--:|--:|');
  for (const [k, b] of Object.entries(s.by).sort()) lines.push(`| ${k} | ${b.n} | ${f2(b.parentMs / b.n)} | ${f2(b.tipMs / b.n)} | ${f2(100 * (b.tipMs / b.parentMs - 1))}% | ${b.parentMax} | ${b.tipMax} |`);
  lines.push(`moved by kind and tag: ${JSON.stringify(s.moved)}`);
}
const moved = deals.flatMap(d => d.diffs.map(x => ({ pool: d.pool, seed: d.seed, file: d.file, ...x })));
console.log(`Lane 6 brief C lockstep: ${report.deals} deals, ${report.errors} errors, ${report.cuts} cuts, ${report.late} late`);
console.log(lines.join('\n'));
const fired = deals.flatMap(d => (d.fires ?? []).map(x => ({ pool: d.pool, seed: d.seed, corpDeck: d.corpDeck, ...x })));
if (fired.length) {
  console.log(`\n## B-1001 fires: ${fired.length}`);
  for (const x of fired.slice(0, 20)) console.log(JSON.stringify(x));
}
console.log(`\n## Moved picks (bar: none 'other'): ${moved.length} kept`);
for (const x of moved.slice(0, 20)) console.log(JSON.stringify(x));
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 500));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
