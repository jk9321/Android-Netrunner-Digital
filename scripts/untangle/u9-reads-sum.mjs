#!/usr/bin/env node
/**
 * Sums scripts/untangle/u9-reads.ts (untangle U9 ruling read (b)): arm A's moved Runner picks by the formula that read
 * runSuccess (each moved decision credited to every caller in it; "sole" when it had one caller), against the base rate
 * of each caller on sampled unmoved decisions; the human files' agreement with the person, base against arm.
 *   node scripts/untangle/u9-reads-sum.mjs <dir with the shards' .txt files>
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
const files = [];
const walk = d => { for (const f of readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(join(d, f.name)) : f.name.endsWith('.txt') && files.push(join(d, f.name)); };
walk(process.argv[2]);
const deals = [], humans = [], errs = [];
for (const f of files) for (const line of readFileSync(f, 'utf8').split('\n')) {
  if (!line.startsWith('{')) continue;
  let o; try { o = JSON.parse(line); } catch { continue; }
  if (o.k === 'deal') deals.push(o); else if (o.k === 'human') humans.push(o); else if (o.k === 'err') errs.push(o);
}
const ty = x => (x.match(/"type":"(\w+)"/) ?? [])[1] ?? '?';
const tg = x => { const m = x.match(/"targetServerId":"([\w-]+)"/); return m ? ` ${m[1]}` : ''; };
const add = (o, k, n = 1) => (o[k] = (o[k] ?? 0) + n);
const dec = deals.reduce((n, d) => n + d.decisions, 0), read = deals.reduce((n, d) => n + d.read, 0);
const moved = deals.flatMap(d => d.moved.map(m => ({ ...m, src: d.src })));
console.log(`U9 read (b): ${deals.length} self-play deals, ${humans.length} human files (person Runner), ${errs.length} errors`);
console.log(`self-play Runner decisions ${dec}, reading runSuccess ${read}; arm A moved ${moved.length} (${moved.filter(m => m.main).length} main, ${moved.filter(m => !m.main).length} prompts / in-run)`);
const byCaller = {}, sole = {}, byCard = {};
for (const m of moved) { const ks = Object.keys(m.who); for (const k of ks) add(byCaller, k); if (ks.length === 1) add(sole, ks[0]); if (!ks.length) add(sole, '(none)'); }
const base = {}; let baseN = 0;
for (const d of deals) { baseN += d.baseN; for (const [k, v] of Object.entries(d.base)) add(base, k, v); }
const fileOf = k => k.split(':')[0];
for (const [k, v] of Object.entries(byCaller)) add(byCard, fileOf(k), v);
console.log(`\nmoved by caller (multi-label; sole; share of sampled unmoved read decisions where it reads, n ${baseN}):`);
for (const [k, v] of Object.entries(byCaller).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(42)} ${String(v).padStart(4)} (${(100 * v / Math.max(1, moved.length)).toFixed(1)}% of moved) | sole ${sole[k] ?? 0} | base ${(100 * (base[k] ?? 0) / Math.max(1, baseN)).toFixed(1)}%`);
console.log(`by file: ${JSON.stringify(byCard)}${sole['(none)'] ? `; moved with no runSuccess read on re-ask: ${sole['(none)']}` : ''}`);
const types = {};
for (const m of moved) add(types, `${ty(m.ctl)}>${ty(m.A)}`);
console.log(`moved by type: ${JSON.stringify(Object.fromEntries(Object.entries(types).sort((a, b) => b[1] - a[1]).slice(0, 10)))}`);
// Human files
const hd = humans.reduce((n, h) => n + h.decisions, 0), hc = humans.reduce((n, h) => n + h.agreeCtl, 0), ha = humans.reduce((n, h) => n + h.agreeA, 0);
const hm = humans.flatMap(h => h.moved.map(m => ({ ...m, src: h.src })));
console.log(`\n## human files, the person as Runner: ${humans.length} files, ${hd} decisions; agreement with the person: base ${hc} (${(100 * hc / Math.max(1, hd)).toFixed(1)}%), arm A ${ha} (${(100 * ha / Math.max(1, hd)).toFixed(1)}%)`);
const mc = hm.filter(m => m.ctl === m.person).length, ma = hm.filter(m => m.A === m.person).length;
console.log(`moved boards ${hm.length} (${hm.filter(m => m.main).length} main): the person's pick = base ${mc}, = arm A ${ma}, neither ${hm.length - mc - ma}`);
const hcall = {};
for (const m of hm) for (const k of Object.keys(m.who)) add(hcall, k);
console.log(`moved boards by caller: ${JSON.stringify(hcall)}`);
for (const m of hm.slice(0, 12)) console.log(`  ${m.src} T${m.T}: person ${ty(m.person)}${tg(m.person)} | base ${ty(m.ctl)}${tg(m.ctl)} | A ${ty(m.A)}${tg(m.A)}`);
