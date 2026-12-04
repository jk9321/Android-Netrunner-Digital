// Sums v8-rez-rate.ts shards: node scripts/archive/runner-rework/cp2/v8-rez-rate-sum.mjs <dir of shard .txt files>
// Bar 3 (brief rc1-cp2-v8-known-ice.md rev 1): the fold's rez rate against the playing Corp's, both with their counts.
import { readdirSync, readFileSync, statSync } from 'node:fs';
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
const rows = {};
const samples = [];
let done = 0;
let errors = 0;
const errs = [];
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let x;
    try {
      x = JSON.parse(line);
    } catch {
      continue;
    }
    if (x.kind === 'done') {
      done++;
      for (const [k, v] of Object.entries(x.rows)) rows[k] = (rows[k] ?? 0) + v;
      samples.push(...x.samples);
    } else if (x.kind === 'error' || x.kind === 'askError') {
      errors++;
      if (errs.length < 3) errs.push(x);
    }
  }
}
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const all = k => ['batch', 'nrdb'].reduce((n, p) => n + (rows[`${p}:${k}`] ?? 0), 0);
console.log(`shards done ${done}, errors ${errors}`);
for (const p of ['batch', 'nrdb', 'all']) {
  const g = k => (p === 'all' ? all(k) : rows[`${p}:${k}`] ?? 0);
  const pay = g('pay');
  const fr = g('fold:rez');
  const fp = g('fold:pass');
  console.log(`\n${p}: games ${g('games')}, runs meeting a known unrezzed ice ${g('runs')} (asked ${g('asked')}, no origin ${g('noOrigin')})`);
  console.log(`  approaches of a known ice ${g('approached')}; the Corp could pay ${pay}`);
  console.log(`  play rezzed ${g('play:rez')} of ${pay} = ${pct(g('play:rez'), pay)}`);
  console.log(`  fold: rez ${fr}, pass ${fp}, no choice on the line ${g('fold:none')}; fold rate ${pct(fr, fr + fp)} (of ${fr + fp})`);
  console.log(`  play rate on the same ${fr + fp}: ${pct(g('pair:rez:rez') + g('pair:pass:rez'), fr + fp)}`);
  console.log(`  pairs fold/play: rez/rez ${g('pair:rez:rez')}, rez/pass ${g('pair:rez:pass')}, pass/rez ${g('pair:pass:rez')}, pass/pass ${g('pair:pass:pass')}, none/rez ${g('pair:none:rez')}, none/pass ${g('pair:none:pass')}`);
  console.log(`  every line: rez ${g('line:rez')}, pass ${g('line:pass')}; not approached by fold: ${['rez', 'pass', 'none'].map(f => `${f} ${g(`unapproached:fold:${f}`)}`).join(', ')}; could not pay by fold: ${['rez', 'pass', 'none'].map(f => `${f} ${g(`noPay:fold:${f}`)}`).join(', ')}`);
}
const codes = Object.keys(rows).filter(k => k.startsWith('code:') && k.endsWith(':pay')).map(k => k.split(':')[1]);
console.log('\nby card (could pay: play rez, fold rez):');
for (const c of codes.sort((a, b) => rows[`code:${b}:pay`] - rows[`code:${a}:pay`])) console.log(`  ${c}: ${rows[`code:${c}:pay`]}: ${rows[`code:${c}:play`] ?? 0}, ${rows[`code:${c}:fold`] ?? 0}`);
console.log('\nsamples (fold and play differ):');
for (const s of samples.slice(0, 16)) console.log(`  ${JSON.stringify(s)}`);
for (const e of errs) console.log(`error ${JSON.stringify(e).slice(0, 500)}`);
