// R-D 2d-2's lockstep (brief runner-rework/briefs/rd-2d2-leech.md rev 1, bar 1): sums scripts/runner-rework/rd-2d2/lockstep.ts
// (copied from rd-2d's sum, plus the rez split and two extra groups: 'leechDeck', the deals whose Runner deck holds Leech
// (the Corp time bar, K2), and 'leechBoards', the deals with a board where Leech held a counter).
//   node scripts/runner-rework/rd-2d2/lockstep-sum.mjs <dir with the shard .txt files> [--json out.json]
// Reads, per pool and over all: moved picks per commit by kind and board class (bar: Runner 'other' 0; a Corp 'other'
// listed by card or action, to trace), the games with moved picks, the boards of each class, the fire counts of each new
// path on the tip, reader 3's deep count base and tip, moves that cancel along the chain (on the checked equal boards),
// the time per decision tip against base by kind (the deal the unit for the SE), the copy check, errors, cuts, late deals.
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
const add = (to, from) => {
  for (const [k, n] of Object.entries(from ?? {})) to[k] = (to[k] ?? 0) + n;
};

function sum(ds) {
  const by = {};
  const byCommit = {};
  const otherBy = {};
  const traced = {};
  const classBoards = {};
  const fire = {};
  const rezSplit = {};
  const deep = { base: 0, tip: 0 };
  const games = [];
  let copy = 0;
  let checked = 0;
  let cancels = 0;
  let moved = 0;
  const perDeal = [];
  const timeBySide = { corp: { b: 0, t: 0 }, runner: { b: 0, t: 0 } };
  for (const d of ds) {
    let p = 0;
    let t = 0;
    for (const [k, v] of Object.entries(d.dec)) {
      const b = (by[k] ??= { n: 0, baseMs: 0, tipMs: 0, baseMax: 0, tipMax: 0 });
      b.n += v.n;
      b.baseMs += v.baseMs;
      b.tipMs += v.tipMs;
      b.baseMax = Math.max(b.baseMax, v.baseMax ?? 0);
      b.tipMax = Math.max(b.tipMax, v.tipMax ?? 0);
      p += v.baseMs;
      t += v.tipMs;
      const side = k.startsWith('c') ? 'corp' : 'runner';
      timeBySide[side].b += v.baseMs;
      timeBySide[side].t += v.tipMs;
    }
    for (const [c, tags] of Object.entries(d.byCommit ?? {})) add((byCommit[c] ??= {}), tags);
    add(otherBy, d.otherBy);
    add(traced, d.tracedBy);
    add(classBoards, d.classBoards);
    add(fire, d.fire);
    add(rezSplit, d.rezSplit);
    deep.base += d.deep?.base ?? 0;
    deep.tip += d.deep?.tip ?? 0;
    copy += d.copyDiff ?? 0;
    checked += d.checked ?? 0;
    cancels += d.cancels ?? 0;
    moved += d.nDiff ?? 0;
    if (d.nDiff) games.push(`${d.pool}:${d.seed ?? d.file} ${d.nDiff}`);
    if (p > 0) perDeal.push({ p, t });
  }
  const P = perDeal.reduce((a, x) => a + x.p, 0);
  const Tt = perDeal.reduce((a, x) => a + x.t, 0);
  const r = Tt / P;
  const n = perDeal.length;
  const resid = perDeal.map(x => x.t - r * x.p);
  const se = n > 1 ? Math.sqrt((n / (n - 1)) * resid.reduce((a, e) => a + e * e, 0)) / P : NaN;
  return { by, byCommit, otherBy, traced, classBoards, fire, rezSplit, deep, games, copy, checked, cancels, moved, timeBySide, time: { ratio: r, se, deals: n } };
}

const pools = [...new Set(deals.map(d => d.pool))].sort();
const report = { deals: deals.length, errors: errors.length, cuts: cuts.length, late: deals.filter(d => d.late).length, pools: {}, all: null };
const lines = [];
const groups = { all: () => true, leechDeck: d => d.leechDeck, leechBoards: d => (d.classBoards?.leech ?? 0) > 0 };
for (const p of [...pools, ...Object.keys(groups)]) {
  const ds = groups[p] ? deals.filter(groups[p]) : deals.filter(d => d.pool === p);
  const s = sum(ds);
  if (p === 'all') report.all = s;
  else report.pools[p] = s;
  if (!ds.length) continue;
  lines.push(`\n## ${p}: ${ds.length} deals; moved picks ${s.moved} (games ${s.games.length}); copy check ${s.copy}; checked equal boards ${s.checked}, moves that cancel ${s.cancels}`);
  lines.push(`boards by class: ${JSON.stringify(s.classBoards)}`);
  lines.push(`fire counts (tip): ${JSON.stringify(s.fire)}; reader 3 deep base ${s.deep.base}, tip ${s.deep.tip}`);
  lines.push(`rez split (S2; Corp rez windows on 'leech' boards: with the lowering below bestBreakPlan, and of those the rez pick moved): ${JSON.stringify(s.rezSplit)}`);
  lines.push('moved picks by commit (kind:class):');
  for (const [c, tags] of Object.entries(s.byCommit)) lines.push(`  ${c}: ${JSON.stringify(tags)}`);
  lines.push(`moved at an untagged board, by kind and card or action (Runner bar: 0; Corp: trace): ${JSON.stringify(s.otherBy)}`);
  lines.push('moved picks by kind:first commit:tip paths fired in that ask (the trace; "none" = no new path reached):');
  for (const [k, n] of Object.entries(s.traced).sort()) lines.push(`  ${k}: ${n}`);
  lines.push(`games with moved picks: ${s.games.slice(0, 40).join('; ')}`);
  lines.push(`time tip/base ${f2(100 * (s.time.ratio - 1))}% ± ${f2(100 * s.time.se)} (SE, the deal the unit); Runner ${f2(100 * (s.timeBySide.runner.t / s.timeBySide.runner.b - 1))}%, Corp ${f2(100 * (s.timeBySide.corp.t / s.timeBySide.corp.b - 1))}%`);
  lines.push('| kind | decisions | base ms/dec | tip ms/dec | time | base worst ms | tip worst ms |');
  lines.push('|---|--:|--:|--:|--:|--:|--:|');
  for (const [k, b] of Object.entries(s.by).sort()) lines.push(`| ${k} | ${b.n} | ${f2(b.baseMs / b.n)} | ${f2(b.tipMs / b.n)} | ${f2(100 * (b.tipMs / b.baseMs - 1))}% | ${b.baseMax} | ${b.tipMax} |`);
}
const kept = deals.flatMap(d => d.diffs.map(x => ({ pool: d.pool, seed: d.seed, file: d.file, ...x })));
console.log(`R-D 2d-2 lockstep: ${report.deals} deals, ${report.errors} errors, ${report.cuts} cuts, ${report.late} late`);
console.log(lines.join('\n'));
console.log(`\n## Moved picks kept: ${kept.length}`);
for (const x of kept.slice(0, 60)) console.log(JSON.stringify(x));
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 500));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
