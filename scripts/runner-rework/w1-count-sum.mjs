#!/usr/bin/env node
// R-C1 W1 commit 4: sums scripts/runner-rework/w1-count.ts's shard outputs (JSON lines, one file per shard, or one
// directory of them) into the reading rules' numbers per pool and caller kind (bar file r-c1/w1/bar-w1.md, rule 3):
// asks, read, refused (S6, by kind), not asked (the stub, before commit 2), differences and decision differences, with
// their shares. Rule 3's class attribution is added in commit 4 with the switches.
//
//   node scripts/runner-rework/w1-count-sum.mjs <dir or files...>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (!args.length) {
  console.error('Usage: node scripts/runner-rework/w1-count-sum.mjs <dir or files...>');
  process.exit(1);
}
const files = args.flatMap(a => (statSync(a).isDirectory() ? readdirSync(a).filter(f => !f.startsWith('.') && f !== 'done').map(f => join(a, f)) : [a]));
const byPool = {};
const meta = { shards: 0, done: 0, sources: 0, errors: 0, readings: new Set(), engineErrors: 0, askErrorLines: [] };
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let x;
    try {
      x = JSON.parse(line);
    } catch {
      continue;
    }
    if (x.kind === 'start') {
      meta.shards++;
      meta.readings.add(x.reading);
    } else if (x.kind === 'done') meta.done++;
    else if (x.kind === 'error') meta.errors++;
    else if (x.kind === 'deal' || x.kind === 'human') {
      meta.sources++;
      if (x.error || x.stopped) meta.engineErrors++;
      if (x.errors?.length && meta.askErrorLines.length < 5) meta.askErrorLines.push(...x.errors.slice(0, 1));
      const p = (byPool[x.pool] ??= {});
      for (const [kind, row] of Object.entries(x.rows ?? {})) {
        const r = (p[kind] ??= {});
        for (const [k, v] of Object.entries(row)) r[k] = (r[k] ?? 0) + v;
      }
    }
  }
}
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(3)}%` : '-');
console.log(`shards ${meta.shards} (done ${meta.done}), sources ${meta.sources}, script errors ${meta.errors}, engine errors/stops ${meta.engineErrors}, reading: ${[...meta.readings].join(',')}`);
for (const [pool, kinds] of Object.entries(byPool)) {
  console.log(`\n${pool}`);
  const all = {};
  for (const row of Object.values(kinds)) for (const [k, v] of Object.entries(row)) all[k] = (all[k] ?? 0) + v;
  for (const [kind, r] of [...Object.entries(kinds), ['all', all]]) {
    const refused = Object.entries(r).filter(([k]) => k.startsWith('refused:')).map(([k, v]) => `${k.slice(8)} ${v}`).join(', ');
    console.log(`  ${kind.padEnd(9)} asks ${r.asks ?? 0}  read ${r.read ?? 0}  notAsked ${r.notAsked ?? 0}  refused ${refused || 0}  askErrors ${r.askErrors ?? 0}  differ ${r.differ ?? 0} (${pct(r.differ ?? 0, r.read ?? 0)})  reachDiffer ${r.reachDiffer ?? 0}  groups ${r.groups ?? 0}  decisionDiffer ${r.decisionDiffer ?? 0} (${pct(r.decisionDiffer ?? 0, r.groups ?? 0)})`);
  }
}
if (meta.askErrorLines.length) console.log(`\nfirst ask errors:\n  ${meta.askErrorLines.join('\n  ')}`);
