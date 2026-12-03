#!/usr/bin/env node
// R-C2 Part 4b bar 3 (brief rc2-part4b-dominated.md rev 0/2): the people's boards' planner pick, base against tip, paired
// board by board from two part0.ts RUN=log C1=0 runs: the pick's kind against the person's (pickKind vs pk), whole agreement
// (pickSame), by the person's kind, with the credit and the ability-money kinds named; every changed board listed.
//   node scripts/archive/runner-rework/rc2/part4b-people-picks.mjs <base dir> <tip dir>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

function load(dir) {
  const rows = [];
  const walk = d => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.txt'))
        for (const l of readFileSync(p, 'utf8').split('\n'))
          if (l.startsWith('{"kind":"people"')) rows.push(JSON.parse(l));
    }
  };
  walk(dir);
  const by = new Map();
  for (const r of rows) {
    const k = `${r.src}#${r.T}#${r.clicks}#${r.credits}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(r);
  }
  return by;
}
const [B, T] = process.argv.slice(2).map(load);
const pairs = [];
for (const [k, bs] of B) {
  const ts = T.get(k);
  if (!ts) continue;
  for (let i = 0; i < Math.min(bs.length, ts.length); i++) pairs.push({ b: bs[i], t: ts[i] });
}
const P = (...a) => console.log(...a);
P(`paired boards ${pairs.length} (base ${[...B.values()].flat().length}, tip ${[...T.values()].flat().length})`);
const changed = pairs.filter(p => p.b.pickKind !== p.t.pickKind || p.b.pickSame !== p.t.pickSame);
const kinds = [...new Set(pairs.map(p => p.b.pk))].sort();
P('person kind | boards | pick kind = person: base -> tip | pick = person: base -> tip');
for (const k of ['all', ...kinds]) {
  const ps = k === 'all' ? pairs : pairs.filter(p => p.b.pk === k);
  const kb = ps.filter(p => p.b.pickKind === p.b.pk).length;
  const kt = ps.filter(p => p.t.pickKind === p.t.pk).length;
  const sb = ps.filter(p => p.b.pickSame).length;
  const st = ps.filter(p => p.t.pickSame).length;
  P(`${k} | ${ps.length} | ${kb} -> ${kt} (net ${kt - kb}) | ${sb} -> ${st} (net ${st - sb})`);
}
P(`\nboards whose pick changed: ${changed.length}`);
for (const p of changed) P(`  ${p.b.src} T${p.b.T} cl${p.b.clicks} cr${p.b.credits}: person ${p.b.pk} (${p.b.pkey}); base pick ${p.b.pickKind}${p.b.pickSame ? ' =person' : ''} -> tip ${p.t.pickKind}${p.t.pickSame ? ' =person' : ''}`);
