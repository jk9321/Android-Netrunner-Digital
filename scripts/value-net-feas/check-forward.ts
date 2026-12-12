/** Checks valueNet/net.ts netForward against train.py's own probabilities (the -check.json train.py --export writes). */
import { readFileSync } from 'node:fs';
import { netForward, type Weights } from '../../src/ai/valueNet/net';

const [wPath] = process.argv.slice(2);
const w = JSON.parse(readFileSync(wPath, 'utf8')) as Weights;
const rows = JSON.parse(readFileSync(wPath.replace('.json', '-check.json'), 'utf8')) as { xm: number[]; xn: number[]; p: number }[];
let worst = 0;
for (const r of rows) worst = Math.max(worst, Math.abs(netForward(r.xm, r.xn, w) - r.p));
console.log(JSON.stringify({ rows: rows.length, worstAbsDiff: worst }));
if (worst > 1e-4) process.exit(1);
