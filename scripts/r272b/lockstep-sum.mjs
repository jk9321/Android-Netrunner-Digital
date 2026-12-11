// Sums scripts/r272b/lockstep.ts's output: node scripts/r272b/lockstep-sum.mjs <dir or files...>
// Per tree (base, then each commit): moved picks by commit and side; decision ms by side, Muse decks and the rest; the
// Runner install pick's ms and its share of all decision time; look-ahead decisions capped by side; install stats.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = process.argv.slice(2).flatMap(p => (statSync(p).isDirectory() ? readdirSync(p, { recursive: true }).filter(f => String(f).endsWith('.txt')).map(f => join(p, String(f))) : [p]));
const deals = [];
let start = null;
let cut = 0;
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'deal') deals.push(x);
    else if (x.kind === 'start') start ??= x;
    else if (x.kind === 'cut') cut++;
  }
if (!deals.length) throw new Error('no deals');
const names = Object.keys(deals[0].trees);
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const s1 = x => (x / 1000).toFixed(0);
console.log(`${deals.length} deals (${deals.filter(d => d.muse).length} on Muse decks), ${cut} cut, ${deals.filter(d => d.error).length} errors; caps ${start?.nocap ? 'OFF' : 'on'}; base ${start?.base?.slice(0, 8)}, ${start?.commits?.map(c => `${c.name} ${c.sha.slice(0, 8)}`).join(', ')}`);
for (const d of deals.filter(d => d.error)) console.log(`  error ${d.seed} ${d.corp} v ${d.runner}: ${d.error}`);

console.log('\nMoved picks (each put on the first commit of the chain that moves it), corp / runner, of decisions asked:');
const asked = { corp: 0, runner: 0 };
for (const d of deals) for (const side of ['corp', 'runner']) asked[side] += d.trees.base[side].n;
for (const n of names.slice(1)) {
  const m = { corp: 0, runner: 0 };
  for (const d of deals) for (const side of ['corp', 'runner']) m[side] += d.moved?.[n]?.[side] ?? 0;
  console.log(`  ${n}: ${m.corp} / ${m.runner} of ${asked.corp} / ${asked.runner}`);
}

for (const [label, keep] of [
  ['Muse decks', d => d.muse],
  ['other decks', d => !d.muse],
  ['all', () => true],
]) {
  const ds = deals.filter(keep);
  if (!ds.length) continue;
  console.log(`\n${label} (${ds.length} deals): seconds of decision time by side; install pick s and share of all; capped look-ahead decisions`);
  console.log('  tree    corp s   runner s   total s   vs base   install s  share   corp capped      runner capped   asks/folded/staged');
  let baseTotal = 0;
  for (const n of names) {
    const t = { cms: 0, rms: 0, ims: 0, cl: 0, cc: 0, rl: 0, rc: 0, a: 0, f: 0, s: 0 };
    for (const d of ds) {
      const x = d.trees[n];
      t.cms += x.corp.ms;
      t.rms += x.runner.ms;
      t.ims += x.install.ms;
      t.cl += x.corp.look;
      t.cc += x.corp.capped;
      t.rl += x.runner.look;
      t.rc += x.runner.capped;
      t.a += x.stats?.asks ?? 0;
      t.f += x.stats?.folded ?? 0;
      t.s += x.stats?.staged ?? 0;
    }
    const total = t.cms + t.rms;
    if (n === 'base') baseTotal = total;
    console.log(
      `  ${n.padEnd(6)} ${s1(t.cms).padStart(8)} ${s1(t.rms).padStart(10)} ${s1(total).padStart(9)} ${(n === 'base' ? '' : `${(100 * (total / baseTotal - 1)).toFixed(1)}%`).padStart(9)} ${s1(t.ims).padStart(11)} ${pct(t.ims, total).padStart(6)}   ${`${t.cc}/${t.cl} ${pct(t.cc, t.cl)}`.padEnd(16)} ${`${t.rc}/${t.rl} ${pct(t.rc, t.rl)}`.padEnd(16)} ${t.a}/${t.f}/${t.s}`,
    );
  }
}

console.log('\nPer Muse deal, total decision s by tree (base first) and install share:');
for (const d of deals.filter(d => d.muse).sort((a, b) => a.seed - b.seed)) {
  const tot = n => d.trees[n].corp.ms + d.trees[n].runner.ms;
  console.log(`  ${d.seed} ${d.corp} v ${d.runner} T${d.T}: ${names.map(n => `${n} ${s1(tot(n))} (${pct(d.trees[n].install.ms, tot(n))})`).join(', ')}; moved ${JSON.stringify(d.moved)}`);
}
