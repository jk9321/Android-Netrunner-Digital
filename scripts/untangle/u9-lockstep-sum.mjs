#!/usr/bin/env node
/**
 * Sums scripts/untangle/u9-lockstep.ts (untangle U9 step 0, items 3 and 4).
 *   node scripts/untangle/u9-lockstep-sum.mjs <dir with the shards' .txt files>
 * Per arm: decisions asked (by side:kind), moved picks (arm's pick != ctl's) per game and as a share of decisions, of
 * Corp decisions, and of the decisions where ctl read the reader (runSuccess: rs, Baker's entry: baker); moved by kind;
 * fires (cliff arms); time against ctl per decision kind (sum of ms, ratio, deal-clustered SE of the paired difference);
 * the copy's faithfulness (ctl's pick against the game's own) and swallowed throws.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = d => {
  for (const f of readdirSync(d, { withFileTypes: true })) {
    if (f.isDirectory()) walk(join(d, f.name));
    else if (f.name.endsWith('.txt')) files.push(join(d, f.name));
  }
};
walk(process.argv[2]);
const deals = [];
const errors = [];
let cut = 0;
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.kind === 'deal') deals.push(o);
    else if (o.kind === 'error') errors.push(o);
    else if (o.kind === 'cut') cut++;
  }
const r = (x, n = 3) => (Number.isFinite(x) ? Math.round(x * 10 ** n) / 10 ** n : x);
const sum = (o, f = () => true) => Object.entries(o ?? {}).reduce((s, [k, v]) => s + (f(k) ? v : 0), 0);
console.log(`U9 lockstep: ${files.length} files, ${deals.length} deals (${deals.filter(d => d.pool === 'batch').length} batch, ${deals.filter(d => d.pool === 'nrdb').length} NRDB; ${deals.filter(d => d.baker).length} with Baker), ${errors.length} errors, ${cut} cut`);
for (const e of errors.slice(0, 5)) console.log(`  error ${e.pool}:${e.seed} ${String(e.error).slice(0, 200)}`);
const off = deals.reduce((s, d) => s + sum(d.ctlOff), 0);
const decs = deals.reduce((s, d) => s + d.decisions, 0);
console.log(`ctl's pick against the game's own: ${off} of ${decs} decisions differ`);
const reads = {};
for (const d of deals) for (const [k, v] of Object.entries(d.readDec ?? {})) reads[k] = (reads[k] ?? 0) + v;
console.log(`decisions where ctl read the reader: ${JSON.stringify(reads)}`);

const arms = [...new Set(deals.flatMap(d => Object.keys(d.st)))].filter(n => n !== 'ctl');
for (const n of arms) {
  const ds = deals.filter(d => d.st[n]);
  const S = { dec: {}, moved: {}, movedRead: {}, fires: {}, firesDec: 0, sw: 0 };
  const add = (o, k, v) => (o[k] = (o[k] ?? 0) + v);
  const per = [];
  for (const d of ds) {
    const a = d.st[n];
    for (const [k, v] of Object.entries(a.dec)) add(S.dec, k, v);
    for (const [k, v] of Object.entries(a.moved)) add(S.moved, k, v);
    for (const [k, v] of Object.entries(a.movedRead)) add(S.movedRead, k, v);
    for (const [k, v] of Object.entries(a.fires)) add(S.fires, k, v);
    S.firesDec += a.firesDec;
    S.sw += a.sw;
    per.push(sum(a.moved));
  }
  const g = ds.length;
  const moved = sum(S.moved);
  const decN = sum(S.dec);
  const corpDec = sum(S.dec, k => k.startsWith('corp'));
  const corpMoved = sum(S.moved, k => k.startsWith('corp'));
  const mean = moved / Math.max(1, g);
  const se = Math.sqrt(per.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, g - 1) / Math.max(1, g));
  console.log(`\n## ${n}: ${g} games, ${decN} decisions (${JSON.stringify(S.dec)})`);
  console.log(`moved ${moved} (${r(mean, 2)} ± ${r(se, 2)} a game; ${r((100 * moved) / Math.max(1, decN), 3)}% of decisions; Corp ${corpMoved} = ${r((100 * corpMoved) / Math.max(1, corpDec), 3)}% of Corp decisions)`);
  // The read decisions in the same games (from ctl's records)
  const rd = {};
  for (const d of ds) for (const [k, v] of Object.entries(d.readDec ?? {})) rd[k] = (rd[k] ?? 0) + v;
  for (const x of ['rs', 'baker']) {
    const readN = sum(rd, k => k.startsWith(`${x}:`));
    const mr = sum(S.movedRead, k => k.startsWith(`${x}:`));
    if (readN) console.log(`  where ${x} is read: ${readN} decisions, ${mr} moved (${r((100 * mr) / readN, 3)}%); by side:kind ${JSON.stringify(Object.fromEntries(Object.entries(rd).filter(([k]) => k.startsWith(`${x}:`))))}`);
  }
  const byKind = {};
  for (const [k, v] of Object.entries(S.moved)) {
    const kk = k.split(':').slice(0, 2).join(':');
    add(byKind, kk, v);
  }
  console.log(`  moved by side:kind ${JSON.stringify(byKind)}`);
  console.log(`  moved by type: ${JSON.stringify(Object.fromEntries(Object.entries(S.moved).sort((a, b) => b[1] - a[1]).slice(0, 12)))}`);
  if (S.firesDec) console.log(`  fires: ${JSON.stringify(S.fires)} on ${S.firesDec} decisions (${r(S.firesDec / Math.max(1, g), 2)} a game)`);
  if (S.sw) console.log(`  swallowed throws: ${S.sw}`);
  for (const kind of ['corpMain', 'runnerMain', 'other']) {
    let a = 0;
    let c = 0;
    const diffs = [];
    for (const d of ds) {
      a += d.st[n].ms[kind];
      c += d.st.ctl.ms[kind];
      diffs.push(d.st[n].ms[kind] - d.st.ctl.ms[kind]);
    }
    const m = diffs.reduce((s, x) => s + x, 0) / Math.max(1, diffs.length);
    const sd = Math.sqrt(diffs.reduce((s, x) => s + (x - m) ** 2, 0) / Math.max(1, diffs.length - 1) / Math.max(1, diffs.length));
    console.log(`  time ${kind}: arm ${r(a / 1000, 1)} s, ctl ${r(c / 1000, 1)} s, ${r((100 * (a - c)) / Math.max(1, c), 2)}% (a game ${r(m / 1000, 2)} ± ${r(sd / 1000, 2)} s)`);
  }
  const ex = ds.flatMap(d => d.st[n].ex.map(e => ({ src: `${d.pool}:${d.seed}`, ...e }))).slice(0, 6);
  for (const e of ex) console.log(`  e.g. ${e.src} step ${e.step} T${e.T} ${e.sk}: ctl ${e.ctl.slice(0, 90)} | arm ${e.arm.slice(0, 90)}`);
}
