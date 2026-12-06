// R-270's lockstep sum, copied from R-264's: R-264's reports, plus the Runner's planner decisions (capR: decisions,
// capped on base and tip), their work on each tree (rw: percentiles, the cap's sizing is the tip's p99 uncapped), and the
// first differences on a decision the Runner's cap stopped ('runner:cap').
//   node scripts/runner-rework/r270/lockstep-sum.mjs <dir of the run's output>
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const dir = args[0];
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
// --cap X: the capped share a Runner cap of X would give, read off the tip's uncapped work (a decision whose work reaches X)
const capAt = args.includes('--cap') ? Number(args[args.indexOf('--cap') + 1]) : null;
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
  const firstDiff = {};
  const cap = { look: 0, base: 0, tip: 0, either: 0 };
  const capR = { look: 0, base: 0, tip: 0, either: 0 };
  const rw = { tip: [], base: [] };
  const capByDeck = {};
  const capMoves = [];
  const games = [];
  const walkQ = { base: 0, tip: 0, fired: 0, jack: 0 };
  const tao = { n: 0, baseMs: 0, tipMs: 0, baseMax: 0, tipMax: 0, fired: 0, corp: 0 };
  const firedAsks = [];
  const capByClass = {};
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
    add(capR, d.capR);
    for (const x of d.rw?.tip ?? []) rw.tip.push(x);
    for (const x of d.rw?.base ?? []) rw.base.push(x);
    add((capByDeck[d.corpDeck ?? '?'] ??= {}), d.cap);
    for (const m of d.capMoves ?? []) capMoves.push({ pool: d.pool, seed: d.seed ?? d.file, ...m });
    add(walkQ, d.walkQ);
    if (d.tao) for (const k of Object.keys(tao)) tao[k] = k.endsWith('Max') ? Math.max(tao[k], d.tao[k]) : tao[k] + d.tao[k];
    for (const x of d.fired ?? []) firedAsks.push({ pool: d.pool, seed: d.seed ?? d.file, corp: d.corpDeck, ...x });
    for (const [c, v] of Object.entries(d.capByClass ?? {})) add((capByClass[c] ??= {}), v);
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
  return { capR, rw, walkQ, tao, firedAsks, capByClass, by, byCommit, otherBy, traced, classBoards, rezDir, firstDiff, cap, capByDeck, capMoves, games, copy, checked, cancels, moved, timeBySide, time: { ratio: r, se, deals: n } };
}

