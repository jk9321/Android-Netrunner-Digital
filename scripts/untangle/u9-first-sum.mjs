#!/usr/bin/env node
/** Sums scripts/untangle/u9-first.ts: in deals whose winner changed, the side of the first differing pick, by direction. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const files = [];
const walk = d => { for (const f of readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(join(d, f.name)) : f.name.endsWith('.txt') && files.push(join(d, f.name)); };
walk(process.argv[2]);
const ds = [], errs = [];
for (const f of files) for (const l of readFileSync(f, 'utf8').split('\n')) { if (!l.startsWith('{')) continue; const o = JSON.parse(l); if (o.kind === 'deal') ds.push(o); else if (o.kind === 'error') errs.push(o); }
const same = ds.filter(d => d.base === d.batchBase && d.arm === d.batchArm);
console.log(`${ds.length} changed deals replayed, ${errs.length} errors; replay matches both batches' winners on ${same.length}`);
const t = {};
for (const d of same) { const k = `${d.batchBase === 'corp' ? 'Corp win lost' : 'Corp win gained'} | first moved pick: ${d.first ? `${d.first.side} ${d.first.main ? 'main' : d.first.what === 'chooseRez' ? 'rez' : 'other'}` : 'none'}`; t[k] = (t[k] ?? 0) + 1; }
for (const [k, v] of Object.entries(t).sort()) console.log(`  ${k}: ${v}`);
const side = s => same.filter(d => d.first?.side === s);
for (const s of ['corp', 'runner']) { const x = side(s); const g = x.filter(d => d.batchArm === 'corp').length; console.log(`first moved pick ${s}: ${x.length} deals, Corp wins gained ${g}, lost ${x.length - g}, net ${g - (x.length - g)}`); }
