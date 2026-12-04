// R-C1 W2 bars 7 and 11: w2-arms.ts's lines read by bar-w2.md's rules. The deal is the unit of every SE (a deal's
// boards are one game's, so they are summed per deal first).
//   node scripts/archive/runner-rework/w2-arms-sum.mjs <dir of shard .txt files>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const deals = [];
const errors = [];
let done = 0;
let arms = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'start') arms = x.arms;
    if (x.kind === 'deal') deals.push(x);
    if (x.kind === 'error') errors.push(x);
    if (x.kind === 'done') done++;
  }
}
console.log(`shards done ${done}, deals ${deals.length}, errors ${errors.length}, arms ${arms.join(' ')}`);
for (const e of errors.slice(0, 5)) console.log(`  error ${e.pool} ${e.seed}: ${e.error.split('\n')[0]}`);

const pick = (b, n) => (b.picks[n] === '=' ? b.bpPick : b.picks[n]);
/** A ratio over deals (sum x / sum n) with its SE by deal (the delta method on per-deal totals). */
function ratio(rows) {
  const X = rows.reduce((a, r) => a + r.x, 0), N = rows.reduce((a, r) => a + r.n, 0);
  if (!N) return { m: NaN, se: NaN, N };
  const m = X / N;
  const k = rows.length;
  const v = k > 1 ? (rows.reduce((a, r) => a + (r.x - m * r.n) ** 2, 0) / (k - 1)) * k / N ** 2 : NaN;
  return { m, se: Math.sqrt(v), N };
}
const show = ({ m, se, N }, scale = 100, unit = '%') => `${(m * scale).toFixed(2)}${unit} ± ${(se * scale).toFixed(2)} (n ${N}${se ? `, ${(m / se).toFixed(1)} SE` : ''})`;

for (const pool of [...new Set(deals.map(d => d.pool))]) {
  const ds = deals.filter(d => d.pool === pool);
  const boards = ds.flatMap(d => d.boards);
  console.log(`\n${pool}: ${ds.length} deals, ${boards.length} Corp decisions asked; copy faithful (played same) ${boards.filter(b => b.played === 'same').length}, differs ${boards.filter(b => b.played === 'differs').length}`);
  const ms = n => (boards.reduce((a, b) => a + (b.ms[n] ?? 0), 0) / Math.max(1, boards.length)).toFixed(1);
  console.log(`  ms per decision: ${arms.map(n => `${n} ${ms(n)}`).join(', ')}`);
  // Bar 7: each arm's picks against C, and B against A on agreement with C (paired per board)
  if (arms.includes('C')) {
    for (const n of arms.filter(n => n !== 'C')) console.log(`  ${n.padEnd(4)} differs from C   ${show(ratio(ds.map(d => ({ x: d.boards.filter(b => pick(b, n) !== pick(b, 'C')).length, n: d.boards.length }))))}`);
    if (arms.includes('A') && arms.includes('B')) {
      const r = ratio(ds.map(d => ({ x: d.boards.reduce((a, b) => a + (pick(b, 'B') === pick(b, 'C')) - (pick(b, 'A') === pick(b, 'C')), 0), n: d.boards.length })));
      console.log(`  B's agreement with C minus A's ${show(r)}  (rule: B kept if over 2 SE)`);
      const rp = ratio(ds.map(d => ({ x: d.boards.reduce((a, b) => a + (pick(b, 'Bp') === pick(b, 'C')) - (pick(b, 'B') === pick(b, 'C')), 0), n: d.boards.length })));
      console.log(`  B+'s agreement with C minus B's ${show(rp)}`);
      if (arms.includes('C2')) console.log(`  noise ceiling: C2 differs from C  ${show(ratio(ds.map(d => ({ x: d.boards.filter(b => pick(b, 'C2') !== pick(b, 'C')).length, n: d.boards.length }))))}`);
      // Continuations where A and B pick differently: B's pick's leaf minus A's (Corp's view), and results on the subsample
      const val = (b, n) => (pick(b, n) === b.bpPick ? (b.contA?.Bp ?? b.contB?.Bp) : b[`cont${n}`]?.[n]);
      const leaf = ds.map(d => {
        const bs = d.boards.filter(b => pick(b, 'A') !== pick(b, 'B') && val(b, 'A') && val(b, 'B'));
        return { x: bs.reduce((a, b) => a + val(b, 'B').leaf - val(b, 'A').leaf, 0), n: bs.length };
      });
      console.log(`  continuation leaf, B minus A where they differ ${show(ratio(leaf), 1, '')}  (rule: B kept if over 2 SE)`);
      const res = ds.map(d => {
        const bs = d.boards.filter(b => pick(b, 'A') !== pick(b, 'B') && val(b, 'A')?.result !== undefined && val(b, 'B')?.result !== undefined);
        return { x: bs.reduce((a, b) => a + val(b, 'B').result - val(b, 'A').result, 0), n: bs.length };
      });
      console.log(`  continuation result, B minus A (Corp wins) ${show(ratio(res))}`);
    }
  }
  // Bar 11: the Corp picks that moved from base's, by cause, with the paired continuation (Bp's pick minus base's)
  if (arms.includes('base')) {
    console.log(`  Corp picks moved from base: ${show(ratio(ds.map(d => ({ x: d.boards.filter(b => b.picks.base !== '=').length, n: d.boards.length }))))}`);
    for (const cause of ['reply', 'other', 'unsplit']) {
      const bs = ds.map(d => d.boards.filter(b => b.cause === cause && b.contbase));
      const n = bs.flat().length;
      if (!n) continue;
      const leaf = ratio(bs.map(x => ({ x: x.reduce((a, b) => a + b.contbase.Bp.leaf - b.contbase.base.leaf, 0), n: x.length })));
      const res = ratio(bs.map(x => x.filter(b => b.contbase.Bp.result !== undefined)).map(x => ({ x: x.reduce((a, b) => a + b.contbase.Bp.result - b.contbase.base.result, 0), n: x.length })));
      console.log(`    ${cause}: ${n} boards in ${bs.filter(x => x.length).length} deals; leaf Bp minus base ${show(leaf, 1, '')}; result ${show(res)}`);
    }
    const other = ds.flatMap(d => d.boards.filter(b => b.cause === 'other').map(b => `${d.seed} T${b.T}: base ${b.picks.base.slice(0, 90)} | Bp ${b.bpPick.slice(0, 90)}`));
    for (const o of other.slice(0, 15)) console.log(`      other: ${o}`);
  }
}
