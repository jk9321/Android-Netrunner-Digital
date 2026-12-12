// Sums scripts/levelup-m0/ceiling-lockstep.ts: tip's whole-game decision time as a multiple of base's on the same deals.
//   node scripts/levelup-m0/ceiling-sum.mjs <dir with the shard .txt files> [--json out.json]
// Every ratio is a ratio of sums over deals (the deal the unit), with its SE by the delta method; both builds play each
// deal in the same process, so machine drift cancels in the pair. Rows: game ms (both sides), Corp ms, Runner ms, Corp
// reply ms, work units (decisionWork's unit, machine-free), decisions, turns, ms per decision.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt') || f.endsWith('.jsonl') || f.endsWith('.out')) files.push(p);
  }
};
walk(args[0]);
const rows = [];
for (const f of files)
  for (const l of readFileSync(f, 'utf8').split('\n'))
    if (l.startsWith('{"kind"'))
      try {
        rows.push(JSON.parse(l));
      } catch {
        /* a cut line */
      }
const deals = rows.filter(r => r.kind === 'deal' && !r.base.error && !r.tip.error);
const bad = rows.filter(r => r.kind === 'deal' && (r.base.error || r.tip.error));
const errors = rows.filter(r => r.kind === 'error');
const cuts = rows.filter(r => r.kind === 'cut');

/** Ratio of sums tip/base and its delta-method SE, the deal the unit. */
function ratio(get) {
  const xs = deals.map(d => get(d.tip));
  const ys = deals.map(d => get(d.base));
  const n = xs.length;
  const X = xs.reduce((a, b) => a + b, 0);
  const Y = ys.reduce((a, b) => a + b, 0);
  const R = X / Y;
  const my = Y / n;
  const v = xs.reduce((a, x, i) => a + (x - R * ys[i]) ** 2, 0) / (n - 1);
  return { R, se: Math.sqrt(v / n) / my, tip: X / n, base: Y / n };
}
const both = s => s.corp.ms + s.runner.ms;
const measures = {
  'game ms (both sides)': both,
  'Corp ms': s => s.corp.ms,
  'Runner ms': s => s.runner.ms,
  'Corp reply ms': s => s.corp.replyMs,
  'Corp ms outside reply': s => s.corp.ms - s.corp.replyMs,
  'work units (both)': s => s.corp.work + s.runner.work,
  'Corp work': s => s.corp.work,
  'Runner work': s => s.runner.work,
  'Corp reply samples': s => s.corp.samples,
  'decisions (both)': s => s.corp.n + s.runner.n,
  'Corp decisions': s => s.corp.n,
  turns: s => s.T,
};
const res = {};
const lines = [`deals ${deals.length} (errors ${errors.length}, game errors ${bad.length}, cut ${cuts.length})`, '', '| measure | Dec 10 mean | today mean | today / Dec 10 | SE |', '|---|---|---|---|---|'];
for (const [name, get] of Object.entries(measures)) {
  const r = ratio(get);
  res[name] = r;
  lines.push(`| ${name} | ${r.base.toFixed(name.includes('ms') ? 0 : 1)} | ${r.tip.toFixed(name.includes('ms') ? 0 : 1)} | ${r.R.toFixed(3)} | ${r.se.toFixed(3)} |`);
}
const perDec = (s, side) => s[side].ms / Math.max(1, s[side].n);
const sum = (k, f) => deals.reduce((a, d) => a + f(d[k]), 0);
for (const side of ['corp', 'runner']) {
  const b = sum('base', s => s[side].ms) / sum('base', s => s[side].n);
  const t = sum('tip', s => s[side].ms) / sum('tip', s => s[side].n);
  lines.push(`| ${side} ms per decision | ${b.toFixed(0)} | ${t.toFixed(0)} | ${(t / b).toFixed(3)} | |`);
  res[`${side} ms/decision`] = { base: b, tip: t, R: t / b };
}
for (const k of ['base', 'tip']) {
  const corp = sum(k, s => s.corp.ms);
  const all = sum(k, both);
  const reply = sum(k, s => s.corp.replyMs);
  lines.push(`${k}: Corp share of game ms ${((100 * corp) / all).toFixed(1)}%, Corp reply share of Corp ms ${((100 * reply) / corp).toFixed(1)}% (of game ${((100 * reply) / all).toFixed(1)}%), mean wall ${(sum(k, s => s.wall) / deals.length / 1000).toFixed(1)} s, Corp wins ${deals.filter(d => d[k].winner === 'corp').length}`);
}
const ms = deals.map(d => perDec(d.tip, 'corp') / perDec(d.base, 'corp')).sort((a, b) => a - b);
lines.push(`Corp ms/decision ratio per deal: median ${ms[Math.floor(ms.length / 2)]?.toFixed(2)}, quartiles ${ms[Math.floor(ms.length / 4)]?.toFixed(2)} - ${ms[Math.floor((3 * ms.length) / 4)]?.toFixed(2)}`);
for (const f of ['base', 'tip']) {
  const ds = deals.filter(d => d.first === f);
  const r = ds.reduce((a, d) => a + both(d.tip), 0) / ds.reduce((a, d) => a + both(d.base), 0);
  lines.push(`${f} first: ${ds.length} deals, game ms today / Dec 10 ${r.toFixed(3)}`);
}
const lr = deals.map(d => Math.log(both(d.tip) / both(d.base)));
const m = lr.reduce((a, b) => a + b, 0) / lr.length;
const sd = Math.sqrt(lr.reduce((a, b) => a + (b - m) ** 2, 0) / (lr.length - 1));
lines.push(`per-deal geometric mean of game ms today / Dec 10: ${Math.exp(m).toFixed(3)} (SE of log ${(sd / Math.sqrt(lr.length)).toFixed(3)})`);
console.log(lines.join('\n'));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ deals: deals.length, res }, null, 1));
