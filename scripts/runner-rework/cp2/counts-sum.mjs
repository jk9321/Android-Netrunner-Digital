// R-C1 CP2 counts: sums counts.ts's shard files per pool, the rates bars.md reads, and the samples by class.
//   node scripts/runner-rework/cp2/counts-sum.mjs <dir of shard .txt files> [--samples]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const showSamples = process.argv.includes('--samples');
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt')) files.push(p);
  }
};
walk(dir);
const rows = {};
const samples = [];
const errors = [];
let done = 0;
let deals = 0;
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let x;
    try {
      x = JSON.parse(line);
    } catch {
      continue;
    }
    if (x.kind === 'deal') deals++;
    if (/error/i.test(x.kind)) errors.push(x);
    if (x.kind !== 'done') continue;
    done++;
    for (const [k, v] of Object.entries(x.rows)) rows[k] = (rows[k] ?? 0) + v;
    samples.push(...x.samples);
  }
}
const g = k => rows[k] ?? 0;
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const per = (a, games, n) => (games ? ((a * n) / games).toFixed(2) : '-');
console.log(`shard files ${files.length}, done ${done}, deals ${deals}, error lines ${errors.length}`);
for (const e of errors.slice(0, 6)) console.log(`  ${e.kind} ${e.pool} ${e.seed}: ${(e.error ?? '').split('\n')[0]}`);
const pools = [...new Set(Object.keys(rows).map(k => k.split(':')[0]))];
for (const pool of [...pools, 'all']) {
  const G = k => (pool === 'all' ? pools.reduce((n, p) => n + g(`${p}:${k}`), 0) : g(`${pool}:${k}`));
  const games = G('games');
  console.log(`\n== ${pool}: ${games} games, ${G('runs')} runs (plain ${G('runs:kind:plain')}, event ${G('runs:kind:event')}, card ${G('runs:kind:card')}, none ${G('runs:kind:none')})`);
  const ends = Object.keys(rows).filter(k => k.startsWith(`${pools[0]}:end:`) || k.includes(':end:')).map(k => k.split(':end:')[1]);
  console.log(`  run ends: ${[...new Set(ends)].map(e => `${e} ${G(`end:${e}`)}`).join(', ')}`);
  console.log('V5 repeats');
  console.log(`  repeats ${G('v5:repeats')}; walk says no breach ${G('v5:repeat:noReach')} (${per(G('v5:repeat:noReach'), games, 10)} per 10 games; line 1); not asked ${G('v5:repeat:noAsk')}`);
  const rk = [...new Set(Object.keys(rows).filter(k => k.includes(':v5:repeat:') && !k.includes('noReach') && !k.includes('noAsk') && !k.includes(':reach:')).map(k => k.split(':v5:repeat:')[1]))].sort();
  for (const k of rk) console.log(`    ${k.padEnd(22)} repeats ${G(`v5:repeat:${k}`)}, reach ${G(`v5:repeat:reach:${k}`)}, no reach ${G(`v5:repeat:noReach:${k}`)}`);
  console.log('V7 run events');
  console.log(`  events ${G('v7:events')}; walk says no breach ${G('v7:noReach')} (${per(G('v7:noReach'), games, 20)} per 20 games; line 1) [got in anyway ${G('v7:noReach:in')}, not ${G('v7:noReach:out')}]`);
  console.log(`  pick flips on runCard + held card ${G('v7:flip')} (${per(G('v7:flip'), games, 20)} per 20 games; line 1); on runCard alone ${G('v7:flip:flatAlone')}; mean held worth ${(G('v7:heldSum') / Math.max(1, G('v7:events'))).toFixed(2)}; errors ${G('v7:error')}`);
  console.log('V8 known unrezzed ice');
  console.log(`  runs started meeting one ${G('v8:run:met')} (${per(G('v8:run:met'), games, 20)} per 20 games; line 1), ice ${G('v8:run:ice')}, priced ${G('v8:run:priced')}, mean |worth gap| ${(G('v8:run:gapAbsSum') / Math.max(1, G('v8:run:priced'))).toFixed(2)} (line 0.5), mean signed ${(G('v8:run:gapSum') / Math.max(1, G('v8:run:priced'))).toFixed(2)}, mean |credit gap| ${(G('v8:run:credGapAbsSum') / Math.max(1, G('v8:run:priced'))).toFixed(2)}, reach flips ${G('v8:run:reachFlip')}, errors ${G('v8:run:error')}`);
  console.log(`  ranked run actions meeting one ${G('v8:ranked:met')} of ${G('ranked:runs')} (${G('rankings')} rankings)`);
  console.log('R-150');
  console.log(`  tag-or-damage servers: runs ${G('r150:tagDmg:runs')}, in ${G('r150:tagDmg:in')} (${pct(G('r150:tagDmg:in'), G('r150:tagDmg:runs'))}); other: runs ${G('r150:other:runs')}, in ${G('r150:other:in')} (${pct(G('r150:other:in'), G('r150:other:runs'))})`);
  console.log(`  bioroid runs ${G('bioroid:runs')}, clicks ${G('bioroid:clicks')}, in ${G('bioroid:in')} (${pct(G('bioroid:in'), G('bioroid:runs'))})`);
  console.log(`  barred run actions ${G('r150:barred')} (tag-or-damage ${G('r150:barred:tagDmg')}; hq ${G('r150:barred:hq')}, rd ${G('r150:barred:rd')}, archives ${G('r150:barred:archives')}, remote ${G('r150:barred:remote')})`);
  console.log(`  forced ${G('r150:forced')}: in ${G('r150:forced:in')} (${pct(G('r150:forced:in'), G('r150:forced'))}), in for a point or a paid trash ${G('r150:forced:gain')} (${pct(G('r150:forced:gain'), G('r150:forced'))}); tag-or-damage ${G('r150:forced:tagDmg')}: in ${G('r150:forced:tagDmg:in')}, gain ${G('r150:forced:tagDmg:gain')}; errors ${G('r150:forced:error')}`);
  for (const c of ['hq', 'rd', 'archives', 'remote']) console.log(`    ${c.padEnd(9)} forced ${G(`r150:forced:${c}`)}, in ${G(`r150:forced:${c}:in`)}, gain ${G(`r150:forced:${c}:gain`)}`);
  console.log('R-146 / R-161');
  console.log(`  runs with card credits paid ${G('r146:runs')} (${per(G('r146:runs'), games, 20)} per 20 games; line 1), credits ${G('r146:credits')}; planned by the line ${G('r146:planned')}; line spends at the start ${G('r146:lineSpends')}, mean gap spendCost - leaf ${(G('r146:gapSum') / Math.max(1, G('r146:lineSpends'))).toFixed(2)} (|gap| ${(G('r146:gapAbsSum') / Math.max(1, G('r146:lineSpends'))).toFixed(2)}); departed ${G('r146:departed')}`);
  console.log(`  two-click runs ${G('r161:twoClick')}, jack out ${G('r161:twoClick:jackOut')}, with no encounter ${G('r161:twoClick:jackOutAtOnce')} (${per(G('r161:twoClick:jackOutAtOnce'), games, 20)} per 20 games; line 1)`);
  console.log(`  ask errors ${G('askError')}, rank errors ${G('rankError')}`);
}
if (showSamples) {
  const by = {};
  for (const s of samples) (by[s.cls] ??= []).push(s);
  for (const [c, list] of Object.entries(by)) {
    console.log(`\n-- samples ${c} (${list.length})`);
    for (const s of list.slice(0, 40)) console.log(`  ${JSON.stringify(s)}`);
  }
}
