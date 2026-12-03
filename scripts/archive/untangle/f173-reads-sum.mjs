// F173 + F171b named reads (brief untangle/briefs/f173-f171b-winning-steal.md, bar 3): sums scripts/archive/untangle/f173-reads.ts.
//   node scripts/archive/untangle/f173-reads-sum.mjs <dir with the shard .txt files>
// Each read per game on both trees, paired by deal (the deal the unit of the SE): branch - base, mean ± SE, and the SE count.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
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
const deals = rows.filter(r => r.kind === 'deal' && !r.base?.err && !r.branch?.err);
const errors = rows.filter(r => r.kind === 'fatal' || (r.kind === 'deal' && (r.base?.err || r.branch?.err)));

/** The reads of one game, each a number. */
function readsOf(g) {
  const e = g.end;
  const x = {
    'Corp wins': g.winner === 'corp' ? 1 : 0,
    'lost on a steal': e ? 1 : 0,
    'lost on a steal, Corp 0-1, Runner 5+ before': e && e.corp === '0-1' && e.runner5 ? 1 : 0,
    'lost on a steal, Corp 3+, Runner 5+ before': e && e.corp === '3+' && e.runner5 ? 1 : 0,
    'lost on a steal, single access': e && e.acc === 'single' ? 1 : 0,
    'lost on a steal, multi access': e && e.acc === 'multi' ? 1 : 0,
    'lost on a remote steal': e && e.from === 'remote' ? 1 : 0,
    'lost on an Archives steal': e && e.from === 'archives' ? 1 : 0,
    'lost on a steal with payable unrezzed ice on the server (sure-win dominance)': e && e.declinedWin ? 1 : 0,
    'lost on the run after an AV no, Corp 0-1': e && e.afterNo === '0-1' ? 1 : 0,
    'lost on the run after an AV no, Corp 2+': e && e.afterNo && e.afterNo !== '0-1' ? 1 : 0,
    'Archives steals': g.reads.steal_archives ?? 0,
    'remote steals': g.reads.steal_remote ?? 0,
    'Corp turns begun broke (under 3 credits)': g.reads.brokeTurns ?? 0,
    'AV answered no': g.reads.avNo ?? 0,
  };
  return x;
}

function sum(ds) {
  const keys = Object.keys(readsOf({ end: null, reads: {} }));
  const lines = [];
  for (const k of keys) {
    const d = ds.map(r => readsOf(r.branch)[k] - readsOf(r.base)[k]);
    const n = d.length;
    const mean = d.reduce((a, x) => a + x, 0) / Math.max(1, n);
    const se = n > 1 ? Math.sqrt(d.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1) / n) : NaN;
    const b = ds.reduce((a, r) => a + readsOf(r.base)[k], 0);
    const t = ds.reduce((a, r) => a + readsOf(r.branch)[k], 0);
    // For a loss read: the deals where only one tree has it and the other tree's Corp won (a game the read cost)
    const flip = k.startsWith('lost') ? `; games it cost (the other tree's Corp won): branch ${ds.filter(r => readsOf(r.branch)[k] && !readsOf(r.base)[k] && r.base.winner === 'corp').length}, base ${ds.filter(r => readsOf(r.base)[k] && !readsOf(r.branch)[k] && r.branch.winner === 'corp').length}` : '';
    lines.push(`  ${k}: base ${b} branch ${t}; per game ${mean >= 0 ? '+' : ''}${mean.toFixed(4)} ± ${se.toFixed(4)} (${se > 0 ? (mean / se).toFixed(1) : '-'} SE)${flip}`);
  }
  return lines;
}

console.log(`F173 + F171b named reads: ${deals.length} deals paired, ${errors.length} errors`);
for (const p of [...new Set(deals.map(d => d.pool))].sort().concat('all')) {
  const ds = p === 'all' ? deals : deals.filter(d => d.pool === p);
  console.log(`\n## ${p}: ${ds.length} deals`);
  console.log(sum(ds).join('\n'));
}
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 400));
}
