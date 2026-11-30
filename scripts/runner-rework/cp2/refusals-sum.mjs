// R-C1 CP2 count 7: sums refusals.ts's shard files, per pool and caller (deciding, reply), by refusal kind.
//   node scripts/runner-rework/cp2/refusals-sum.mjs <dir> [--samples]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = d => readdirSync(d).forEach(f => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : f.endsWith('.txt') && files.push(join(d, f))));
walk(process.argv[2]);
const rows = {};
const samples = [];
let done = 0;
let errors = 0;
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (/error/i.test(x.kind)) errors++;
    if (x.kind !== 'done') continue;
    done++;
    for (const [k, v] of Object.entries(x.rows)) rows[k] = (rows[k] ?? 0) + v;
    samples.push(...x.samples);
  }
console.log(`shard files ${files.length}, done ${done}, error lines ${errors}`);
const KINDS = ['midResolution', 'prompt', 'otherServer', 'past', 'over'];
const pools = [...new Set(Object.keys(rows).map(k => k.split(':')[0]))];
for (const pool of [...pools, 'all']) {
  const G = k => (pool === 'all' ? pools.reduce((n, p) => n + (rows[`${p}:${k}`] ?? 0), 0) : rows[`${pool}:${k}`] ?? 0);
  const games = G('games');
  console.log(`\n== ${pool}: ${games} games`);
  for (const who of ['deciding', 'reply']) {
    const asked = G(`${who}:asked`);
    const ref = G(`${who}:refused`);
    console.log(`  ${who}: asked ${asked}, refused ${ref} (${asked ? ((100 * ref) / asked).toFixed(1) : '-'}%); ${who === 'deciding' ? `steps ${G('deciding:steps')}` : `Corp decisions asked ${G('reply:corpDecisions')}`}; errors ${G(`${who}:askError`) + G(`${who}:judgeError`)}`);
    let differ = 0;
    let judged = 0;
    for (const k of KINDS) {
      const n = G(`${who}:refused:${k}`);
      if (!n) continue;
      differ += G(`${who}:differ:${k}`);
      judged += G(`${who}:judged:${k}`);
      console.log(`    ${k.padEnd(14)} ${n}: forced ${G(`${who}:forced:${k}`)}, real ${G(`${who}:real:${k}`)}; judged ${G(`${who}:judged:${k}`)}: same ${G(`${who}:same:${k}`)}, differ ${G(`${who}:differ:${k}`)}, unpriced ${G(`${who}:unpriced:${k}`)}`);
    }
    const scale = who === 'reply' && judged ? G(`${who}:real:midResolution`) + G(`${who}:real:prompt`) + G(`${who}:real:otherServer`) + G(`${who}:real:past`) + G(`${who}:real:over`) : 0;
    const est = who === 'reply' && judged ? (differ * scale) / judged : differ;
    console.log(`    real choices that differ: ${who === 'reply' ? `${differ} of ${judged} judged (sampled), est. ${est.toFixed(0)}` : differ} = ${games ? ((est * 10) / games).toFixed(2) : '-'} per 10 games (line 1)`);
  }
}
if (process.argv.includes('--samples')) for (const s of samples) console.log(JSON.stringify(s));
