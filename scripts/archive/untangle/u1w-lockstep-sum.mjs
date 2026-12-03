// Untangle U1w: u1w-lockstep.ts's records read (commit 1's lockstep against the tip, and step 0b).
//   node scripts/archive/untangle/u1w-lockstep-sum.mjs <dir of shard .txt files> [--cap 70000] [--top 20] [--fires <out.json>]
// --fires: the decisions whose work reaches the cap (at 70,000 every one of them fired at a check point) (bar 4's units, u1w-pairs.ts), deal order.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const CAP = Number(arg('--cap', 70000));
const TOP = Number(arg('--top', 20));
const decs = [];
const deals = [];
const errors = [];
const cuts = [];
let caps = [35000, 70000, 140000];
let done = 0;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let x;
    try {
      x = JSON.parse(line);
    } catch {
      continue;
    }
    if (x.kind === 'dec') decs.push(x);
    else if (x.kind === 'deal') deals.push(x);
    else if (x.kind === 'error') errors.push(x);
    else if (x.kind === 'cut') cuts.push(x);
    else if (x.kind === 'done') done++;
    else if (x.kind === 'start' && x.caps) caps = x.caps;
  }
}
const dk = x => `${x.pool}:${x.seed}`;
const seen = new Set();
const D = deals.filter(d => !seen.has(dk(d)) && seen.add(dk(d)));
const ok = new Set(D.map(dk));
const ds = new Set();
const X = decs.filter(x => ok.has(dk(x)) && !ds.has(`${dk(x)}:${x.step}`) && ds.add(`${dk(x)}:${x.step}`));
const firsts = D.filter(d => d.first);
console.log(`shards done ${done}, deals ${D.length}, errors ${errors.length}, cut ${cuts.length}, Corp main decisions on both trees ${X.length}`);
for (const e of errors.slice(0, 5)) console.log(`  error ${e.pool} ${e.seed}: ${e.error.split('\n')[0]}`);
console.log(`LOCKSTEP: first differences ${firsts.length}, value differences ${D.reduce((a, d) => a + d.vdiff, 0)}${firsts.length ? `: ${firsts.slice(0, 10).map(d => `${dk(d)} step ${d.first.step} ${d.first.what}`).join('; ')}` : ''}`);
const games = D.filter(d => JSON.stringify(d.base) !== JSON.stringify(d.branch));
console.log(`games that end differently: ${games.length}`);

// Time (same boards; base played first)
const tb = X.reduce((a, x) => a + x.msBase, 0), tr = X.reduce((a, x) => a + x.msBranch, 0);
const byDeal = new Map();
for (const x of X) {
  const k = dk(x);
  const v = byDeal.get(k) ?? { b: 0, r: 0 };
  v.b += x.msBase;
  v.r += x.msBranch;
  byDeal.set(k, v);
}
const rows = [...byDeal.values()];
const m = tr / tb - 1;
const se = Math.sqrt(rows.reduce((a, v) => a + (v.r - (1 + m) * v.b) ** 2, 0) / (rows.length - 1) * rows.length) / tb;
console.log(`Corp main time: base ${(tb / 1000).toFixed(0)} s, branch ${(tr / 1000).toFixed(0)} s (${(m * 100).toFixed(1)}% ± ${(se * 100).toFixed(1)}, SE by deal)`);

