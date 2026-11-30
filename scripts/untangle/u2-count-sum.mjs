// Untangle U2 count: u2-count.ts's records summed. Shares are of the Corp's main-decision time (corp:main), SE by deal.
//   node scripts/untangle/u2-count-sum.mjs <dir of .txt files>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const decs = [];
const deals = [];
const errors = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt')))
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'dec') decs.push(x);
    else if (x.kind === 'deal') deals.push(x);
    else if (x.kind === 'error') errors.push(x);
  }
const dk = x => `${x.pool}:${x.seed}`;
const done = new Set(deals.map(dk));
const D = decs.filter(x => done.has(dk(x)));
const total = D.reduce((a, x) => a + x.ms, 0);
console.log(`deals ${deals.length} (${deals.map(d => `${d.pool} ${d.seed} T${d.T}`).join(', ')}), errors ${errors.length}, Corp main decisions ${D.length}, ${(total / 1000).toFixed(1)} s (${(total / D.length).toFixed(1)} ms a decision)`);
for (const e of errors) console.log(`  error ${e.pool} ${e.seed}: ${e.error.split('\n')[0]}`);

const byDeal = new Map();
for (const x of D) {
  if (!byDeal.has(dk(x))) byDeal.set(dk(x), []);
  byDeal.get(dk(x)).push(x);
}
/** sum f over decisions / corp:main, SE by deal (delta method on per-deal totals). */
function share(f) {
  const rows = [...byDeal.values()].map(ds => ({ x: ds.reduce((a, d) => a + f(d), 0), n: ds.reduce((a, d) => a + d.ms, 0) }));
  const X = rows.reduce((a, r) => a + r.x, 0), N = rows.reduce((a, r) => a + r.n, 0), m = X / N, k = rows.length;
  const v = k > 1 ? (rows.reduce((a, r) => a + (r.x - m * r.n) ** 2, 0) / (k - 1)) * k / N ** 2 : NaN;
  return { m, se: Math.sqrt(v), perDec: X / D.length };
}
const pct = r => `${(r.m * 100).toFixed(2)}% ± ${(r.se * 100).toFixed(2)} (${r.perDec.toFixed(2)} ms a decision)`;
const R = k => x => x.r[k] ?? 0;
const T = (k, i = 0) => x => x.t[k]?.[i] ?? 0;
const sumOver = (cs, f) => x => cs.reduce((a, c) => a + f(c)(x), 0);
const CL = ['own', 'roll', 'reply'];
const cnt = k => D.reduce((a, x) => a + (x.r[k] ?? 0), 0);

console.log('\n## Timed functions (inclusive of outermost calls; self; calls a decision), by class');
for (const c of CL) {
  const names = [...new Set(D.flatMap(x => Object.keys(x.t)).filter(k => k.startsWith(c + '/')))];
  const rows = names.map(k => [k, share(T(k, 0)), share(T(k, 1)), D.reduce((a, x) => a + (x.t[k]?.[2] ?? 0), 0) / D.length]).sort((a, b) => b[1].m - a[1].m);
  for (const [k, inc, self, n] of rows) console.log(`  ${k.padEnd(26)} incl ${pct(inc).padEnd(40)} self ${(self.m * 100).toFixed(2)}%   calls ${n.toFixed(2)}`);
}

console.log('\n## twoTurn: the pick-independent part and its repeats (board, frame, held value before the call)');
for (const c of CL) {
  const calls = cnt(`${c}|two.calls`);
  if (!calls) continue;
  console.log(`  ${c}: ${calls} calls (${(calls / D.length).toFixed(2)} a decision), repeats ${(100 * cnt(`${c}|two.rep`) / calls).toFixed(1)}%, no pick ${(100 * cnt(`${c}|two.noPick`) / calls).toFixed(1)}%`);
  console.log(`     twoTurn ${pct(share(R(`${c}|two.ms`)))}; pick-independent part ${pct(share(R(`${c}|two.pi`)))}; on repeats (a memo saves) ${pct(share(R(`${c}|two.piRep`)))}`);
}
console.log('\n## Board-level questions place re-asks (repeat on the same board and frame; not inside a repeated twoTurn part)');
for (const n of ['scoringShort', 'reservedForAgenda'])
  for (const c of CL) {
    const calls = cnt(`${c}|${n}.calls`);
    if (!calls) continue;
    console.log(`  ${c} ${n}: ${calls} calls, repeats ${(100 * cnt(`${c}|${n}.rep`) / calls).toFixed(1)}%; all ${pct(share(R(`${c}|${n}.ms`)))}; repeats ${pct(share(R(`${c}|${n}.repMs`)))}`);
  }
console.log('\n## serverHold (commit 3 count, S5): same object, equal question on another object, question build');
for (const c of CL) {
  const calls = cnt(`${c}|sh.calls`);
  if (!calls) continue;
  console.log(`  ${c}: ${calls} calls (${(calls / D.length).toFixed(1)} a decision); same-object repeats ${(100 * cnt(`${c}|sh.same`) / calls).toFixed(1)}%, value-cache hits on another object ${(100 * cnt(`${c}|sh.value`) / calls).toFixed(1)}%`);
  console.log(`     all ${pct(share(R(`${c}|sh.ms`)))}; question build ${pct(share(R(`${c}|sh.tq`)))}`);
  console.log(`     same-object repeats ${pct(share(R(`${c}|sh.sameMs`)))} (inside place: ${pct(share(R(`${c}|sh.samePlaceMs`)))}); other-object value hits ${pct(share(R(`${c}|sh.valueMs`)))}`);
}

console.log('\n## The gate (rev 1 item 1): pick-independent time a per-board memo removes, own ladder plus rollouts (reply listed apart)');
const gateA = sumOver(['own', 'roll'], c => R(`${c}|two.piRep`));
const gateB = sumOver(['own', 'roll'], c => x => R(`${c}|scoringShort.repMs`)(x) + R(`${c}|reservedForAgenda.repMs`)(x));
const gateC = sumOver(['own', 'roll'], c => R(`${c}|sh.samePlaceMs`));
console.log(`  A twoTurn's part on repeats            ${pct(share(gateA))}`);
console.log(`  B scoringShort + reservedForAgenda reps ${pct(share(gateB))}`);
console.log(`  A + B                                   ${pct(share(x => gateA(x) + gateB(x)))}`);
console.log(`  C serverHold same-object repeats in place (iceFallback/iceCount's; serverHold's own home, S5) ${pct(share(gateC))}`);
console.log(`  A + B + C                               ${pct(share(x => gateA(x) + gateB(x) + gateC(x)))}`);
console.log(`  reply: twoTurn calls ${cnt('reply|two.calls')} (expected 0, M6), their part ${pct(share(R('reply|two.pi')))}`);
