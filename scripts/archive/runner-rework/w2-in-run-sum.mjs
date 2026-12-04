// R-C1 W2 bar 8: w2-in-run.ts's lines read by bar-w2.md's rules (the deal as the unit, per pool and prompt kind).
//   node scripts/archive/runner-rework/w2-in-run-sum.mjs <dir of shard .txt files>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const deals = [];
const errors = [];
let done = 0;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'deal') deals.push(x);
    if (x.kind === 'error') errors.push(x);
    if (x.kind === 'done') done++;
  }
}
console.log(`shards done ${done}, deals ${deals.length}, errors ${errors.length}`);
for (const e of errors.slice(0, 5)) console.log(`  error ${e.pool} ${e.seed}: ${e.error.split('\n')[0]}`);

// Counts per pool and kind
const asked = {};
for (const d of deals) for (const [k, v] of Object.entries(d.kinds)) {
  const a = ((asked[d.pool] ??= {})[k] ??= { asked: 0, differ: 0, deals: 0 });
  a.asked += v.asked;
  a.differ += v.differ;
  if (v.differ) a.deals++;
}
const mean = xs => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const se = xs => (xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean(xs)) ** 2, 0) / (xs.length - 1) / xs.length) : NaN);
const fmt = xs => `${mean(xs).toFixed(2)} ± ${se(xs).toFixed(2)} (${(mean(xs) / se(xs)).toFixed(1)} SE)`;
const notPlayed = deals.flatMap(d => d.rows.filter(r => r.played !== 'owner').map(r => `${d.pool} ${d.seed} T${r.T} ${r.kind}: ${r.played}`));
const flats = [];
for (const [pool, kinds] of Object.entries(asked)) {
  console.log(`\n${pool}: kind, asked, differ, deals`);
  for (const [k, a] of Object.entries(kinds).sort((x, y) => y[1].differ - x[1].differ)) if (a.differ) console.log(`  ${k.padEnd(22)} ${a.asked} ${a.differ} ${a.deals}`);
  console.log(`  (kinds asked with no difference: ${Object.values(kinds).filter(a => !a.differ).length}, prompts ${Object.values(kinds).filter(a => !a.differ).reduce((n, a) => n + a.asked, 0)})`);
  for (const k of Object.keys(kinds)) {
    const per = { o: [], p: [], n: [], fo: [], ft: [] };
    let boards = 0, noRunMissing = 0;
    for (const d of deals.filter(d => d.pool === pool)) {
      const rows = d.rows.filter(r => r.kind === k && r.owner !== r.today);
      if (!rows.length) continue;
      boards += rows.length;
      per.o.push(mean(rows.map(r => r.arms.owner.leaf - r.arms.todayOnce.leaf)));
      per.p.push(mean(rows.map(r => r.arms.owner.leaf - r.arms.todayPolicy.leaf)));
      const nr = rows.filter(r => r.arms.noRun);
      noRunMissing += rows.length - nr.length;
      if (nr.length) per.n.push(mean(nr.map(r => r.arms.noRun.leaf - r.arms.owner.leaf)));
      per.fo.push(rows.filter(r => r.arms.owner.flat).length);
      per.ft.push(rows.filter(r => r.arms.todayOnce.flat).length);
      for (const r of rows) if (r.arms.owner.flat && !r.arms.todayOnce.flat) flats.push(`${pool} ${d.seed} T${r.T} ${r.server} ${k} grip ${r.grip}: owner ${r.owner} | today ${r.today}`);
    }
    if (!boards) continue;
    const floor = per.o.length >= 10 ? '' : ' (under the 10-deal floor: pins and boards read as play)';
    console.log(`  ${k}: ${boards} boards in ${per.o.length} deals${floor}`);
    console.log(`    owner - todayOnce   ${fmt(per.o)}`);
    console.log(`    owner - todayPolicy ${fmt(per.p)}`);
    console.log(`    noRun - owner       ${per.n.length ? fmt(per.n) : '-'} (${noRunMissing} boards with no no-run arm)`);
    console.log(`    flatlines per deal  owner ${mean(per.fo).toFixed(2)}, todayOnce ${mean(per.ft).toFixed(2)}; owner - today ${fmt(per.fo.map((x, i) => x - per.ft[i]))}`);
  }
}
console.log(`\nowner flatlines where today's answer did not flatline (each read as play): ${flats.length}`);
for (const f of flats) console.log(`  ${f}`);
console.log(`game's pick not the owner copy's (a script error): ${notPlayed.length}`);
for (const f of notPlayed.slice(0, 10)) console.log(`  ${f}`);

// F133's Corp half: the Corp's model (rezModel runBypassed) against the walk's answer at each bypass prompt
const bp = deals.flatMap(d => (d.bypass ?? []).map(b => ({ ...b, pool: d.pool, seed: d.seed })));
const yes = a => a === 'yes';
const off = bp.filter(b => b.corpModel !== yes(b.owner));
console.log(`\nbypass prompts ${bp.length} (walk yes ${bp.filter(b => yes(b.owner)).length}, today yes ${bp.filter(b => yes(b.today)).length}, Corp model yes ${bp.filter(b => b.corpModel).length}); Corp model against the walk's answer: ${off.length} boards in ${new Set(off.map(b => b.pool + b.seed)).size} deals`);
for (const b of off.slice(0, 20)) console.log(`  ${b.pool} ${b.seed} T${b.T} ${b.kind} ice ${b.ice}: Corp model ${b.corpModel ? 'bypass' : 'encounter'}, walk ${b.owner}, today ${b.today}`);
