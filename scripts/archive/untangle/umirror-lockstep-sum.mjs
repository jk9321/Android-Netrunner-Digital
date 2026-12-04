// Untangle U-M build's lockstep (brief u-mirror-count.md rev 2, "Bars"): sums scripts/archive/untangle/umirror-lockstep.ts.
//   node scripts/archive/untangle/umirror-lockstep-sum.mjs <dir with the shard .txt files>
// Reads, per pool: the decisions and the differences (a prompt's card list compared as a set), each deal's FIRST
// difference attributed to the parent's fires at that decision (a built item, by commit group; an item the build kept;
// none), the Runner's first differences (bar: 0), the Corp main time parent against tip (warm: both asked at every
// decision; per-deal SE), E1's two forms at the parent's money step, the copy check and the errors.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [dir] = process.argv.slice(2);
const GROUPS = {
  'c1 quiet': ['C2', 'C3', 'C8', 'D3', 'D4', 'D8', 'D9', 'D11', 'D15', 'D16'],
  'c2 placement': ['B0', 'B2', 'B4', 'B9'],
  'c3 asset cover': ['B7'],
  'c4 planner/per-card': ['A3', 'C1', 'C4'],
  'c5 prompts': ['D7', 'D10', 'D12'],
  'c6 E1': ['money'],
};
const KEPT_DEBTS = ['D6', 'D20'];
const groupOf = f => Object.keys(GROUPS).filter(g => GROUPS[g].some(x => f.includes(x)));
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
const mean = xs => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const se = xs => (xs.length > 1 ? Math.sqrt(xs.reduce((a, x) => a + (x - mean(xs)) ** 2, 0) / (xs.length - 1) / xs.length) : 0);
const f2 = x => x.toFixed(2);
const pct = (a, b) => `${((100 * (a - b)) / Math.max(1, b)).toFixed(1)}%`;

console.log(`U-M lockstep: ${deals.length} deals (${files.length} files), ${errors.length} errors, ${cuts.length} cut, ${deals.filter(d => d.late).length} late`);
for (const pool of [...new Set(deals.map(d => d.pool))]) {
  const P = deals.filter(d => d.pool === pool);
  console.log(`\n== ${pool}: ${P.length} deals`);
  const dec = {};
  for (const d of P) for (const [k, v] of Object.entries(d.dec)) {
    dec[k] ??= { n: 0, parentMs: 0, tipMs: 0 };
    for (const f of ['n', 'parentMs', 'tipMs']) dec[k][f] += v[f];
  }
  console.log('decisions by kind (n, parent s, tip s, tip vs parent):');
  for (const [k, v] of Object.entries(dec).sort()) console.log(`  ${k.padEnd(16)} ${String(v.n).padStart(7)}  ${(v.parentMs / 1000).toFixed(0).padStart(6)}  ${(v.tipMs / 1000).toFixed(0).padStart(6)}  ${pct(v.tipMs, v.parentMs)}`);
  // Corp main time per deal: tip/parent - 1, the deal the unit
  const ratio = P.filter(d => d.dec['corp:main']?.parentMs > 0).map(d => d.dec['corp:main'].tipMs / d.dec['corp:main'].parentMs - 1);
  console.log(`corp:main time per deal: ${f2(100 * mean(ratio))}% ± ${f2(100 * se(ratio))} (SE, ${ratio.length} deals)`);
  const n = P.reduce((a, d) => a + Object.values(d.dec).reduce((x, v) => x + v.n, 0), 0);
  const nDiff = P.reduce((a, d) => a + d.nDiff, 0);
  console.log(`differences: ${nDiff} of ${n} decisions (${f2(nDiff / P.length)} a game); copy check (parent's copy vs played): ${P.reduce((a, d) => a + d.copyDiff, 0)}`);
  // Every difference by side:kind and fires (all of them, not only the first)
  const by = {};
  for (const d of P) for (const [k, v] of Object.entries(d.diffBy)) by[k] = (by[k] ?? 0) + v;
  const byGroup = {};
  for (const [k, v] of Object.entries(by)) {
    const fires = k.split('|')[1].split('+');
    const gs = groupOf(fires);
    const g = gs.length ? gs.join(' & ') : fires.some(f => KEPT_DEBTS.includes(f)) ? 'kept debt only (D6/D20)' : fires[0] === 'none' ? 'no fire' : `kept items only (${fires.join('+')})`;
    byGroup[g] = (byGroup[g] ?? 0) + v;
  }
  console.log('all differences by commit group of the parent\'s fires (a decision where several groups fired counts once, under all of them):');
  for (const [g, v] of Object.entries(byGroup).sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(6)}  ${f2(v / P.length)} a game  ${g}`);
  const first = P.map(d => d.firstDiff).filter(Boolean);
  const runnerFirst = first.filter(f => f.k.startsWith('runner'));
  console.log(`first differences: ${first.length} deals; Runner first differences: ${runnerFirst.length} (bar 0)`);
  const fBy = {};
  for (const f of first) {
    const gs = groupOf(f.fires);
    const g = gs.length ? gs.join(' & ') : f.fires.some(x => KEPT_DEBTS.includes(x)) ? 'kept debt only' : f.fires.length ? `kept items only (${f.fires.join('+')})` : 'no fire';
    fBy[g] = (fBy[g] ?? 0) + 1;
  }
  for (const [g, v] of Object.entries(fBy).sort((a, b) => b[1] - a[1])) console.log(`  ${String(v).padStart(5)}  ${g}`);
  const unattributed = first.filter(f => !groupOf(f.fires).length);
  for (const f of [...runnerFirst, ...unattributed].slice(0, 8)) console.log(`  UNATTRIBUTED ${pool} T${f.T} step ${f.step} ${f.k} fires=[${f.fires.join(',')}] plan=${f.plan} src=${f.src ?? ''}\n    parent ${f.parent}\n    tip    ${f.tip}`);
  // E1 at the parent's money step over the look-ahead's pick
  const e1 = {};
  for (const d of P) for (const [k, v] of Object.entries(d.e1)) e1[k] = (e1[k] ?? 0) + v;
  const narrow = Object.entries(e1).filter(([k]) => k.includes(':narrow')).reduce((a, [, v]) => a + v, 0);
  const wide = Object.entries(e1).filter(([k]) => k.includes(':wide')).reduce((a, [, v]) => a + v, 0);
  console.log(`E1: money over the look-ahead ${Object.values(e1).reduce((a, b) => a + b, 0)}; narrow form (agenda installed this turn) ${narrow} (${(narrow / P.length).toFixed(3)} a game); wide form (any turn's agenda) ${wide} (${(wide / P.length).toFixed(3)} a game); ${JSON.stringify(e1)}`);
  for (const ex of P.flatMap(d => d.e1ex.map(x => ({ seed: d.seed, ...x }))).slice(0, 4)) console.log(`  e1 ${pool} ${ex.seed} T${ex.T} narrow=${ex.narrow} wide=${ex.wide} money ${ex.money}\n     planned ${ex.planned}\n     tip ${ex.tip}`);
  const swal = P.reduce((a, d) => ({ play: a.play + d.swallowed.play, parent: a.parent + d.swallowed.parent, tip: a.tip + d.swallowed.tip }), { play: 0, parent: 0, tip: 0 });
  console.log(`swallowed: ${JSON.stringify(swal)}`);
}
for (const e of errors.slice(0, 5)) console.log(`ERROR ${e.pool ?? ''} ${e.seed ?? ''}: ${e.error.slice(0, 300)}`);
