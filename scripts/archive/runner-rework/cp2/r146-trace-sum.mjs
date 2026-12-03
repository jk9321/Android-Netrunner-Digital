// R-C1 CP2 R-146 bar 2: sums r146-trace.ts's shards (their `done` tallies; the `pay` lines that differ, listed).
//   node scripts/archive/runner-rework/cp2/r146-trace-sum.mjs <dir>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(txt|jsonl|log)$/.test(f)) files.push(p);
  }
};
walk(dir);
const tally = {};
let done = 0;
let runs = 0;
let errors = 0;
const splits = [];
for (const f of files)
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
      for (const [k, v] of Object.entries(x.tally ?? {})) tally[k] = (tally[k] ?? 0) + v;
    } else if (x.kind === 'run') runs++;
    else if (x.kind === 'error') errors++;
    else if (x.kind === 'pay' && !x.same) splits.push(x);
  }
console.log(`shards done ${done}; runs with card-credit falls ${runs}; errors ${errors}`);
for (const k of Object.keys(tally).sort()) console.log(`${String(tally[k]).padStart(6)}  ${k}`);
console.log(`payments split differently: ${splits.length}`);
for (const x of splits.slice(0, 30)) console.log(`  ${x.pool} ${x.seed} T${x.T} ${x.server} ${x.where} ${x.amount}: engine ${JSON.stringify(x.eng)} walk ${JSON.stringify(x.walk)} ${x.logs?.[0] ?? ''}`);
