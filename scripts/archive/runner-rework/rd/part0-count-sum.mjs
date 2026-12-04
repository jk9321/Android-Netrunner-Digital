// R-D Part 0: sums part0-count.ts's JSON lines. `node scripts/archive/runner-rework/rd/part0-count-sum.mjs <out dir>`
// Self-play (batch + NRDB) and the human files apart; per-game rates per 100 games for self-play.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'out';
const recs = [];
let errs = 0;
const errSample = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      const o = JSON.parse(line);
      if (o.k === 'src') recs.push(o);
      else if (o.k === 'err') {
        errs++;
        if (errSample.length < 5) errSample.push(`${o.src} T${o.T ?? ''}: ${String(o.e).slice(0, 160)}`);
      }
    } catch {
      /* a cut line */
    }
  }
}
const add = (into, t) => {
  for (const [k, v] of Object.entries(t ?? {})) {
    if (typeof v === 'number') into[k] = (into[k] ?? 0) + v;
    else if (Array.isArray(v)) (into[k] ??= []).push(...v);
    else if (v && typeof v === 'object') {
      into[k] ??= {};
      for (const [s, n] of Object.entries(v)) into[k][s] = (into[k][s] ?? 0) + n;
    }
  }
};
for (const group of ['self', 'human']) {
  const rs = recs.filter(r => (group === 'human') === !!r.human);
  const sum = {};
  for (const r of rs) add(sum, r.t);
  const games = rs.length;
  console.log(`\n## ${group}: ${games} sources${group === 'self' ? `, ${rs.filter(r => !r.winner).length} without a winner` : ''}`);
  const per100 = n => (group === 'self' && games ? ` (${((100 * n) / games).toFixed(1)} per 100 games)` : '');
  for (const k of Object.keys(sum).sort()) {
    const v = sum[k];
    if (typeof v === 'number') console.log(`  ${k}: ${v}${per100(v)}`);
    else if (Array.isArray(v)) console.log(`  ${k} (examples): ${v.slice(0, 6).map(x => JSON.stringify(x)).join(' ; ')}`);
    else {
      const tot = Object.values(v).reduce((a, b) => a + b, 0);
      console.log(`  ${k}: total ${tot}${per100(tot)} | ${Object.entries(v).sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(', ')}`);
    }
  }
}
console.log(`\nerrors: ${errs}${errSample.length ? `\n  ${errSample.join('\n  ')}` : ''}`);
