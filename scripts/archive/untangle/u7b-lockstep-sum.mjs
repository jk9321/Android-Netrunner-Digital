// Untangle U7b's lockstep (brief u7b-rez-reads-walk.md rev 1, bars; red team S6): sums scripts/archive/untangle/u7b-lockstep.ts.
//   node scripts/archive/untangle/u7b-lockstep-sum.mjs <dir with the shard .txt files> [--json out.json]
// Reads, per pool and over all: decisions and moved picks per kind (cRez's share against the count's 11.8%), the time per
// decision parent against tip by kind and over all (the deal as the unit for the SE), moved cMain picks by class (rezRead,
// capCut, other), the Runner's first differences (expected 0), the cap-hit share and the meter's mean on Corp decisions
// parent against tip, the tip's walk tallies (kept must be 0), the copy check, errors, cuts, late deals and swallowed errors.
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
const tot = (f, keys) => deals.reduce((a, d) => Object.fromEntries(keys.map(k => [k, (a[k] ?? 0) + ((f(d) ?? {})[k] ?? 0)])), {});
const movedMain = tot(d => d.movedMain, ['rezRead', 'capCut', 'other']);
const walkT = tot(d => d.walk, ['asked', 'outOfScope', 'refused', 'kept']);
const mp = tot(d => d.meters?.parent, ['n', 'sum', 'hit']);
const mt = tot(d => d.meters?.tip, ['n', 'sum', 'hit']);
const runnerMoved = deals.flatMap(d => d.diffs.filter(x => x.k[0] === 'r').map(x => ({ pool: d.pool, seed: d.file ?? d.seed, ...x })));
const all = report.all.sum.by;
const head = [
  `# U7b lockstep: ${deals.length} deals (${pools.map(p => `${p} ${report.pools[p].deals}`).join(', ')}), ${errors.length} errors, ${cuts.length} cut, ${report.late} late`,
  `cRez moved: ${all.cRez.moved} of ${all.cRez.n} (${f2((100 * all.cRez.moved) / Math.max(1, all.cRez.n))}%; the count's in-play disagreement 11.8%, all windows, scope not applied).`,
  `cMain moved: ${all.cMain.moved} of ${all.cMain.n}: rezRead ${movedMain.rezRead}, capCut ${movedMain.capCut}, other ${movedMain.other}.`,
  `Runner first differences (expected 0): ${['rMain', 'rRun', 'rPrompt', 'rOff'].map(k => `${k} ${all[k]?.moved ?? 0}`).join(', ')}.`,
  `Corp decisions, cap hit: parent ${mp.hit} of ${mp.n} (${f2((100 * mp.hit) / Math.max(1, mp.n))}%), tip ${mt.hit} of ${mt.n} (${f2((100 * mt.hit) / Math.max(1, mt.n))}%). Meter mean: parent ${f2(mp.sum / Math.max(1, mp.n))}, tip ${f2(mt.sum / Math.max(1, mt.n))}.`,
  `The tip's walk: asked ${walkT.asked}, out of scope ${walkT.outOfScope}, refused ${walkT.refused}, kept-back > 0 ${walkT.kept} (R1: must be 0).`,
  `Worst kind: ${worst.k} ${f2(worst.per100)} per 100. Time tip/parent ${f2(100 * (report.all.sum.time.ratio - 1))}% ± ${f2(100 * report.all.sum.time.se)}.`,
  `Copy check (parent's pick against the played answer, self-play): ${copy}. Swallowed: play ${swallowed.play}, parent ${swallowed.parent}, tip ${swallowed.tip}.`,
];
lines.unshift(...head);
lines.push('\n## Runner first differences (up to 12)');
for (const x of runnerMoved.slice(0, 12)) lines.push('- ' + JSON.stringify(x));
lines.push('\n## First moved picks (up to 12)');
for (const d of deals.filter(d => d.nDiff).slice(0, 12)) lines.push(`- ${d.pool} ${d.file ?? d.seed}: ${JSON.stringify(d.diffs[0])}`);
if (errors.length) {
  lines.push('\n## Errors');
  for (const e of errors.slice(0, 10)) lines.push(`- ${e.pool ?? ''} ${e.file ?? e.seed ?? ''}: ${String(e.error).split('\n')[0].slice(0, 200)}`);
}
console.log(lines.join('\n'));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ ...report, worst, copy, swallowed, movedMain, walk: walkT, meters: { parent: mp, tip: mt }, runnerMoved }, null, 1));
