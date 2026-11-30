// F136 phase B sum: node scripts/f136-dead-purge/measure-sum.mjs <dir holding the shard stdout files (*.txt, any depth)>
// Reads measure.ts's JSON lines and prints, per pool and in all: games, purges by kind (dead = the bar, 0), the "(0
// removed)" log lines, the tallies passIn / passPicked, and the pass turns: what each later click with clicks left played,
// and the re-plan rate at 2 clicks into a non-pass pick (ruling item 4: build the memory flag only above 1 in 5).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt')) files.push(p);
  }
};
walk(process.argv[2]);
const games = [];
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      games.push(JSON.parse(line));
    } catch {
      /* a cut line */
    }
  }
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
for (const g of games.filter(g => g.crashed)) console.log(`crashed ${g.pool}:${g.seed} ${g.corp} vs ${g.runner}: ${g.crashed}`);
const pools = [...new Set(games.map(g => g.pool))];
for (const pool of [...pools, 'all']) {
  const gs = games.filter(g => pool === 'all' || g.pool === pool);
  const purges = gs.flatMap(g => g.purges.map(p => ({ ...p, g })));
  const kinds = {};
  for (const p of purges) kinds[p.kind] = (kinds[p.kind] ?? 0) + 1;
  const t = k => gs.reduce((n, g) => n + (g.tally?.[k] ?? 0), 0);
  const turns = gs.flatMap(g => g.passTurns.map(p => ({ ...p, g })));
  const later = turns.flatMap(p => p.later.filter(l => l.clicks > 0));
  const how = {};
  for (const l of later) how[l.how] = (how[l.how] ?? 0) + 1;
  const at2 = turns.filter(p => p.later.some(l => l.clicks === 2));
  const out2 = at2.filter(p => p.later.some(l => l.clicks === 2 && l.how === 'replan-out'));
  const outAny = turns.filter(p => p.later.some(l => l.how === 'replan-out'));
  console.log(`\n== ${pool}: ${gs.length} games (crashed ${gs.filter(g => g.crashed).length}), ${t('decisions')} planner decisions`);
  console.log(`  purges played ${purges.length}: ${Object.entries(kinds).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}  (bar: dead = 0); "(0 removed)" log lines ${gs.reduce((n, g) => n + g.zeroLog, 0)}`);
  console.log(`  tallies: passIn ${t('passIn')}, passPicked ${t('passPicked')} (${pct(t('passPicked'), t('passIn'))}); another candidate picked ${t('passIn') - t('passPicked')}`);
  console.log(`  pass turns ${turns.length}; their later clicks with clicks left ${later.length}: ${Object.entries(how).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`);
  console.log(`  re-plan at 2 clicks into a non-pass pick: ${out2.length} of ${at2.length} pass turns with a 2-click decision (${pct(out2.length, at2.length)}; flag only above 20%); at any click ${outAny.length} of ${turns.length}`);
}
console.log('\n== every dead or trigger-only purge, and every pass turn that re-planned out of the pass');
for (const g of games) {
  for (const p of g.purges.filter(p => p.kind !== 'live')) console.log(`  purge ${p.kind} ${g.pool}:${g.seed} ${g.corp} vs ${g.runner} T${p.turn} ${p.clicks}k`);
  for (const p of g.passTurns.filter(p => p.later.some(l => l.how === 'replan-out'))) console.log(`  replan-out ${g.pool}:${g.seed} T${p.turn} ${p.clicks}k first ${p.first} | ${p.later.map(l => `${l.clicks}k ${l.how} ${l.a}`).join(' | ')}`);
}
