#!/usr/bin/env node
// R-C1 W1 commit 4: sums scripts/runner-rework/w1-count.ts's shard outputs (JSON lines, one file per shard, or one
// directory of them) into the reading rules' numbers per pool and caller kind (bar file r-c1/w1/bar-w1.md, rule 3):
// asks, read, refused (S6, by kind), not asked (the stub, before commit 2), differences and decision differences, with
// their shares; rule 3's classes (w1-count.ts SWITCHES: the first switch that closes a difference alone, else the
// least set of them, "a + b") as readings and as decision differences, and unexplained as a share of readings per pool
// (the bar: at most 0.3%); rule 2 on the L9 deals (the judge at deciding asks): judged, equal, filed by class, unfiled.
// The unexplained differences and the unfiled judge boards are printed, to be read.
//
//   node scripts/runner-rework/w1-count-sum.mjs <dir or files...>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
if (!args.length) {
  console.error('Usage: node scripts/runner-rework/w1-count-sum.mjs <dir or files...>');
  process.exit(1);
}
const files = args.flatMap(a => (statSync(a).isDirectory() ? readdirSync(a).filter(f => !f.startsWith('.') && f !== 'done').map(f => join(a, f)).filter(f => statSync(f).isFile()) : [a]));
const byPool = {};
const meta = { shards: 0, done: 0, sources: 0, errors: 0, readings: new Set(), engineErrors: 0, askErrorLines: [], unexplained: [], judged: [] };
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
      for (const u of x.unexplained ?? []) meta.unexplained.push({ pool: x.pool, src: x.seed ?? x.src, ...u });
      for (const u of x.judged ?? []) meta.judged.push({ pool: x.pool, src: x.seed ?? x.src, ...u });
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
  // Rule 3: unexplained as a share of the readings attributed (every deciding difference; rollout and reply ones sampled
  // by ATTRIB_EVERY: their share is scaled to the readings by the sampling)
  const attributedShare = all.differ ? (all.attributed ?? 0) / all.differ : 1;
  const unexpl = all['class:unexplained'] ?? 0;
  console.log(`  rule 3: attributed ${all.attributed ?? 0} of ${all.differ ?? 0} differences; unexplained ${unexpl} = ${pct(unexpl / (attributedShare || 1), all.read ?? 0)} of readings (bar: at most 0.300%)`);
  const classes = Object.keys(all).filter(k => k.startsWith('class:')).map(k => k.slice(6));
  classes.sort((a, b) => (all[`class:${b}`] ?? 0) - (all[`class:${a}`] ?? 0));
  console.log(`  ${'class'.padEnd(72)} ${'readings'.padStart(9)} ${'deciding'.padStart(9)} ${'decision diffs'.padStart(15)}`);
  for (const c of classes) console.log(`  ${c.padEnd(72)} ${String(all[`class:${c}`] ?? 0).padStart(9)} ${String(kinds.deciding?.[`class:${c}`] ?? 0).padStart(9)} ${String(all[`decisionClass:${c}`] ?? 0).padStart(15)}`);
  if (all.decisionClass_unattributed || all['decisionClass:unattributed']) console.log(`  decision differences with an unsampled ask: ${all['decisionClass:unattributed']}`);
  // Rule 2 on the L9 deals
  const judges = Object.keys(all).filter(k => k.startsWith('judge:')).map(k => `${k.slice(6)} ${all[k]}`).join(', ');
  console.log(`  rule 2 (L9 deals, every ice rezzed in the copy): judged ${all.judged ?? 0}, equal ${all.judgeEqual ?? 0}, not asked ${all.judgeNotAsked ?? 0}, errors ${all.judgeErrors ?? 0}; filed: ${judges || 'none'}`);
}
const f3 = x => (x === null || x === undefined ? '-inf' : Number(x).toFixed(3));
if (meta.unexplained.length) {
  console.log(`\nunexplained differences (first ${meta.unexplained.length}, to be read):`);
  for (const u of meta.unexplained.slice(0, 60)) console.log(`  ${u.pool} ${u.src} ${u.kind} ${u.server} T${u.T} cr ${u.credits} cl ${u.clicks} grip ${u.grip} tags ${u.tags} ice [${(u.ice ?? []).join(',')}] rig [${(u.rig ?? []).join(',')}] opts [${(u.options ?? []).join(',')}] runScore ${f3(u.runScore)} worth ${f3(u.worth)} end ${u.end?.kind ?? '-'} line ${JSON.stringify((u.line ?? []).map(s => s.kind + (s.answer ? `:${s.answer}` : '') + (s.broken ? `:${s.broken.length}` : '')))}`);
}
if (meta.judged.length) {
  console.log(`\nrule 2 unfiled boards (first ${meta.judged.length}):`);
  for (const u of meta.judged.slice(0, 40)) console.log(`  ${u.pool} ${u.src} ${u.server} T${u.T} cr ${u.credits} cl ${u.clicks} [${u.ice.join(', ')} | ${u.rig.join(', ')}]: ${u.diffs.join('; ')}`);
}
if (meta.askErrorLines.length) console.log(`\nfirst ask errors:\n  ${meta.askErrorLines.join('\n  ')}`);
