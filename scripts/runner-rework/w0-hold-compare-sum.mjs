/**
 * Sums scripts/runner-rework/w0-hold-compare.ts (R-C1 W0 bar 2a): per pool, the deals, the serverHold calls, the distinct
 * calls compared whole against BASE's hold.ts, the differences and errors; the first differences shown. R-C1 W0b: keep's
 * reachSets differences, every changed answer by class and direction (`classes`: "kind when classes dir", how many
 * flipped), the oracle's labels on the judged sample per class and direction (toward / away / same / unknown), the
 * coverage (distinct calls per class), and the away answers listed.
 *
 *   node scripts/runner-rework/w0-hold-compare-sum.mjs <dir of shard outputs>
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
if (!dir) throw new Error('usage: w0-hold-compare-sum.mjs <dir>');
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt') && !f.startsWith('done-')) files.push(p);
  }
};
walk(dir);
const by = {};
const shown = [];
let errors = 0;
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.seed === undefined) continue;
    const p = (by[x.pool] ??= { deals: 0, calls: 0, distinct: 0, diffs: 0, errors: 0, dealsWithDiffs: 0 });
    p.deals++;
    p.calls += x.calls ?? 0;
    p.distinct += x.distinct ?? 0;
    p.diffs += x.diffs ?? 0;
    if (x.diffs) p.dealsWithDiffs++;
    if (x.kind === 'error') {
      p.errors++;
      errors++;
      if (shown.length < 10) shown.push({ pool: x.pool, seed: x.seed, error: x.error });
    }
    for (const d of x.first ?? []) if (shown.length < 10) shown.push({ pool: x.pool, seed: x.seed, ...d });
  }
console.log(`${files.length} shard files`);
for (const [pool, p] of Object.entries(by)) console.log(`${pool}: ${p.deals} deals, ${p.calls} serverHold calls, ${p.distinct} distinct compared, ${p.diffs} differences (${p.dealsWithDiffs} deals), ${p.errors} errors`);
const all = Object.values(by).reduce((a, p) => ({ distinct: a.distinct + p.distinct, diffs: a.diffs + p.diffs }), { distinct: 0, diffs: 0 });
console.log(`total: ${all.distinct} distinct compared, ${all.diffs} differences, ${errors} errors`);
// W0b: reach, classes, oracle labels, coverage
const reach = { asked: 0, distinct: 0, diffs: 0 };
const classes = {};
const labels = {};
const covered = {};
const away = [];
let unjudged = 0;
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.seed === undefined) continue;
    for (const k of ['asked', 'distinct', 'diffs']) reach[k] += x.reach?.[k] ?? 0;
    for (const [k, v] of Object.entries(x.classes ?? {})) {
      const e = (classes[k] ??= { n: 0, flips: 0, judged: 0 });
      e.n += v.n;
      e.flips += v.flips;
      e.judged += v.judged ?? 0;
    }
    for (const [k, v] of Object.entries(x.covered ?? {})) covered[k] = (covered[k] ?? 0) + v;
    unjudged += x.unjudged ?? 0;
    for (const j of x.judged ?? []) {
      const cls = [...new Set(j.cls.map(c => c.split(':').slice(0, 2).join(':').replace(/@.*/, '')))].sort().join('+');
      const k = `${j.kind} ${j.when ?? (j.rest ? 'restOfTurn' : 'runnerTurn')} ${cls} ${j.dir}`;
      const e = (labels[k] ??= { toward: 0, away: 0, same: 0, unknown: 0 });
      e[j.change] = (e[j.change] ?? 0) + 1;
      if (j.change === 'away' && away.length < 30) away.push({ pool: '?', ...j });
    }
  }
console.log(`reachSets: ${reach.asked} asked, ${reach.distinct} distinct, ${reach.diffs} differences`);
console.log('changed answers by class (kind when classes dir: n, holds flipped, judged; oracle on the judged: toward/away/same/unknown):');
for (const k of Object.keys(classes).sort()) {
  const c = classes[k];
  const l = labels[k] ?? {};
  console.log(`  ${k}: ${c.n}, flipped ${c.flips}, judged ${c.judged}; oracle ${l.toward ?? 0}/${l.away ?? 0}/${l.same ?? 0}/${l.unknown ?? 0}`);
}
const other = Object.entries(classes).filter(([k]) => k.split(' ')[2].split('+').includes('other')).reduce((n, [, c]) => n + c.n, 0);
console.log(`changed answers on a board of no class ('other'): ${other}; not judged (past ORACLE_MAX): ${unjudged}`);
console.log(`coverage (distinct calls per class): ${JSON.stringify(covered)}`);
for (const a of away) console.log(`away: ${JSON.stringify(a).slice(0, 500)}`);
for (const s of shown) console.log(JSON.stringify(s).slice(0, 600));
