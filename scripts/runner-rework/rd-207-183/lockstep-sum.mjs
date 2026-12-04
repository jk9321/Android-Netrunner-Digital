// R-207 (a) and R-183's lockstep sum (brief runner-rework/briefs/rd-207-183.md, bar 1; red team M2, M6): copied
// from R-235's. Reads, per pool, over all and for the 6.9.4e boards: first differences split (no class: bar 0 for both
// sides; a class, 'approach', 'approachBoard' or 'angelique': listed), the rez model port's asks on 6.9.4e boards and
// its differences (M2), the new entry's reach by decision kind (M6), the named reads, and time.
//   node scripts/runner-rework/rd-207-183/lockstep-sum.mjs <dir of the run's output>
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
  const rezDir = {};
  const firstDiff = { runnerClass: 0, runnerOther: 0, corpCap: 0, corpClass: 0, corpOther: 0 };
  const reach = {};
  const rezLine = { asked: 0, askedApproach: 0, diff: 0, diffApproach: 0 };
  const realStops = {};
  const rezLineDiffs = [];
  const cap = { look: 0, base: 0, tip: 0, either: 0 };
  const capByDeck = {};
  const capMoves = [];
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
    add(rezDir, d.rezDir);
    add(firstDiff, d.firstDiff);
    add(rezLine, d.rezLine);
    add(reach, d.reach);
    add(realStops, d.realStops);
    for (const x of d.rezLineDiffs ?? []) rezLineDiffs.push({ pool: d.pool, seed: d.seed ?? d.file, ...x });
    add(cap, d.cap);
    add((capByDeck[d.corpDeck ?? '?'] ??= {}), d.cap);
    for (const m of d.capMoves ?? []) capMoves.push({ pool: d.pool, seed: d.seed ?? d.file, ...m });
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
  return { by, byCommit, otherBy, traced, classBoards, fire, reach, rezDir, firstDiff, rezLine, realStops, rezLineDiffs, cap, capByDeck, capMoves, games, copy, checked, cancels, moved, timeBySide, time: { ratio: r, se, deals: n } };
}

const pools = [...new Set(deals.map(d => d.pool))].sort();
const report = { deals: deals.length, errors: errors.length, cuts: cuts.length, late: deals.filter(d => d.late).length, pools: {}, all: null };
const lines = [];
const groups = { all: () => true, approachBoard: d => (d.classBoards?.approachBoard ?? 0) > 0, approachAsks: d => (d.classBoards?.approach ?? 0) > 0, angelique: d => (d.classBoards?.angelique ?? 0) > 0 };
const pct = (n, of) => (of ? `${f2((100 * n) / of)}%` : '-');
for (const p of [...pools, ...Object.keys(groups)]) {
  const ds = groups[p] ? deals.filter(groups[p]) : deals.filter(d => d.pool === p);
  const s = sum(ds);
  if (p === 'all') report.all = s;
  else report.pools[p] = s;
  if (!ds.length) continue;
  lines.push(`\n## ${p}: ${ds.length} deals; moved picks ${s.moved} (games ${s.games.length}); copy check ${s.copy}; checked equal boards ${s.checked}, moves that cancel ${s.cancels}`);
  lines.push(`boards by class: ${JSON.stringify(s.classBoards)}`);
  lines.push(`fire counts (tip): ${JSON.stringify(s.fire)}; reach by side:how:kind (M6; reader 2 'runner:act:rRun' expected 0): ${JSON.stringify(s.reach)}`);
  lines.push(`first differences: Runner other ${s.firstDiff.runnerOther} (bar 0), Runner on a class ${s.firstDiff.runnerClass} (listed); Corp other ${s.firstDiff.corpOther} (bar 0), Corp on a class ${s.firstDiff.corpClass} (listed), Corp cap moves ${s.firstDiff.corpCap} (listed)`);
  lines.push(`rez model port (M2): asked ${s.rezLine.asked}, on 6.9.4e boards ${s.rezLine.askedApproach}; differ ${s.rezLine.diff}, on 6.9.4e boards ${s.rezLine.diffApproach}`);
  lines.push(`redirected runs (real game, base play): Corp stops and prompt answers, steals, approached, ended before the approach: ${JSON.stringify(s.realStops)}`);
  lines.push(`Corp rez windows moved (D2): ${JSON.stringify(s.rezDir)}`);
  lines.push(`cap share (Corp look-ahead decisions ${s.cap.look}): base ${pct(s.cap.base, s.cap.look)}, tip ${pct(s.cap.tip, s.cap.look)}`);
  if (p === 'all') {
    lines.push('| Corp deck | look-ahead decisions | base capped | tip capped |');
    lines.push('|---|--:|--:|--:|');
    for (const [deck, c] of Object.entries(s.capByDeck).sort((a, b) => b[1].base / (b[1].look || 1) - a[1].base / (a[1].look || 1))) lines.push(`| ${deck} | ${c.look} | ${pct(c.base, c.look)} | ${pct(c.tip, c.look)} |`);
  }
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
console.log(`R-207/R-183 lockstep: ${report.deals} deals, ${report.errors} errors, ${report.cuts} cuts, ${report.late} late`);
console.log(lines.join('\n'));
console.log(`\n## Moved picks kept: ${kept.length}`);
for (const x of kept.slice(0, 60)) console.log(JSON.stringify(x));
console.log(`\n## Corp cap moves: ${report.all.capMoves.length}`);
for (const x of report.all.capMoves.slice(0, 60)) console.log(JSON.stringify(x));
console.log(`\n## Rez model port differences (M2; kept rows): ${report.all.rezLineDiffs.length}`);
for (const x of report.all.rezLineDiffs.slice(0, 60)) console.log(JSON.stringify(x));
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 500));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
