/**
 * Learned round 1 part 7: fills one side's half of src/ai/params/round-1.json from a kept step file (the keep test's
 * step-N.json, ai-batch-results learn/round-1/<block>/): the theta table's entries of that side's vector whose value
 * differs from round 0, bit-exact (JSON numbers round-trip), in registry order. The other half is left as it is. An entry
 * outside the side's vector that differs from round 0 is an error (a half holds only its side's vector).
 *
 *   npx vite-node scripts/learn/proofs/fill-round-1.ts -- <step-N.json> [--check]
 * --check writes nothing and exits 1 when the file's half differs from the step file's (a recorded half re-derived).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { ENTRIES, vectorOf } from '../../../src/ai/params';
import ROUND_0 from '../../../src/ai/params/round-0.json';
import type { StepFile } from '../stepfile';

const args = process.argv.slice(2).filter(a => a !== '--');
const path = args.find(a => !a.startsWith('--'));
if (!path) throw new Error('usage: fill-round-1.ts <step-N.json> [--check]');
const file = JSON.parse(readFileSync(path, 'utf8')) as StepFile;
if (file.kind !== 'keep') throw new Error(`${path} is a ${file.kind} step, not a keep`);
const side = file.side as 'corp' | 'runner';
if (side !== 'corp' && side !== 'runner') throw new Error(`side ${file.side}`);
const r0 = ROUND_0 as Record<string, number>;
const vector = new Set<string>(vectorOf(side));
const values = file.theta.values;
const half: Record<string, number> = {};
const outside: string[] = [];
for (const e of ENTRIES) {
  const v = values[e.id];
  if (v === undefined || v === r0[e.id]) continue;
  if (!Number.isFinite(v)) throw new Error(`${e.id}: ${v}`);
  if (vector.has(e.id)) half[e.id] = v;
  else outside.push(e.id);
}
if (outside.length) throw new Error(`entries outside the ${side} vector moved: ${outside.join(', ')}`);

const target = 'src/ai/params/round-1.json';
const round1 = JSON.parse(readFileSync(target, 'utf8')) as Record<'corp' | 'runner', Record<string, number>>;
const same = JSON.stringify(round1[side]) === JSON.stringify(half);
console.log(`${side}: ${Object.keys(half).length} entries moved from round 0 (block ${file.block} step ${file.step} at ${file.sha.slice(0, 8)})`);
for (const [id, v] of Object.entries(half)) console.log(`  ${id} ${r0[id]} -> ${v}`);
if (args.includes('--check')) {
  console.log(same ? `${target} ${side} half: identical` : `${target} ${side} half: DIFFERS`);
  process.exit(same ? 0 : 1);
}
writeFileSync(target, JSON.stringify({ ...round1, [side]: half }, null, 2) + '\n');
console.log(same ? `${target}: ${side} half unchanged` : `wrote ${target} (${side} half)`);
