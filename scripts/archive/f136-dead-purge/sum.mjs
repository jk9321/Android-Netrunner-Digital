// F136 phase A2/A3 sum: node scripts/archive/f136-dead-purge/sum.mjs <dir holding the shard stdout files (*.txt, any depth)>
// Reads one JSON line per game (count.ts) and prints: games per pool, the planner's dead purges (virus 0) with their
// candidates, every "(0 removed)" purge in the logs, behind picks that spend every click left, and A3 (the
// credits-to-end-of-turn line against the planner's pick).
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt')) files.push(p);
  }
};
walk(dir);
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
const pools = [...new Set(games.map(g => g.pool))];
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const r2 = x => Math.round(x * 100) / 100;
console.log(`games: ${games.length} (${pools.map(p => `${p} ${games.filter(g => g.pool === p).length}`).join(', ')}); crashed ${games.filter(g => g.crashed).length}`);
for (const g of games.filter(g => g.crashed)) console.log(`  crashed ${g.pool}:${g.seed} ${g.corp} vs ${g.runner}: ${g.crashed}`);

for (const pool of [...pools, 'all']) {
  const gs = games.filter(g => pool === 'all' || g.pool === pool);
  const rows = gs.flatMap(g => g.rows.map(r => ({ ...r, g })));
  const purges = rows.filter(r => r.pick === 'PURGE_VIRUS');
  const dead = purges.filter(r => r.virus === 0);
  const deadPlayed = dead.filter(r => r.played === 'PURGE_VIRUS');
  const overridden = {};
  for (const r of dead.filter(r => r.played && r.played !== 'PURGE_VIRUS')) overridden[r.played.split(':')[0]] = (overridden[r.played.split(':')[0]] ?? 0) + 1;
  const zeroLog = gs.reduce((n, g) => n + g.zeroPurges.length, 0);
  const behindAll = rows.filter(r => r.behind);
  const behindLast = behindAll.filter(r => r.cost >= 2 && r.cost === r.clicks);
  const behindOne = behindAll.filter(r => r.cost === 1 && r.clicks === 1);
  console.log(`\n== ${pool}: ${gs.length} games, ${rows.length} planner decisions (Corp main phase, planner ran)`);
  console.log(`  planner purges ${purges.length}, with 0 virus counters on the board ${dead.length} (in ${new Set(dead.map(r => r.g.seed + r.g.pool)).size} games); "(0 removed)" purges in the logs ${zeroLog}`);
  console.log(`  dead purges the Corp then played: ${deadPlayed.length}; played something else instead (the pipeline after the planner): ${Object.entries(overridden).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}; purges played with virus counters on the board ${purges.filter(r => r.virus > 0 && r.played === 'PURGE_VIRUS').length}`);
  const notPlayed = behindAll.filter(r => r.played && r.played !== r.pick).length;
  console.log(`  behind picks the Corp did not play (overridden after the planner): ${notPlayed}`);
  console.log(`  behind picks ${behindAll.length} (${pct(behindAll.length, rows.length)} of decisions); spending every click left (cost >= 2): ${behindLast.length}; a 1-click behind pick on the last click: ${behindOne.length}`);
  const byType = {};
  for (const r of behindAll) byType[r.pick.split(':')[0]] = (byType[r.pick.split(':')[0]] ?? 0) + 1;
  console.log(`  behind picks by type: ${Object.entries(byType).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
  const a3 = rows.filter(r => typeof r.credits3 === 'number');
  if (a3.length) {
    const pickV = r => r.cands.find(c => c.a === r.pick)?.v ?? Math.max(...r.cands.map(c => c.v));
    const worse = m => a3.filter(r => r.credits3 > pickV(r) + m).length;
    console.log(`  A3: decisions where the credits-to-end-of-turn line beats the pick: by >0 ${worse(0)} (${pct(worse(0), a3.length)}), >2 ${worse(2)}, >5 ${worse(5)}, >10 ${worse(10)} of ${a3.length}`);
    const deadBeat = dead.filter(r => typeof r.credits3 === 'number' && r.credits3 > pickV(r));
    console.log(`  A3 on the dead purges: credits line beats the purge in ${deadBeat.length} of ${dead.length}`);
  }
}

console.log('\n== every dead purge (planner pick, 0 virus counters): pool:seed decks turn clicks credits | pick value | candidates value [samples] (d = its playout drew) | credits line');
for (const g of games)
  for (const r of g.rows.filter(r => r.pick === 'PURGE_VIRUS' && r.virus === 0)) {
    const pv = r.cands.find(c => c.a === r.pick)?.v;
    const others = r.cands.filter(c => c.a !== r.pick);
    const gap = others.length ? r2(pv - Math.max(...others.map(c => c.v))) : null;
    console.log(`  ${g.pool}:${g.seed} ${g.corp} vs ${g.runner} T${r.turn} ${r.clicks}k ${r.credits}c | played ${r.played === 'PURGE_VIRUS' ? 'purge' : r.played} | purge ${pv} (gap ${gap}) | ${others.map(c => `${c.a}${c.drew ? '(d)' : ''} ${c.v} [${(c.s ?? []).join(',')}]`).join('  ')} | credits ${r.credits3 ?? '-'}`);
  }
console.log('\n== behind picks spending every click left (cost >= 2), other than purges');
for (const g of games)
  for (const r of g.rows.filter(r => r.behind && r.cost >= 2 && r.cost === r.clicks && r.pick !== 'PURGE_VIRUS'))
    console.log(`  ${g.pool}:${g.seed} ${g.corp} vs ${g.runner} T${r.turn} ${r.clicks}k ${r.credits}c | played ${r.played} | ${r.pick} ${r.cands.find(c => c.a === r.pick)?.v} | ${r.cands.filter(c => c.a !== r.pick).map(c => `${c.a} ${c.v}`).join('  ')} | credits ${r.credits3 ?? '-'}`);
