/**
 * Sums scripts/archive/untangle/f146-step0.ts's records: each part of turnQuestion's build as a share of corp:main (pooled over
 * deals, SE by deal: a ratio estimator clustered on the deal), and fitMasks' outcomes under the mask loop.
 *
 *   node scripts/archive/untangle/f146-step0-sum.mjs out1.jsonl out2.jsonl ...
 */
import { readFileSync } from 'node:fs';

const deals = new Map();
let errors = 0;
for (const f of process.argv.slice(2))
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'error') {
      errors++;
      console.log('ERROR', x.pool, x.seed, x.error.split('\n')[0]);
    }
    if (x.kind !== 'dec') continue;
    const id = `${x.pool}/${x.seed}`;
    const d = deals.get(id) ?? deals.set(id, { main: 0, decs: 0, t: {}, self: {}, n: {}, r: {} }).get(id);
    d.main += x.ms;
    d.decs++;
    for (const [k, [inc, self, n]] of Object.entries(x.t)) {
      d.t[k] = (d.t[k] ?? 0) + inc;
      d.self[k] = (d.self[k] ?? 0) + self;
      d.n[k] = (d.n[k] ?? 0) + n;
    }
    for (const [k, v] of Object.entries(x.r)) d.r[k] = (d.r[k] ?? 0) + v;
  }

const list = [...deals.values()];
const n = list.length;
const M = list.reduce((s, d) => s + d.main, 0);
/** Pooled share of corp:main and its SE by deal (ratio estimator). */
function share(get) {
  const P = list.reduce((s, d) => s + get(d), 0);
  const r = P / M;
  const v = list.reduce((s, d) => s + (get(d) - r * d.main) ** 2, 0) * (n / Math.max(1, n - 1));
  return [100 * r, (100 * Math.sqrt(v)) / M];
}
const fmt = ([p, se]) => `${p.toFixed(2)}% ± ${se.toFixed(2)}`;
const T = k => d => d.t[k] ?? 0;
const S = k => d => d.self[k] ?? 0;
const R = k => d => d.r[k] ?? 0;
const sum = g => list.reduce((s, d) => s + g(d), 0);

console.log(`deals ${n}, Corp main decisions ${sum(d => d.decs)}, corp:main ${(M / 1000).toFixed(1)} s (${(M / sum(d => d.decs)).toFixed(1)} ms a decision), errors ${errors}`);
console.log('\n| Part | share of corp:main | calls a decision |');
console.log('|---|--:|--:|');
const decs = sum(d => d.decs);
const row = (label, get, calls) => console.log(`| ${label} | ${fmt(share(get))} | ${calls === undefined ? '' : (sum(calls) / decs).toFixed(1)} |`);
row('`serverHold` (all)', T('->serverHold'), d => d.n['->serverHold'] ?? 0);
row('`walkPick`', T('serverHold>walkPick'), d => d.n['serverHold>walkPick'] ?? 0);
row('**`turnQuestion` (the build)**', T('walkPick>turnQuestion'), d => d.n['walkPick>turnQuestion'] ?? 0);
row('  `walkStart`', T('turnQuestion>walkStart'), d => d.n['turnQuestion>walkStart'] ?? 0);
row('  `turnIce`', T('turnQuestion>turnIce'), d => d.n['turnQuestion>turnIce'] ?? 0);
row('  `runTarget` (all masks)', T('turnQuestion>runTarget'), d => d.n['turnQuestion>runTarget'] ?? 0);
row('    `bypassBoard`', T('runTarget>bypassBoard'), d => d.n['runTarget>bypassBoard'] ?? 0);
row('    `fitMasks`', T('runTarget>fitMasks'), d => d.n['runTarget>fitMasks'] ?? 0);
row('    `serverTolls` (per mask, discarded)', T('runTarget>serverTolls'), d => d.n['runTarget>serverTolls'] ?? 0);
row('    `runTarget` self', S('turnQuestion>runTarget'));
row('  `serverTolls` (once)', T('turnQuestion>serverTolls'));
row('  `corpStart`', T('turnQuestion>corpStart'));
row('  `turnInput`', T('turnQuestion>turnInput'));
row('  `turnQuestion` self (mask loop, sort, searchIce, runnerBudget)', S('walkPick>turnQuestion'));
row('**`questionKey` stringify**', T('walkPick>questionKey'), d => d.n['walkPick>questionKey'] ?? 0);
row('**build + key**', d => T('walkPick>turnQuestion')(d) + T('walkPick>questionKey')(d));
row('`solveTurn` (misses)', T('walkPick>solveTurn'), d => d.n['walkPick>solveTurn'] ?? 0);
row('build on cache hits (`turnQuestion` of hit calls)', R('wp.hitTq'), R('wp.hit'));

const fit = k => sum(R(k));
const tq = fit('fit.tq.noPlan') + fit('fit.tq.noModes') + fit('fit.tq.some');
console.log(`\nwalkPick calls ${sum(R('wp.n'))}, cache hits ${sum(R('wp.hit'))} (${((100 * sum(R('wp.hit'))) / sum(R('wp.n'))).toFixed(1)}%)`);
console.log(`turnQuestion calls ${sum(R('tq.n'))}, masks built (runTarget) ${sum(R('tq.masks'))} (${(sum(R('tq.masks')) / sum(R('tq.n'))).toFixed(2)} a question)`);
console.log(`fitMasks under turnQuestion: ${tq} calls; no plan.bypass ${fit('fit.tq.noPlan')}, no rig bypass mode ${fit('fit.tq.noModes')} (${((100 * fit('fit.tq.noModes')) / tq).toFixed(1)}%), some mode ${fit('fit.tq.some')} (${((100 * fit('fit.tq.some')) / tq).toFixed(1)}%)`);
console.log(`fitMasks elsewhere: no plan ${fit('fit.other.noPlan')}, no modes ${fit('fit.other.noModes')}, some ${fit('fit.other.some')}`);
// Deals by share of the build, for the spread
console.log('\nper deal: build+key share, decisions, no-mode fitMasks share');
for (const [id, d] of deals) {
  const b = (T('walkPick>turnQuestion')(d) + T('walkPick>questionKey')(d)) / d.main;
  const f = (d.r['fit.tq.noPlan'] ?? 0) + (d.r['fit.tq.noModes'] ?? 0) + (d.r['fit.tq.some'] ?? 0);
  console.log(`  ${id}: ${(100 * b).toFixed(2)}%, ${d.decs} decisions, ${((100 * (d.r['fit.tq.noModes'] ?? 0)) / Math.max(1, f)).toFixed(0)}% no-mode`);
}
