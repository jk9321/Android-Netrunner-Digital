#!/usr/bin/env node
/**
 * Sums scripts/learn-part2/lockstep.ts output (every .txt under the given dirs): bar 1 by commit (moved picks by kind and
 * board tag; 'other' must be 0, commit 1 must be 0 in all), the stop windows by card (each commit's Corp call against the
 * parent's), time by kind (each tree against the tree before it; the Runner's on boards with a Corp stopper out, C2) and
 * C3's walk and Corp agreement at the stop windows, by card (R-254 M8's table form).
 *
 *   node scripts/learn-part2/lockstep-sum.mjs <out dir>...
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = p => (statSync(p).isDirectory() ? readdirSync(p).forEach(f => walk(join(p, f))) : p.endsWith('.txt') && files.push(p));
process.argv.slice(2).forEach(walk);
const rows = files.flatMap(f =>
  readFileSync(f, 'utf8')
    .split('\n')
    .filter(l => l.startsWith('{'))
    .map(l => {
      try {
        return JSON.parse(l);
      } catch {
        return null;
      }
    })
    .filter(Boolean),
);
const P = (...a) => console.log(...a);
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const start = rows.find(r => r.kind === 'start');
const names = (start?.trees ?? []).map(([n]) => n);
const deals = rows.filter(r => r.kind === 'deal');
P(`trees: ${(start?.trees ?? []).map(([n, s]) => `${n} ${s.slice(0, 10)}`).join(', ')}`);
P(`shards started ${rows.filter(r => r.kind === 'start').length}, ended ${rows.filter(r => r.kind === 'end').length}; deals ${deals.length}; errors ${rows.filter(r => r.kind === 'error').length}; cut ${rows.filter(r => r.kind === 'cut').length}; late ${deals.filter(d => d.late).length}; fatal ${rows.filter(r => r.kind === 'fatal').length}`);
for (const e of rows.filter(r => r.kind === 'error' || r.kind === 'fatal').slice(0, 5)) P(`  ${e.kind} ${e.pool ?? ''}:${e.seed ?? ''} ${String(e.error).slice(0, 200)}`);
P(`copy check (the parent's pick against the played game's): ${deals.reduce((n, d) => n + d.copyDiff, 0)}`);

const pools = [...new Set(deals.map(d => d.pool))];
P('\n## Bar 1: moved picks by commit (the first tree whose pick differs from the tree before it), kind:board');
for (const n of names.slice(1)) {
  const by = {};
  const other = {};
  const games = [];
  for (const d of deals) {
    const m = d.moved?.[n] ?? {};
    let any = 0;
    for (const [k, v] of Object.entries(m)) {
      by[k] = (by[k] ?? 0) + v;
      any += v;
    }
    for (const [k, v] of Object.entries(d.otherBy?.[n] ?? {})) other[k] = (other[k] ?? 0) + v;
    if (any) games.push(`${d.pool}:${d.seed}${d.file ? `(${d.file.split('/').pop()})` : ''} ${any}`);
  }
  const total = Object.values(by).reduce((a, b) => a + b, 0);
  const oth = Object.entries(by).filter(([k]) => k.endsWith(':other')).reduce((a, [, v]) => a + v, 0);
  P(`${n}: ${total} moved (other ${oth}) in ${games.length} games ${JSON.stringify(by)}`);
  if (oth) P(`  other by: ${JSON.stringify(other)}`);
  if (games.length) P(`  games: ${games.slice(0, 30).join('; ')}${games.length > 30 ? ' ...' : ''}`);
  for (const pool of pools) {
    const ds = deals.filter(d => d.pool === pool);
    const t = ds.reduce((a, d) => a + Object.values(d.moved?.[n] ?? {}).reduce((x, y) => x + y, 0), 0);
    P(`  pool ${pool}: ${ds.length} deals, ${t} moved`);
  }
}
P('\nfirst differences kept (up to 20 a deal):');
for (const d of deals) for (const x of d.diffs ?? []) if (x.tag === 'other') P(`  OTHER ${d.pool}:${d.seed} ${JSON.stringify(x)}`);

// ------------------------------------------------------------- stop windows by card
const W = deals.flatMap(d => (d.stopWins ?? []).map(w => ({ ...w, src: `${d.pool}:${d.seed}` })));
P(`\n## Stop windows (the Corp's window at the approach to the server with a legal stopper use): ${W.length}`);
const last = names[names.length - 1];
const base = names[0];
const cardsOf = w => w.legal.join('+');
const byCard = {};
for (const w of W) {
  const k = cardsOf(w);
  const r = (byCard[k] ??= { n: 0, moves: {} });
  r.n++;
  for (const n of names.slice(1)) {
    const prev = names[names.indexOf(n) - 1];
    if (w.corp[n] !== w.corp[prev]) {
      const t = `${n}: ${w.corp[prev] ?? 'keep'} -> ${w.corp[n] ?? 'keep'}`;
      r.moves[t] = (r.moves[t] ?? 0) + 1;
    }
  }
}
P('| cards legal | windows | moved calls (commit: before -> after) |');
P('|---|--:|---|');
for (const [k, r] of Object.entries(byCard).sort((a, b) => b[1].n - a[1].n)) P(`| ${k} | ${r.n} | ${Object.entries(r.moves).map(([t, v]) => `${t} ${v}`).join('; ')} |`);

// LEO on R&D at the last tree (the step 0b ruling: priced LEO on R&D at importance under 7, by outcome). importance and
// outcome (the played game's Runner points gained in the rest of that turn) are in rows from lockstep.ts after d0b936d5;
// older rows print '?' (scripts/learn-part2/outcome.ts reads the outcome for them).
const leoRd = W.filter(w => w.server === 'rd' && w.corp[last] === 'LEO');
P(`\nLEO fires on R&D at ${last}: ${leoRd.length} (${base} fired too at ${leoRd.filter(w => w.corp[base] === 'LEO').length})`);
for (const w of leoRd) P(`  ${w.src} step ${w.step} T${w.T} importance ${w.importance ?? '?'} ${base} ${w.corp[base] ?? 'keep'}; played game: Runner +${w.outcome?.stolenThisTurn ?? '?'} points that turn`);

// ------------------------------------------------------------- C3
P(`\n## C3: walk and Corp agreement at the stop windows (fire or not; same card), by card; ${base} and ${last}`);
const agree = (w, n) => {
  const wk = w.walk[n];
  if (wk === null || wk === undefined) return null;
  const c = w.corp[n];
  const wf = wk !== 'x';
  return { fire: wf === !!c, same: (wf ? wk : null) === (c ?? null) };
};
const table = sel => {
  const ws = W.filter(sel);
  const out = { n: ws.length, moved: ws.filter(w => w.corp[last] !== w.corp[base]).length, predMoved: ws.filter(w => w.walk[last] !== w.walk[base]).length };
  for (const n of [base, last]) {
    const a = ws.map(w => agree(w, n)).filter(Boolean);
    out[n] = { read: a.length, fire: a.filter(x => x.fire).length, same: a.filter(x => x.same).length };
  }
  return out;
};
P(`| card | windows | Corp ${last} moved | ${base} walk read | ${base} fire-or-not | ${base} same card | ${last} walk read | ${last} fire-or-not | ${last} same card | prediction moved |`);
P('|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|');
const line = (label, t) => P(`| ${label} | ${t.n} | ${t.moved} | ${t[base].read} | ${t[base].fire} (${pct(t[base].fire, t[base].read)}) | ${t[base].same} (${pct(t[base].same, t[base].read)}) | ${t[last].read} | ${t[last].fire} (${pct(t[last].fire, t[last].read)}) | ${t[last].same} (${pct(t[last].same, t[last].read)}) | ${t.predMoved} |`);
line('all', table(() => true));
for (const c of [...new Set(W.flatMap(w => w.legal))].sort()) line(c, table(w => w.legal.includes(c)));
P('bar (C3, rev 2 ruling): the last tree\'s fire-or-not agreement not below 51.1% (step 0) and not below the parent\'s');

// ------------------------------------------------------------- time
P('\n## Time by kind (ms a decision; each tree against the tree before it; worst decision)');
const kinds = [...new Set(deals.flatMap(d => Object.keys(d.dec ?? {})))].sort();
P(`| kind | decisions | ${names.map(n => `${n} ms/dec`).join(' | ')} | ${names.slice(1).map(n => `${n} vs before`).join(' | ')} | ${names.map(n => `${n} worst`).join(' | ')} |`);
P(`|---|--:|${names.map(() => '--:').join('|')}|${names.slice(1).map(() => '--:').join('|')}|${names.map(() => '--:').join('|')}|`);
const sums = {};
for (const k of kinds) {
  const s = Object.fromEntries(names.map(n => [n, { n: 0, ms: 0, max: 0 }]));
  for (const d of deals)
    for (const n of names) {
      const x = d.dec?.[k]?.[n];
      if (!x) continue;
      s[n].n += x.n;
      s[n].ms += x.ms;
      s[n].max = Math.max(s[n].max, x.max);
    }
  sums[k] = s;
  const per = n => s[n].ms / Math.max(1, s[n].n);
  P(`| ${k} | ${s[base].n} | ${names.map(n => per(n).toFixed(2)).join(' | ')} | ${names.slice(1).map((n, i) => `${((per(n) / per(names[i]) - 1) * 100).toFixed(2)}%`).join(' | ')} | ${names.map(n => s[n].max).join(' | ')} |`);
}
const side = (pre, n) => kinds.filter(k => k.startsWith(pre)).reduce((a, k) => a + sums[k][n].ms, 0);
for (const [label, pre] of [['Corp', 'c'], ['Runner', 'r']]) P(`${label}: ${names.slice(1).map((n, i) => `${n} ${((side(pre, n) / side(pre, names[i]) - 1) * 100).toFixed(2)}%`).join(', ')}`);
const ros = deals.reduce((a, d) => {
  for (const n of names) a[n] = (a[n] ?? 0) + (d.runnerOnStop?.ms?.[n] ?? 0);
  a.n = (a.n ?? 0) + (d.runnerOnStop?.n ?? 0);
  return a;
}, {});
P(`Runner decisions on boards with a Corp stopper out (C2): ${ros.n}; ${names.slice(1).map((n, i) => `${n} ${((ros[n] / ros[names[i]] - 1) * 100).toFixed(2)}%`).join(', ')}`);
// Per deal SE of the Corp's time at the last commit (the deal the unit)
const ratios = deals.map(d => {
  const a = Object.entries(d.dec ?? {}).filter(([k]) => k.startsWith('c')).reduce((x, [, v]) => x + (v[last]?.ms ?? 0), 0);
  const b = Object.entries(d.dec ?? {}).filter(([k]) => k.startsWith('c')).reduce((x, [, v]) => x + (v[names[names.length - 2]]?.ms ?? 0), 0);
  return b > 0 ? a / b - 1 : null;
}).filter(x => x !== null);
const mean = ratios.reduce((a, b) => a + b, 0) / Math.max(1, ratios.length);
const se = Math.sqrt(ratios.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, ratios.length - 1) / Math.max(1, ratios.length));
P(`Corp time ${last} against ${names[names.length - 2]}, the deal the unit: ${(mean * 100).toFixed(2)}% ± ${(se * 100).toFixed(2)} (SE, ${ratios.length} deals)`);
