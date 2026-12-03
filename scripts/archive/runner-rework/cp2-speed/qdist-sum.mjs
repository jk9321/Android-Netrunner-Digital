// R-C1 CP2 speed: qdist.ts's records summed (rev 1's counts on A to C's tip).
//   node scripts/archive/runner-rework/cp2-speed/qdist-sum.mjs <dir of shard .txt files> [--top 15]
// D: runLine questions by kind (breach|own|search|line, in a run or not): counts by power-of-2 bucket, the quantiles in
// buckets, and how many questions meet each candidate bound (and in how many deals). F144: answered prompts by source,
// their options (answers scored at the top) and evaluate calls; how many prompts and evaluate calls lie past each N.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const TOP = process.argv.includes('--top') ? Number(process.argv[process.argv.indexOf('--top') + 1]) : 15;
const deals = new Map();
const errors = [];
const cuts = [];
let done = 0;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'deal' && !deals.has(`${x.pool}:${x.seed}`)) deals.set(`${x.pool}:${x.seed}`, x);
    else if (x.kind === 'error') errors.push(x);
    else if (x.kind === 'cut') cuts.push(x);
    else if (x.kind === 'done') done++;
  }
}
console.log(`deals ${deals.size}, shards done ${done}, errors ${errors.length}, cut ${cuts.length}`);
for (const e of errors.slice(0, 5)) console.log('  error', e.pool, e.seed, e.error.split('\n')[0]);

// D
const hist = {};
for (const d of deals.values())
  for (const [k, h] of Object.entries(d.hist)) {
    const a = (hist[k] ??= []);
    h.forEach((n, b) => (a[b] = (a[b] ?? 0) + n));
  }
const all = [];
Object.values(hist).forEach(h => h.forEach((n, b) => (all[b] = (all[b] ?? 0) + (n ?? 0))));
hist.ALL = all;
const upper = b => (b === 0 ? 0 : 2 ** b - 1);
console.log('\nD: runLine questions, by kind (bucket b holds nodes up to 2^b - 1)');
for (const [k, h] of Object.entries(hist)) {
  const tot = h.reduce((a, n) => a + (n ?? 0), 0);
  const q = p => {
    let acc = 0;
    for (let b = 0; b < h.length; b++) {
      acc += h[b] ?? 0;
      if (acc >= p * tot) return upper(b);
    }
    return upper(h.length - 1);
  };
  console.log(`  ${k.padEnd(12)} n ${String(tot).padStart(9)}  p50<=${q(0.5)} p99<=${q(0.99)} p99.9<=${q(0.999)} p99.99<=${q(0.9999)} max<=${upper(h.length - 1)}`);
}
const bigQ = [...deals.values()].flatMap(d => d.bigQ.map(q => ({ pool: d.pool, seed: d.seed, ...q })));
const totQ = all.reduce((a, n) => a + (n ?? 0), 0);
console.log(`\nD: questions at or over a bound (of ${totQ}; from the listed ones, ${bigQ.length} at 20,000 or more)`);
for (const B of [20000, 30000, 50000, 75000, 100000, 150000, 200000, 300000]) {
  const over = bigQ.filter(q => q.nodes >= B);
  const inDeals = new Set(over.map(q => `${q.pool}:${q.seed}`)).size;
  const byKind = {};
  for (const q of over) byKind[q.kind] = (byKind[q.kind] ?? 0) + 1;
  console.log(`  >= ${String(B).padStart(6)}: ${String(over.length).padStart(5)} (${((100 * over.length) / totQ).toFixed(4)}%), deals ${inDeals}, by kind ${JSON.stringify(byKind)}, nodes past it ${over.reduce((a, q) => a + q.nodes - B, 0)}`);
}
console.log(`\nD: the ${TOP} largest questions`);
for (const q of [...bigQ].sort((a, b) => b.nodes - a.nodes).slice(0, TOP)) console.log(`  ${q.pool} ${q.seed} T${q.T} s${q.step} ${q.side} ${q.server} ${q.kind} ${q.nodes} nodes ${q.ms} ms`);
const slow = [...deals.values()].flatMap(d => d.slow.map(s => ({ pool: d.pool, seed: d.seed, ...s })));
console.log(`\nCorp main decisions of 5 s or more: ${slow.length}`);
for (const s of slow.sort((a, b) => b.ms - a.ms).slice(0, TOP)) console.log(`  ${s.pool} ${s.seed} T${s.T} s${s.step} ${s.ms} ms, ${s.qs} questions, ${s.nodes} nodes, largest ${s.max}`);

// F144
const src = {};
for (const d of deals.values())
  for (const [k, v] of Object.entries(d.bySrc)) {
    const a = (src[k] ??= { n: 0, opts: [], ev: 0, ms: 0, oneStep: 0, maxOpts: 0, maxEv: 0, deals: 0 });
    a.n += v.n;
    v.opts.forEach((n, b) => (a.opts[b] = (a.opts[b] ?? 0) + n));
    a.ev += v.ev;
    a.ms += v.ms;
    a.oneStep += v.oneStep;
    a.maxOpts = Math.max(a.maxOpts, v.maxOpts);
    a.maxEv = Math.max(a.maxEv, v.maxEv);
    a.deals++;
  }
console.log(`\nF144: answered prompts by source, the ${TOP} with the most evaluate calls`);
for (const [k, v] of Object.entries(src).sort((a, b) => b[1].ev - a[1].ev).slice(0, TOP))
  console.log(`  ${k.padEnd(28)} n ${String(v.n).padStart(7)} deals ${String(v.deals).padStart(3)} maxOpts ${String(v.maxOpts).padStart(3)} ev ${String(v.ev).padStart(8)} maxEv ${String(v.maxEv).padStart(6)} s ${(v.ms / 1000).toFixed(1).padStart(7)} oneStep ${v.oneStep}`);
const bigP = [...deals.values()].flatMap(d => d.bigP.map(p => ({ pool: d.pool, seed: d.seed, ...p })));
const totEv = Object.values(src).reduce((a, v) => a + v.ev, 0);
console.log(`\nF144: prompts at or over N options (listed from 20; all prompts ${Object.values(src).reduce((a, v) => a + v.n, 0)}, evaluate calls ${totEv})`);
for (const N of [20, 25, 30, 40, 50, 75, 100]) {
  const over = bigP.filter(p => p.opts >= N);
  const srcs = {};
  for (const p of over) srcs[`${p.side}|${p.src}`] = (srcs[`${p.side}|${p.src}`] ?? 0) + 1;
  console.log(`  >= ${String(N).padStart(3)}: ${String(over.length).padStart(6)} prompts, ${over.reduce((a, p) => a + p.ev, 0)} evaluate calls, in Corp main decisions ${over.filter(p => p.corpMain).length}, sources ${JSON.stringify(srcs)}`);
}