const pools = [...new Set(deals.map(d => d.pool))].sort();
const report = { deals: deals.length, errors: errors.length, cuts: cuts.length, late: deals.filter(d => d.late).length, pools: {}, all: null };
const lines = [];
const groups = { all: () => true, ...Object.fromEntries(['fired', 'stop', 'tao'].map(c => [c, d => (d.classBoards?.[c] ?? 0) > 0])) };
const pct = (n, of) => (of ? `${f2((100 * n) / of)}%` : '-');
for (const p of [...pools, ...Object.keys(groups)]) {
  const ds = groups[p] ? deals.filter(groups[p]) : deals.filter(d => d.pool === p);
  const s = sum(ds);
  if (p === 'all') report.all = s;
  else report.pools[p] = s;
  if (!ds.length) continue;
  lines.push(`\n## ${p}: ${ds.length} deals; moved picks ${s.moved} (games ${s.games.length}); copy check ${s.copy}; checked equal boards ${s.checked}, moves that cancel ${s.cancels}`);
  lines.push(`boards by class: ${JSON.stringify(s.classBoards)}`);
  lines.push(`Tāo's swap (item C): ${s.tao.n} asks (Corp ${s.tao.corp}), fired ${s.tao.fired} (${pct(s.tao.fired, s.tao.n)}); ms base ${Math.round(s.tao.baseMs)} tip ${Math.round(s.tao.tipMs)}, worst base ${Math.round(s.tao.baseMax)} tip ${Math.round(s.tao.tipMax)}`);
  const fd = k => s.firstDiff[k] ?? 0;
  lines.push(`first differences (side:class): Runner fired ${fd('runner:fired')}, stop ${fd('runner:stop')}, other ${fd('runner:other')}; Corp fired ${fd('corp:fired')}, stop ${fd('corp:stop')}, other ${fd('corp:other')}, Corp cap moves ${fd('corp:cap')}`);
  lines.push(`walk questions (tip ${s.walkQ.tip}, base ${s.walkQ.base}): fired no rerun ${s.walkQ.fired}, jack-out line ${s.walkQ.jack} (${pct(s.walkQ.fired + s.walkQ.jack, s.walkQ.tip)}); fired asks ${s.firedAsks.length} (Runner ${s.firedAsks.filter(x => x.side === 'runner').length}, Corp ${s.firedAsks.filter(x => x.side === 'corp').length}), picks moved there ${s.firedAsks.filter(x => x.moved).length}`);
  lines.push(`cap share by class: ${Object.entries(s.capByClass).map(([c, v]) => `${c} ${v.look} decisions, base ${pct(v.base, v.look)}, tip ${pct(v.tip, v.look)}`).join('; ')}`);
  lines.push(`Corp rez windows moved (tip rezzes where base passed / tip passes where base rezzed / other): ${JSON.stringify(s.rezDir)}`);
  lines.push(`cap share (Corp look-ahead decisions ${s.cap.look}): base ${pct(s.cap.base, s.cap.look)}, tip ${pct(s.cap.tip, s.cap.look)}`);
  if (p === 'all') {
    // S1 (rev 1 red team): the Runner's capped rate per Runner deck, of its main decisions and of its planner decisions
    const byDeck = {};
    for (const d of ds) {
      const x = (byDeck[d.runnerDeck ?? '?'] ??= { deals: 0, main: 0, look: 0, tip: 0, at: 0 });
      x.deals++;
      x.main += d.dec?.rMain?.n ?? 0;
      x.look += d.capR?.look ?? 0;
      x.tip += d.capR?.tip ?? 0;
      if (capAt !== null) x.at += (d.rw?.tip ?? []).filter(w => w >= capAt).length;
    }
    // P3's restated bar: each side's time per decision by deck (Runner deck, then Corp deck), base and tip
    for (const [label, key] of [['Runner deck', 'runnerDeck'], ['Corp deck', 'corpDeck']]) {
      const t = {};
      for (const d of ds) {
        const x = (t[d[key] ?? '?'] ??= { deals: 0, rn: 0, rb: 0, rt: 0, cn: 0, cb: 0, ct: 0 });
        x.deals++;
        for (const [k, v] of Object.entries(d.dec ?? {})) {
          const c = k.startsWith('c');
          x[c ? 'cn' : 'rn'] += v.n;
          x[c ? 'cb' : 'rb'] += v.baseMs;
          x[c ? 'ct' : 'rt'] += v.tipMs;
        }
      }
      lines.push(`| ${label} | deals | Runner ms/dec base | tip | change | Corp ms/dec base | tip | change |`);
      lines.push('|---|--:|--:|--:|--:|--:|--:|--:|');
      for (const [deck, x] of Object.entries(t).sort((a, b) => b[1].rb / (b[1].rn || 1) - a[1].rb / (a[1].rn || 1)))
        lines.push(`| ${deck} | ${x.deals} | ${f2(x.rb / x.rn)} | ${f2(x.rt / x.rn)} | ${f2(100 * (x.rt / x.rb - 1))}% | ${f2(x.cb / x.cn)} | ${f2(x.ct / x.cn)} | ${f2(100 * (x.ct / x.cb - 1))}% |`);
    }
    // A game's Runner time alone (P3: none over 600 s), the five worst deals by the tip's
    const rTime = d => Object.entries(d.dec ?? {}).filter(([k]) => !k.startsWith('c')).reduce((a, [, v]) => ({ b: a.b + v.baseMs, t: a.t + v.tipMs }), { b: 0, t: 0 });
    const worstR = ds.map(d => ({ d, ...rTime(d) })).sort((a, b) => b.t - a.t).slice(0, 5);
    lines.push(`worst games by Runner time (tip s / base s): ${worstR.map(x => `${x.d.pool}:${x.d.seed ?? x.d.file} ${x.d.runnerDeck} ${Math.round(x.t / 1000)}/${Math.round(x.b / 1000)}`).join('; ')}`);
    for (const tree of ['base', 'tip'])
      for (const side of ['runner', 'corp']) {
        const w = ds.flatMap(d => d.ms?.[tree]?.[side] ?? []).sort((a, b) => a - b);
        if (!w.length) continue;
        const q = f => w[Math.min(w.length - 1, Math.ceil(f * w.length) - 1)];
        lines.push(`per-decision ms (${tree}, ${side}, ${w.length} asks): mean ${f2(w.reduce((a, b) => a + b, 0) / w.length)}, p99 ${q(0.99)}, p99.9 ${q(0.999)}, max ${w[w.length - 1]}`);
      }
    const tot = Object.values(byDeck).reduce((a, x) => ({ main: a.main + x.main, look: a.look + x.look, tip: a.tip + x.tip, at: a.at + x.at }), { main: 0, look: 0, tip: 0, at: 0 });
    lines.push(`Runner capped (tip) of main decisions: ${pct(tot.tip, tot.main)} (${tot.tip} of ${tot.main}; planner decisions ${tot.look})${capAt !== null ? `; at a cap of ${capAt}: ${pct(tot.at, tot.main)} (${tot.at})` : ''}`);
    lines.push(`| Runner deck | deals | main decisions | planner decisions | tip capped | of main |${capAt !== null ? ` at ${capAt} | of main |` : ''}`);
    lines.push(`|---|--:|--:|--:|--:|--:|${capAt !== null ? '--:|--:|' : ''}`);
    for (const [deck, x] of Object.entries(byDeck).sort((a, b) => (capAt !== null ? b[1].at / (b[1].main || 1) - a[1].at / (a[1].main || 1) : b[1].tip / (b[1].main || 1) - a[1].tip / (a[1].main || 1))))
      lines.push(`| ${deck} | ${x.deals} | ${x.main} | ${x.look} | ${x.tip} | ${pct(x.tip, x.main)} |${capAt !== null ? ` ${x.at} | ${pct(x.at, x.main)} |` : ''}`);
  }
  lines.push(`Runner planner decisions ${s.capR.look}: capped base ${pct(s.capR.base, s.capR.look)}, tip ${pct(s.capR.tip, s.capR.look)}; Runner cap moves ${fd('runner:cap')}`);
  for (const tree of ['tip', 'base']) {
    const w = [...s.rw[tree]].sort((a, b) => a - b);
    if (!w.length) continue;
    const q = f => w[Math.min(w.length - 1, Math.ceil(f * w.length) - 1)];
    lines.push(`Runner planner work (${tree}, ${w.length} decisions): p50 ${q(0.5)}, p90 ${q(0.9)}, p95 ${q(0.95)}, p99 ${q(0.99)}, p99.5 ${q(0.995)}, p99.9 ${q(0.999)}, max ${w[w.length - 1]}`);
  }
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
console.log(`R-270 lockstep: ${report.deals} deals, ${report.errors} errors, ${report.cuts} cuts, ${report.late} late`);
console.log(lines.join('\n'));
console.log(`\n## Moved picks kept: ${kept.length}`);
for (const x of kept.slice(0, 60)) console.log(JSON.stringify(x));
console.log(`\n## Fired asks: ${report.all.firedAsks.length}`);
for (const x of report.all.firedAsks.slice(0, 100)) console.log(JSON.stringify(x));
console.log(`\n## Cap moves (Corp, and the Runner since R-270): ${report.all.capMoves.length}`);
for (const x of report.all.capMoves.slice(0, 60)) console.log(JSON.stringify(x));
const order = x => ((x.cls ?? []).includes('fired') ? 0 : (x.cls ?? []).includes('stop') ? 1 : 2);
for (const [name, k] of [['fired asks', 0], ['stop boards (item 0)', 1], ['other boards (bar: 0)', 2]]) {
  const rows = kept.filter(x => order(x) === k);
  console.log(`\n## First differences located, ${name} (kept rows): ${rows.length}`);
  for (const x of rows.slice(0, 60)) console.log(JSON.stringify(x));
}
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 500));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
