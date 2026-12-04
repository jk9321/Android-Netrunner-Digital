// Untangle U1d bar 4 (netrunner-ai/untangle/u1d/bars.md, run C): sums scripts/archive/untangle/u1d-class.ts.
// The measure is per class board (a board whose picks agree contributes 0): F138on's result minus noF138's (Corp win %),
// mean and SE by deal (pool, seed, pass). Bar: mean - 2 SE > -3%. Reported beside it: the moved share against the salted
// twin's on the same boards, the leaf difference per moved board, class and set counts, faults, F138on's ms over noF138's.
//   node scripts/archive/untangle/u1d-class-sum.mjs <dir with out/ or the .txt files>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
const dir = statSync(join(root, 'out'), { throwIfNoEntry: false }) ? join(root, 'out') : root;
const deals = [];
const errors = [];
let cut = 0;
for (const f of readdirSync(dir, { recursive: true }).map(String)) {
  if (!f.endsWith('.txt')) continue;
  for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!l.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(l);
    } catch {
      continue;
    }
    if (o.kind === 'deal') deals.push(o);
    if (o.kind === 'error') errors.push(`${o.pool} ${o.seed} p${o.pass}: ${String(o.error).slice(0, 200)}`);
    if (o.kind === 'cut') cut++;
  }
}
/** Mean and SE of a ratio estimator by deal: sum(num) / sum(den), clustered by deal. */
function ratio(rows) {
  const N = rows.reduce((a, r) => a + r.num, 0);
  const D = rows.reduce((a, r) => a + r.den, 0);
  if (!D) return { m: NaN, se: NaN, n: 0 };
  const m = N / D;
  const k = rows.length;
  const v = rows.reduce((a, r) => a + (r.num - m * r.den) ** 2, 0) * (k / Math.max(1, k - 1));
  return { m, se: Math.sqrt(v) / D, n: D };
}
const pct = x => `${(100 * x.m).toFixed(2)}% ± ${(100 * x.se).toFixed(2)}`;
let asked = 0, sets = 0, cls = 0, moved = 0, noise = 0, differs = 0, swallowed = 0;
const res = [], mv = [], nz = [], lf = [], ms = { noF138: 0, F138on: 0 };
for (const d of deals) {
  asked += d.asked;
  sets += d.sets;
  swallowed += Object.values(d.swallowed ?? {}).reduce((a, b) => a + b, 0) + (d.swallowedSrc ?? 0);
  let rNum = 0, mNum = 0, nNum = 0, lNum = 0, lDen = 0;
  for (const b of d.boards) {
    cls++;
    if (b.played === 'differs') differs++;
    ms.noF138 += b.ms.noF138;
    ms.F138on += b.ms.F138on;
    if (b.noise) (noise++, nNum++);
    if (!b.moved) continue;
    moved++;
    mNum++;
    rNum += b.cont.arm.result - b.cont.base.result;
    lNum += b.cont.arm.leaf - b.cont.base.leaf;
    lDen++;
  }
  res.push({ num: rNum, den: d.boards.length });
  mv.push({ num: mNum, den: d.boards.length });
  nz.push({ num: nNum, den: d.boards.length });
  lf.push({ num: lNum, den: lDen });
}
const R = ratio(res);
console.log(`deals ${deals.length} (cut ${cut}), errors ${errors.length}, swallowed throws ${swallowed}, F138on copy differs from the game ${differs}`);
console.log(`Corp main decisions asked ${asked}; with a re-dealable set ${sets} (${((100 * sets) / Math.max(1, asked)).toFixed(1)}%); class boards ${cls} (${((100 * cls) / Math.max(1, asked)).toFixed(2)}%)`);
console.log(`moved (F138on vs noF138) ${moved}: ${pct(ratio(mv))} of class boards; salted twin vs noF138 ${noise}: ${pct(ratio(nz))}`);
console.log(`result per class board, F138on - noF138: ${pct(R)}; mean - 2 SE = ${(100 * (R.m - 2 * R.se)).toFixed(2)}%`);
const L = ratio(lf);
console.log(`leaf per moved board (end of the Runner's next turn), F138on - noF138: ${L.m.toFixed(2)} ± ${L.se.toFixed(2)}`);
console.log(`time on class boards: F138on / noF138 = ${(ms.F138on / Math.max(1, ms.noF138)).toFixed(3)}`);
if (cls < 450) console.log(`UNDERPOWERED: ${cls} class boards (bar written for about 560; 450 needed for SE 1.5)`);
console.log(errors.length || swallowed || differs ? 'FAULTS: see above' : 'faults 0');
console.log(R.m - 2 * R.se > -0.03 ? 'BAR 4: PASS (mean - 2 SE > -3%)' : 'BAR 4: FAIL');
for (const e of errors.slice(0, 5)) console.log(`ERROR ${e}`);
