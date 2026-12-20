// Sums step0.ts's JSON lines (files or a directory of shard outputs): node scripts/deck-ice-owner/sum.mjs <file|dir>...
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = process.argv.slice(2).flatMap(p => (statSync(p).isDirectory() ? readdirSync(p, { recursive: true }).map(f => join(p, f)).filter(f => statSync(f).isFile()) : [p]));
const rows = files.flatMap(f => readFileSync(f, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)));
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '-');
const kind = k => rows.filter(r => r.kind === k);
const deck = kind('deck');
const inst = kind('install');
const errors = kind('error');
const cls = id => (id === '-' ? 'none' : id === 'new' ? 'new' : id === 'hq' || id === 'rd' || id === 'archives' ? id : 'remote');
const table = (list, key) => {
  const t = {};
  for (const r of list) t[cls(r[key])] = (t[cls(r[key])] ?? 0) + 1;
  return Object.entries(t).map(([k, n]) => `${k} ${pct(n, list.length)}`).join(', ');
};
console.log(`rows: deck ${deck.length}, install ${inst.length}, errors ${errors.length}; games ${new Set(rows.map(r => r.game)).size}`);
console.log('DECK BOARDS (each distinct ice in R&D at a Corp main decision)');
for (const k of ['old', 'rules', 'hold']) console.log(`  ${k.padEnd(5)} answers: ${table(deck, k)}`);
const same = (a, b, list) => list.filter(r => r[a] === r[b]).length;
console.log(`  same server: old=rules ${pct(same('old', 'rules', deck), deck.length)}, old=hold ${pct(same('old', 'hold', deck), deck.length)}, rules=hold ${pct(same('rules', 'hold', deck), deck.length)}`);
const gap = (a, b) => {
  const d = deck.filter(r => Number.isFinite(r.worth[a]) && Number.isFinite(r.worth[b])).map(r => Math.abs(r.worth[a] - r.worth[b]));
  d.sort((x, y) => x - y);
  return d.length ? `mean ${(d.reduce((n, x) => n + x, 0) / d.length).toFixed(2)}, median ${d[d.length >> 1].toFixed(2)}, p90 ${d[Math.floor(d.length * 0.9)].toFixed(2)} (n ${d.length})` : '-';
};
console.log(`  price gap |worth|: old v rules ${gap('old', 'rules')}; old v hold ${gap('old', 'hold')}`);
console.log('INSTALLS (the server the ice really went to)');
console.log(`  real: ${table(inst, 'real')}`);
for (const k of ['old', 'rules', 'hold']) console.log(`  ${k.padEnd(5)} matches real ${pct(same(k, 'real', inst), inst.length)}; by real kind: ${['hq', 'rd', 'remote', 'new', 'archives'].map(c => { const l = inst.filter(r => cls(r.real) === c); return `${c} ${pct(same(k, 'real', l), l.length)}`; }).join(', ')}`);
if (errors.length) console.log('errors:', errors.slice(0, 5).map(e => `${e.game}: ${e.error}`).join(' | '));