// Step 0b
const LA = X.filter(x => x.work !== null && x.work > 0);
const q = (a, p) => {
  const s = [...a].sort((x, y) => x - y);
  return s[Math.max(0, Math.ceil(p * s.length) - 1)];
};
const w = LA.map(x => x.work);
const p99 = q(w, 0.99);
console.log(`\nSTEP 0b: look-ahead decisions ${LA.length}; work p50 ${Math.round(q(w, 0.5))}, p90 ${Math.round(q(w, 0.9))}, p99 ${Math.round(p99)} (step 0: 69,051; ${((p99 / 69051 - 1) * 100).toFixed(1)}%), p99.9 ${Math.round(q(w, 0.999))}, max ${Math.round(Math.max(...w))}`);
const two = v => {
  const e = Math.floor(Math.log10(v)) - 1;
  return Math.ceil(v / 10 ** e) * 10 ** e;
};
console.log(`  p99 within ±10% of 69,051: ${Math.abs(p99 / 69051 - 1) <= 0.1 ? 'yes, cap stays 70,000' : `NO: cap re-set to ${two(p99)}`}`);
const ci = caps.indexOf(CAP);
const hit = LA.filter(x => x.work >= CAP);
const totMs = LA.reduce((a, x) => a + x.msBranch, 0);
const fired = hit.filter(x => ci >= 0 && x.fire[ci] !== null);
const share = fired.map(x => x.fire[ci] / x.msBranch);
console.log(`  cap ${CAP}: touches ${hit.length} (${((hit.length / LA.length) * 100).toFixed(2)}% of look-ahead decisions); fires at a check point on ${fired.length}; share of the decision's ms done when it fires: p10 ${(q(share, 0.1) * 100).toFixed(0)}%, p50 ${(q(share, 0.5) * 100).toFixed(0)}%, p90 ${(q(share, 0.9) * 100).toFixed(0)}%`);
const past = fired.reduce((a, x) => a + (x.msBranch - x.fire[ci]), 0);
console.log(`  look-ahead ms after the cap fires: ${((past / totMs) * 100).toFixed(1)}% (an upper bound on the time the cap saves; the rest of the decision still scores and picks)`);
const g = {};
for (const x of hit) g[dk(x)] = (g[dk(x)] ?? 0) + 1;
console.log(`  hits by game: ${Object.entries(g).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} ${n}`).join(', ')}`);
console.log(`\n  The ${TOP} slowest look-ahead decisions (branch ms): deal, step, ms, work, fires at`);
for (const x of [...LA].sort((a, b) => b.msBranch - a.msBranch).slice(0, TOP)) console.log(`  ${dk(x)} s${x.step}: ${Math.round(x.msBranch)} ms, work ${Math.round(x.work)}, ${ci >= 0 && x.fire[ci] !== null ? `fires at ${x.fire[ci]} ms (${Math.round((x.fire[ci] / x.msBranch) * 100)}%)` : 'not hit'}`);
const st = LA.map(x => x.stepMax);
const big = [...LA].sort((a, b) => b.stepMax - a.stepMax);
console.log(`\n  Largest single reply step (unit): p99 over decisions ${Math.round(q(st, 0.99))}, max ${big[0]?.stepMax} (${dk(big[0])} s${big[0]?.step}, ${big[0]?.stepMaxMs} ms)`);
const over = big.filter(x => x.stepMax > CAP);
if (arg('--fires', null)) {
  const list = hit.map(x => ({ pool: x.pool, seed: x.seed, step: x.step })).sort((a, b) => a.pool.localeCompare(b.pool) || a.seed - b.seed || a.step - b.step);
  writeFileSync(arg('--fires', null), JSON.stringify(list, null, 1) + '\n');
  console.log(`  bar 4 units written: ${list.length} fires -> ${arg('--fires', null)}`);
}
console.log(`  Steps over the cap on their own: ${over.length ? over.map(x => `${dk(x)} s${x.step} ${x.stepMax} (${x.stepMaxMs} ms)`).join('; ') : 'none'}`);

// ------------------------------------------------------------------------------------------------ CONTROL=nocap: bars 2 and 3
if (D.some(d => d.timeBase)) {
  const bad = D.filter(d => d.first && (d.firstCapped < 0 || d.first.i < d.firstCapped));
  const capDeals = D.filter(d => d.firstCapped >= 0);
  console.log(`\nBAR 2 (control = the cap off): deals with a capped decision ${capDeals.length}; deals that differ ${firsts.length}; a first difference before the deal's first capped decision: ${bad.length}${bad.length ? `: ${bad.slice(0, 10).map(d => `${dk(d)} i${d.first.i} (first capped ${d.firstCapped})`).join('; ')}` : ''}`);
  const fires = [];
  for (const f of readdirSync(dir).filter(f => f.endsWith('.txt')))
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) if (line.startsWith('{"kind":"fire"')) fires.push(JSON.parse(line));
  const mains = D.reduce((a, d) => a + d.timeBranch.mains, 0);
  console.log(`  cap fires ${fires.length} (${((fires.length / mains) * 100).toFixed(2)}% of the arm's Corp main decisions; step 0 named 0.31% of all, 0.98% of look-ahead); candidates left unplayed ${D.reduce((a, d) => a + d.timeBranch.skipped, 0)}`);
  const mb = D.reduce((a, d) => a + d.timeBase.mem, 0), mr = D.reduce((a, d) => a + d.timeBranch.mem, 0);
  console.log(`  decisions served from plan memory: control ${mb}, arm ${mr} (re-plans ${mb - mr}, games differ after their first difference)`);
  const cb = D.reduce((a, d) => a + d.timeBase.corpMs, 0), cr = D.reduce((a, d) => a + d.timeBranch.corpMs, 0);
  console.log(`\nBAR 3: Corp main time, whole games: control ${(cb / 1000).toFixed(0)} s, arm ${(cr / 1000).toFixed(0)} s (${((cr / cb - 1) * 100).toFixed(1)}%); slowest decision: control ${Math.max(...D.map(d => d.timeBase.maxMs))} ms, arm ${Math.max(...D.map(d => d.timeBranch.maxMs))} ms`);
  const RUN = ['batch:1141', 'batch:1321', 'batch:3131', 'batch:3181'];
  for (const k of RUN) {
    const d = D.find(x => dk(x) === k);
    if (!d) {
      console.log(`  ${k}: not in this run`);
      continue;
    }
    const over = d.timeBranch.top.filter(t => t[2] > 3 * 8960);
    console.log(`  ${k}: Corp ${(d.timeBase.corpMs / 1000).toFixed(0)} s -> ${(d.timeBranch.corpMs / 1000).toFixed(0)} s; slowest ${d.timeBase.maxMs} -> ${d.timeBranch.maxMs} ms; fires ${d.timeBranch.capped}; over 3x the tip's look-ahead p99 ms (26.9 s): ${over.length ? over.map(t => `s${t[0]} ${t[2]} ms`).join(', ') : 'none'}`);
  }
  const top = side => D.flatMap(d => d[side].top.map(t => ({ k: dk(d), s: t[0], T: t[1], ms: t[2], c: t[3] }))).sort((a, b) => b.ms - a.ms).slice(0, 20);
  for (const [side, name] of [['timeBase', 'control'], ['timeBranch', 'arm']]) console.log(`  20 slowest, ${name}: ${top(side).map(x => `${x.k} T${x.T} s${x.s} ${x.ms}${x.c ? '*' : ''}`).join(', ')}`);
  console.log('  (* capped)');
}
