// R-254's lockstep sum, copied from R-253's: per pool, over all and for each class's deals (econ, counters, lethe), first
// differences by side and by the item (commit) that carries them, the take agreement (M8, co-read C1: the walk's
// predicted Corp take against the AI Corp's answer, base and tip, line and static; all, trash, bounce, econ, lethe), the
// cap share and time; then the Lethe boards' first differences (rev 2) and the take rows whose prediction moved.
//   node scripts/value-owners/r254/lockstep-sum.mjs <dir of the run's output>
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
  const rezDir = {};
  const firstDiff = { runnerClass: 0, runnerOther: 0, corpCap: 0, corpClass: 0, corpOther: 0 };
  const cap = { look: 0, base: 0, tip: 0, either: 0 };
  const capByDeck = {};
  const capMoves = [];
  const takes = {};
  const takeRows = [];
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
    add(rezDir, d.rezDir);
    add(firstDiff, d.firstDiff);
    add(cap, d.cap);
    add(takes, d.takes);
    for (const x of d.takeRows ?? []) takeRows.push({ pool: d.pool, seed: d.seed ?? d.file, ...x });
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
  return { by, byCommit, otherBy, traced, classBoards, rezDir, firstDiff, takes, takeRows, cap, capByDeck, capMoves, games, copy, checked, cancels, moved, timeBySide, time: { ratio: r, se, deals: n } };
}

const pools = [...new Set(deals.map(d => d.pool))].sort();
const report = { deals: deals.length, errors: errors.length, cuts: cuts.length, late: deals.filter(d => d.late).length, pools: {}, all: null };
const lines = [];
const groups = { all: () => true, ...Object.fromEntries(['econ', 'counters', 'lethe'].map(c => [c, d => (d.classBoards?.[c] ?? 0) > 0])) };
const pct = (n, of) => (of ? `${f2((100 * n) / of)}%` : '-');
for (const p of [...pools, ...Object.keys(groups)]) {
  const ds = groups[p] ? deals.filter(groups[p]) : deals.filter(d => d.pool === p);
  const s = sum(ds);
  if (p === 'all') report.all = s;
  else report.pools[p] = s;
  if (!ds.length) continue;
  lines.push(`\n## ${p}: ${ds.length} deals; moved picks ${s.moved} (games ${s.games.length}); copy check ${s.copy}; checked equal boards ${s.checked}, moves that cancel ${s.cancels}`);
  lines.push(`boards by class: ${JSON.stringify(s.classBoards)}`);
  lines.push(`first differences: Runner on a class ${s.firstDiff.runnerClass}, Runner on no class ${s.firstDiff.runnerOther}; Corp on a class ${s.firstDiff.corpClass}, Corp on no class ${s.firstDiff.corpOther}, Corp cap moves ${s.firstDiff.corpCap} (all listed by item below)`);
  {
    const t = s.takes;
    lines.push('take agreement (M8, co-read C1): Corp takes in a run with a choice; the walk\'s predicted take = the AI Corp\'s answer');
    lines.push('| takes | in a run | with a choice | AI Corp tip moved | base line has | base line agrees | tip line has | tip line agrees | base static agrees | tip static agrees | prediction moved |');
    lines.push('|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|');
    for (const g of ['all', 'trash', 'bounce', 'econ', 'lethe']) {
      const v = k => t[`${g}:${k}`] ?? 0;
      const c = v('choice');
      if (!v('n')) continue;
      lines.push(`| ${g} | ${v('n')} | ${c} | ${v('corpMoved')} | ${v('baseLineHas')} | ${v('baseLineAgree')} (${pct(v('baseLineAgree'), v('baseLineHas'))}) | ${v('tipLineHas')} | ${v('tipLineAgree')} (${pct(v('tipLineAgree'), v('tipLineHas'))}) | ${v('baseStaticAgree')} (${pct(v('baseStaticAgree'), c)}) | ${v('tipStaticAgree')} (${pct(v('tipStaticAgree'), c)}) | ${v('predMoved')} |`);
    }
  }
  lines.push(`Corp rez windows moved (tip rezzes where base passed / tip passes where base rezzed / other): ${JSON.stringify(s.rezDir)}`);
  lines.push(`cap share (Corp look-ahead decisions ${s.cap.look}): base ${pct(s.cap.base, s.cap.look)}, tip ${pct(s.cap.tip, s.cap.look)}`);
  if (p === 'all') {
    lines.push('| Corp deck | look-ahead decisions | base capped | tip capped |');
    lines.push('|---|--:|--:|--:|');
    for (const [deck, c] of Object.entries(s.capByDeck).sort((a, b) => b[1].base / (b[1].look || 1) - a[1].base / (a[1].look || 1))) lines.push(`| ${deck} | ${c.look} | ${pct(c.base, c.look)} | ${pct(c.tip, c.look)} |`);
  }
  lines.push('moved picks by item (the first commit that moves them; kind:class):');
  for (const [c, tags] of Object.entries(s.byCommit)) lines.push(`  ${c}: ${JSON.stringify(tags)}`);
  lines.push(`moved at a board of no class, by kind and card or action: ${JSON.stringify(s.otherBy)}`);
  lines.push('moved picks by kind:first commit:');
  for (const [k, n] of Object.entries(s.traced).sort()) lines.push(`  ${k}: ${n}`);
  lines.push(`games with moved picks: ${s.games.slice(0, 40).join('; ')}`);
  lines.push(`time tip/base ${f2(100 * (s.time.ratio - 1))}% ± ${f2(100 * s.time.se)} (SE, the deal the unit); Runner ${f2(100 * (s.timeBySide.runner.t / s.timeBySide.runner.b - 1))}%, Corp ${f2(100 * (s.timeBySide.corp.t / s.timeBySide.corp.b - 1))}%`);
  lines.push('| kind | decisions | base ms/dec | tip ms/dec | time | base worst ms | tip worst ms |');
  lines.push('|---|--:|--:|--:|--:|--:|--:|');
  for (const [k, b] of Object.entries(s.by).sort()) lines.push(`| ${k} | ${b.n} | ${f2(b.baseMs / b.n)} | ${f2(b.tipMs / b.n)} | ${f2(100 * (b.tipMs / b.baseMs - 1))}% | ${b.baseMax} | ${b.tipMax} |`);
}
const kept = deals.flatMap(d => d.diffs.map(x => ({ pool: d.pool, seed: d.seed, file: d.file, ...x })));
console.log(`R-254 lockstep: ${report.deals} deals, ${report.errors} errors, ${report.cuts} cuts, ${report.late} late`);
console.log(lines.join('\n'));
console.log(`\n## Moved picks kept: ${kept.length}`);
for (const x of kept.slice(0, 60)) console.log(JSON.stringify(x));
console.log(`\n## Corp cap moves: ${report.all.capMoves.length}`);
for (const x of report.all.capMoves.slice(0, 60)) console.log(JSON.stringify(x));
const lethe = kept.filter(x => (x.cls ?? []).includes('lethe'));
console.log(`\n## Lethe boards' first differences (rev 2; kept rows): ${lethe.length}`);
for (const x of lethe.slice(0, 60)) console.log(JSON.stringify(x));
const movedTakes = report.all.takeRows.filter(x => x.baseLine !== x.tipLine || x.baseStatic !== x.tipStatic);
console.log(`\n## Take rows whose prediction moved (kept rows): ${movedTakes.length} of ${report.all.takeRows.length}`);
for (const x of movedTakes.slice(0, 60)) console.log(JSON.stringify(x));
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 500));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
