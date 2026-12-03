// Untangle U3-del bar 3: sums scripts/archive/untangle/u3-reads.ts. Paired by deal (branch - base), the deal the unit of SE; with
// a `mid` tree (MID=), also branch - mid (the last commit alone).
//   node scripts/archive/untangle/u3-reads-sum.mjs <dir with the shard .txt files>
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
    if (l.startsWith('{"kind":"deal"'))
      try {
        rows.push(JSON.parse(l));
      } catch {
        /* a cut line */
      }
const bad = r => r.base.err || r.branch.err || r.mid?.err;
const ok = rows.filter(r => !bad(r));
const errs = rows.filter(bad);
const r2 = x => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : x);
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const se = xs => {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const al = (g, k) => g.alarms?.[k] ?? 0;
const READS = {
  'Corp win (pts)': g => (g.winner === 'corp' ? 100 : 0),
  'Corp points': g => g.cs,
  'Runner points (stolen)': g => g.rs,
  'Corp turns': g => g.corpTurns,
  'econ ops a game': g => g.econ,
  'econ ops per Corp turn': g => g.econ / Math.max(1, g.corpTurns),
  'resource trashes, Runner tagged': g => g.tagTrash,
  'tag not used (alarm)': g => al(g, 'tag not used'),
  'payable tag not used (alarm)': g => al(g, 'payable tag not used'),
  'payable tagged Corp turns': g => g.tagTurns?.payable ?? 0,
  'tag used on a payable turn': g => g.tagTurns?.used ?? 0,
  'Corp went broke (alarm)': g => al(g, 'Corp went broke'),
  'Corp stayed broke (alarm)': g => al(g, 'Corp stayed broke'),
  'held lines begun': g => g.held.begun,
  'held lines finished': g => g.held.finished,
  'held lines stolen': g => g.held.stolen,
  'held lines dropped': g => g.held.dropped,
  'asset lines': g => g.held.asset,
};
function table(name, rs, from = 'base') {
  console.log(`\n## ${name}: ${rs.length} deals, branch - ${from}`);
  console.log(`| read | ${from} | branch | branch - ${from} (paired) | SE units |`);
  console.log('|---|--:|--:|--:|--:|');
  for (const [k, f] of Object.entries(READS)) {
    const a = rs.map(r => f(r[from]));
    const b = rs.map(r => f(r.branch));
    const d = rs.map(r => f(r.branch) - f(r[from]));
    const m = mean(d);
    const s = se(d);
    console.log(`| ${k} | ${r2(mean(a))} | ${r2(mean(b))} | ${r2(m)} ± ${r2(s)} | ${r2(m / s)} |`);
  }
  // Econ operations on the turns where the base's moneyPick fired (the branch read on the same turn numbers)
  const fired = rs.filter(r => r[from].fireTurns?.money?.length);
  const on = side => fired.map(r => [...new Set(r[from].fireTurns.money)].reduce((n, t) => n + (r[side].econByTurn?.[t] ?? 0), 0));
  const ba = on(from);
  const br = on('branch');
  const d = ba.map((x, i) => br[i] - x);
  const turns = fired.reduce((n, r) => n + new Set(r[from].fireTurns.money).size, 0);
  console.log(`- on the ${from}'s moneyPick turns (${turns} turns in ${fired.length} deals): econ ops ${from} ${ba.reduce((a, b) => a + b, 0)}, branch ${br.reduce((a, b) => a + b, 0)}; per deal ${r2(mean(d))} ± ${r2(se(d))}`);
  const fires = (side, k) => rs.reduce((n, r) => n + (r[side].fires?.[k] ?? 0), 0);
  for (const k of ['money', 'tag', 'veto']) console.log(`- ${from} fires of ${k}: ${fires(from, k)} (${r2(fires(from, k) / rs.length)} a game); branch ${fires('branch', k)}`);
}
console.log(`# U3-del bar 3 reads: ${rows.length} deals (${errs.length} with an error), ${files.length} shard files`);
for (const e of errs.slice(0, 5)) console.log(`  error ${e.pool}:${e.seed}: ${e.base.err ?? ''} ${e.branch.err ?? ''}`);
for (const pool of [...new Set(ok.map(r => r.pool))]) table(pool, ok.filter(r => r.pool === pool));
table('both pools', ok);
if (ok.some(r => r.mid)) for (const pool of [...new Set(ok.map(r => r.pool)), 'both pools']) table(pool, ok.filter(r => pool === 'both pools' || r.pool === pool), 'mid');
