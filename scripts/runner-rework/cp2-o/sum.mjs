// Sum of scripts/runner-rework/cp2-o/count.ts shards (R-C1 CP2 O, from the R-166 count's sum at 075e846): node sum.mjs <dir of shard .txt files> [--json]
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
const errors = [];
const deals = [];
let done = 0;
let starts = 0;
let seconds = 0;
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let j;
    try {
      j = JSON.parse(line);
    } catch {
      continue;
    }
    if (j.kind === 'start') starts++;
    else if (j.kind === 'done') {
      done++;
      seconds = Math.max(seconds, j.seconds);
      for (const [k, v] of Object.entries(j.rows)) rows[k] = (rows[k] ?? 0) + v;
      samples.push(...j.samples);
    } else if (j.kind === 'deal') deals.push(j);
    else if (j.kind === 'error' || j.kind === 'askError' || j.kind === 'c1Error') errors.push(j);
  }
}
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ starts, done, seconds, rows, samples, errors, deals }, null, 1));
  process.exit(0);
}
console.log(`shards started ${starts}, done ${done}, slowest ${seconds}s, deals ${deals.length}, errors ${errors.length}`);
const pools = ['batch', 'nrdb', 'human', 'hard', '*'];
const keys = [...new Set(Object.keys(rows).filter(k => !k.startsWith('all:') && !k.startsWith('ctx:')).map(k => k.slice(k.indexOf(':') + 1)))].sort();
console.log(['row', ...pools].join('\t'));
for (const k of keys) console.log([k, ...pools.map(p => rows[`${p}:${k}`] ?? 0)].join('\t'));
console.log('\nall contexts (deciding, rollouts, replies):');
for (const k of Object.keys(rows).filter(k => k.startsWith('all:')).sort()) console.log(`${k}\t${rows[k]}`);
console.log('\nby context (the innermost caller: played, reply, search, rollout, oracle, hold, top); B1 needs core:run:runAction and :legal0 at 0:');
for (const k of Object.keys(rows).filter(k => k.startsWith('ctx:')).sort()) console.log(`${k}\t${rows[k]}`);
const fallback = Object.entries(rows).filter(([k]) => /^ctx:.*:core:run:(runAction|legal0)$/.test(k)).reduce((a, [, v]) => a + v, 0);
console.log(`runAction or legal[0] answered a run decision: ${fallback} (all contexts)`);
console.log('\nerrors:');
for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 400));
const stopped = deals.filter(d => d.stopped);
console.log(`\nhuman replays stopped early: ${stopped.length}`);
console.log(`\nsamples (${samples.length}):`);
const byCls = {};
for (const s of samples) (byCls[s.cls] ??= []).push(s);
for (const [cls, list] of Object.entries(byCls)) {
  console.log(`-- ${cls} (${list.length} kept)`);
  for (const s of list.slice(0, 12)) console.log(JSON.stringify(s).slice(0, 400));
}
