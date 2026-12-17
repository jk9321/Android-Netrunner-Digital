#!/usr/bin/env node
/**
 * Sums scripts/cleanup-1215/lockstep.ts output: how many deals played the same game on both trees (first differences
 * listed; a game is the same only with the same work counters too), and the new tree's decision time against the base's, per side, paired by deal (mean of per-deal ratios with
 * its SE, and the ratio of totals), with the kept legality boards' counts.
 *   node scripts/cleanup-1215/lockstep-sum.mjs <dir or .txt files...>
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = p => {
  if (statSync(p).isDirectory()) for (const f of readdirSync(p)) walk(join(p, f));
  else if (/\.(txt|jsonl|log)$/.test(p)) files.push(p);
};
for (const a of process.argv.slice(2)) walk(a);

const deals = new Map();
const same = [];
const errors = [];
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    if (r.kind === 'deal') {
      const k = `${r.pool}:${r.seed}`;
      if (!deals.has(k)) deals.set(k, {});
      deals.get(k)[r.arm] = r;
    } else if (r.kind === 'same') same.push(r);
    else if (r.kind === 'error') errors.push(r);
  }

const diff = same.filter(s => !s.same);
console.log(`deals compared ${same.length}: same game ${same.length - diff.length}, different ${diff.length}; script errors ${errors.length}`);
for (const d of diff.slice(0, 20)) console.log(`  DIFF ${d.pool}:${d.seed} first step ${d.firstDiff}: base ${d.baseAction} / new ${d.newAction}${d.sameWork === false ? ` work ${JSON.stringify(d.work)}` : ''}`);
for (const e of errors.slice(0, 10)) console.log(`  ERROR ${e.arm} ${e.seed}: ${String(e.error).slice(0, 200)}`);
const gameErrors = [...deals.values()].flatMap(d => Object.values(d)).filter(r => r.error);
if (gameErrors.length) console.log(`games ending in an error (both arms counted): ${gameErrors.length}`);

const stat = xs => {
  const n = xs.length;
  const m = xs.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, n - 1));
  return { n, m, se: sd / Math.sqrt(n) };
};
const pct = x => `${(100 * x).toFixed(1)}%`;
const paired = [...deals.values()].filter(d => d.base && d.new && !d.base.error && !d.new.error);
for (const side of ['corp', 'runner', 'both']) {
  const ms = (r) => (side === 'both' ? r.ms.corp + r.ms.runner : r.ms[side]);
  const rows = paired.filter(d => ms(d.base) > 0);
  if (!rows.length) continue;
  const ratio = stat(rows.map(d => ms(d.new) / ms(d.base) - 1));
  const tb = rows.reduce((a, d) => a + ms(d.base), 0);
  const tn = rows.reduce((a, d) => a + ms(d.new), 0);
  console.log(`${side.padEnd(6)} decision time new vs base: mean per deal ${pct(ratio.m)} (SE ${pct(ratio.se)}, n ${ratio.n}); totals ${(tb / 1000).toFixed(0)} s -> ${(tn / 1000).toFixed(0)} s (${pct(tn / tb - 1)})`);
}
// Which arm played first in the process: warm-up check
for (const first of ['base', 'new']) {
  const rows = paired.filter(d => d[first].first);
  if (!rows.length) continue;
  const r = stat(rows.map(d => (d.new.ms.corp + d.new.ms.runner) / (d.base.ms.corp + d.base.ms.runner) - 1));
  console.log(`  ${first} first: ${pct(r.m)} (SE ${pct(r.se)}, n ${r.n})`);
}
const k = paired.reduce((a, d) => (d.new.kept ? { kept: a.kept + d.new.kept.kept, taken: a.taken + d.new.kept.taken, dropped: a.dropped + d.new.kept.dropped } : a), { kept: 0, taken: 0, dropped: 0 });
if (k.kept) console.log(`kept legality boards: ${k.kept}, taken ${k.taken} (${pct(k.taken / k.kept)}), dropped by the cap ${k.dropped} (${pct(k.dropped / k.kept)})`);
