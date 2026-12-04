// R-C1 S step 0's comparator (brief rev 1, "The comparator", red team M9): two grid.ts outputs, cell by cell, for each
// of subroutineCost, knownSubroutineCost (undefined apart from 2) and subroutineBlocks, with exact equality (BLOCK is
// "Infinity" on both sides). Usage: node scripts/archive/runner-rework/s/grid-diff.mjs base.tsv branch.tsv [--md out.md]
// Prints the differing cells by label and reader, with up to 6 example cells each; exits 1 when any differ.
import { readFileSync, writeFileSync } from 'node:fs';

const [a, b] = process.argv.slice(2).filter(x => !x.startsWith('--'));
const md = process.argv.includes('--md') ? process.argv[process.argv.indexOf('--md') + 1] : undefined;
const labels = JSON.parse(readFileSync(a.replace(/\.tsv$/, '.labels.json'), 'utf8'));
const read = f => readFileSync(f, 'utf8').trim().split('\n').map(l => l.split('\t'));
const A = read(a);
const B = read(b);
if (A.length !== B.length) throw new Error(`row counts differ: ${A.length} vs ${B.length}`);
const READERS = ['subroutineCost', 'knownSubroutineCost', 'subroutineBlocks'];
const diffs = new Map();
let n = 0;
for (let i = 0; i < A.length; i++) {
  const [ia, ka, ...va] = A[i];
  const [ib, kb, ...vb] = B[i];
  if (ia !== ib || ka !== kb) throw new Error(`row ${i}: cells differ (${ia} ${ka} / ${ib} ${kb})`);
  for (let r = 0; r < 3; r++) {
    if (va[r] === vb[r]) continue;
    n++;
    const k = `${ia}\t${READERS[r]}`;
    if (!diffs.has(k)) diffs.set(k, []);
    diffs.get(k).push(`${ka}: ${va[r]} -> ${vb[r]}`);
  }
}
const lines = [`${A.length} rows (${labels.length} labels x ${A.length / labels.length} cells) x 3 readers: ${n} differing values in ${diffs.size} label/reader pairs`];
for (const [k, list] of diffs) {
  const [i, reader] = k.split('\t');
  lines.push(`- **${JSON.stringify(labels[i].label)}** (${labels[i].from.join('; ')}), ${reader}: ${list.length} cells; e.g. ${list.slice(0, 6).join(' | ')}`);
}
console.log(lines.join('\n'));
if (md) writeFileSync(md, lines.join('\n') + '\n');
process.exit(n ? 1 : 0);
