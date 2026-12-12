// R-272b step 0: sums scripts/r272b/step0.ts MODE=recall rows. node scripts/r272b/sum.mjs rows*.jsonl [--muse seeds]
import { readFileSync } from 'node:fs';

const files = process.argv.slice(2).filter(a => !a.startsWith('--'));
const rows = files.flatMap(f => readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
const inf = x => (x === null ? -Infinity : x);
const KS = [1, 2, 3, 4, 5];
const fmt = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '-');

function pick(r, v, k, decline) {
  const s = v === 'a' ? r.pa : r.pb;
  const order = s.map((_, i) => i).sort((a, b) => s[b] - s[a] || a - b);
  const keep = new Set(order.slice(0, k));
  if (decline && r.decl >= 0) keep.add(r.decl);
  return keep;
}

function table(title, list) {
  const fams = new Map();
  for (const r of list) {
    if (!fams.has(r.fam)) fams.set(r.fam, []);
    fams.get(r.fam).push(r);
  }
  const allMs = list.filter(r => r.depth === 0).reduce((n, r) => n + r.ms.reduce((a, b) => a + b, 0), 0);
  console.log(`\n## ${title}\n`);
  console.log('| family | owner | asks | mean answers | full ms/ask | share of these asks\' time |');
  console.log('|---|---|--:|--:|--:|--:|');
  const sorted = [...fams].map(([f, rs]) => [f, rs, rs.filter(r => r.depth === 0).reduce((n, r) => n + r.ms.reduce((a, b) => a + b, 0), 0)]).sort((a, b) => b[2] - a[2]);
  for (const [f, rs, ms] of sorted.slice(0, 25)) {
    const top = rs.filter(r => r.depth === 0);
    console.log(`| ${f} | ${rs[0].owner ?? 'none: full'} | ${rs.length} | ${fmt(rs.reduce((n, r) => n + r.n, 0) / rs.length)} | ${fmt(top.length ? ms / top.length : 0)} | ${fmt((100 * ms) / allMs)}% |`);
  }
  for (const [f, rs] of sorted) {
    if (!rs[0].owner) continue;
    console.log(`\n### ${f} (${rs.length} asks, ${rs.filter(r => r.depth === 0).length} at depth 0)\n`);
    console.log('| variant | k | recall (pick in top k) | value recall (gap 0) | misses | mean gap on misses | max gap | p90 gap on misses | ms/ask (depth 0) | time saved |');
    console.log('|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|');
    const top = rs.filter(r => r.depth === 0);
    const fullMs = top.reduce((n, r) => n + r.ms.reduce((a, b) => a + b, 0), 0);
    for (const v of ['a', 'b']) {
      for (const decline of [false, true]) {
        if (decline && !rs.some(r => r.decl >= 0)) continue;
        for (const k of KS) {
          let hit = 0, vhit = 0;
          const gaps = [];
          for (const r of rs) {
            const keep = pick(r, v, k, decline);
            const s = r.s.map(inf);
            if (keep.has(r.best)) {
              hit++;
              vhit++;
              continue;
            }
            const got = Math.max(...[...keep].map(i => s[i]));
            const gap = s[r.best] - got;
            if (!(gap > 1e-9)) {
              vhit++;
              continue;
            }
            gaps.push(Number.isFinite(gap) ? gap : 99);
          }
          gaps.sort((a, b) => a - b);
          const ms = top.reduce((n, r) => n + (r.preMs ?? 0) + [...pick(r, v, k, decline)].reduce((m, i) => m + r.ms[i], 0), 0);
          const mean = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
          console.log(`| ${v}${decline ? '+decline' : ''} | ${k} | ${fmt((100 * hit) / rs.length)}% | ${fmt((100 * vhit) / rs.length)}% | ${gaps.length} | ${fmt(mean, 2)} | ${fmt(gaps.at(-1) ?? 0, 2)} | ${fmt(gaps[Math.floor(gaps.length * 0.9)] ?? 0, 2)} | ${fmt(top.length ? ms / top.length : 0)} (full ${fmt(top.length ? fullMs / top.length : 0)}) | ${fmt((100 * (fullMs - ms)) / (fullMs || 1))}% |`);
        }
      }
    }
  }
}

const look = rows.filter(r => r.frozen);
table('Look-ahead (frozen: planner playouts and the Corp\'s sampled Runner turn)', look);
table('Inside the Corp\'s sampled Runner turn only', look.filter(r => r.reply));
table('Root (not frozen; shown for reference, stays full)', rows.filter(r => !r.frozen));
