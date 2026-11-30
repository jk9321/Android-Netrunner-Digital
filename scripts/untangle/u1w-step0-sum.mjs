// Untangle U1w step 0 (brief u1w-work-cap.md rev 1 item 8): u1w-step0.ts's records read.
//   node scripts/untangle/u1w-step0-sum.mjs <dir of shard .txt files> [--top 20] [--cap <F unit>] [--acct F|X|R]
// Look-ahead decisions: the Corp frames whose planner ran (some work counted). Times are the ctl tree's (no hooks).
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const arg = (k, d) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : d);
const TOP = Number(arg('--top', 20));
const ACCT = { R: 0, X: 1, F: 2 };
const GRID = Array.from({ length: 200 }, (_, i) => 100 * 1.1 ** i);
const decs = [];
const deals = [];
const errors = [];
const cuts = [];
const hists = [];
let done = 0;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let x;
    try {
      x = JSON.parse(line);
    } catch {
      continue;
    }
    if (x.kind === 'dec') decs.push(x);
    else if (x.kind === 'deal') deals.push(x);
    else if (x.kind === 'error') errors.push(x);
    else if (x.kind === 'cut') cuts.push(x);
    else if (x.kind === 'hist') hists.push(x);
    else if (x.kind === 'done') done++;
  }
}
const dealKey = x => `${x.pool}:${x.seed}`;
const seen = new Set();
const okDeals = deals.filter(d => !seen.has(dealKey(d)) && seen.add(dealKey(d)));
const okSet = new Set(okDeals.map(dealKey));
const decSeen = new Set();
const D = decs.filter(x => okSet.has(dealKey(x)) && x.ms !== null && !decSeen.has(`${dealKey(x)}:${x.step}`) && decSeen.add(`${dealKey(x)}:${x.step}`));
const diffs = okDeals.filter(d => d.firstDiff !== null);
const odd = okDeals.reduce((a, d) => Math.max(a, d.dpOdd ?? 0), 0);
console.log(`shards done ${done}, deals ${okDeals.length} (${deals.length - okDeals.length} repeats), errors ${errors.length}, cut ${cuts.length}, Corp main decisions ${D.length}`);
console.log(`bars: ctl and meter trees play the same game on ${okDeals.length - diffs.length}/${okDeals.length} deals${diffs.length ? ` (differ: ${diffs.map(d => `${d.seed}@${d.firstDiff}`).join(', ')})` : ''}; walk-memo entries that asked a question or evaluate: ${odd}`);
for (const e of errors.slice(0, 5)) console.log(`  error ${e.pool} ${e.seed}: ${e.error.split('\n')[0]}`);

const u = (x, a, w = [1, 1, 1 / 50]) => x.m[a][0] * w[0] + x.m[a][1] * w[1] + x.m[a][2] * w[2];
const LA = D.filter(x => x.m && u(x, 2) > 0);
console.log(`look-ahead decisions ${LA.length} (${((LA.length / D.length) * 100).toFixed(1)}% of all); frames opened with no work ${D.filter(x => x.m && !(u(x, 2) > 0)).length}`);
const qt = (arr, p) => {
  const s = [...arr].sort((a, b) => a - b);
  if (!s.length) return NaN;
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
};
const f0 = x => (Number.isFinite(x) ? (Math.abs(x) >= 100 ? Math.round(x).toLocaleString('en-US') : x.toFixed(x >= 10 ? 1 : 2)) : String(x));
function ranks(a) {
  const idx = a.map((v, i) => [v, i]).sort((p, q) => p[0] - q[0]);
  const r = new Array(a.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
    for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}
function spearman(a, b) {
  const ra = ranks(a), rb = ranks(b);
  const n = a.length, ma = (n - 1) / 2;
  let s = 0, sa = 0, sb = 0;
  for (let i = 0; i < n; i++) {
    s += (ra[i] - ma) * (rb[i] - ma);
    sa += (ra[i] - ma) ** 2;
    sb += (rb[i] - ma) ** 2;
  }
  return s / Math.sqrt(sa * sb);
}

// ------------------------------------------------------------------------------------------------ the unit's spread and fit
console.log('\n## The meter per look-ahead decision (unit evaluate + questions + nodes/50), by accounting');
console.log('| accounting | p50 | p90 | p99 | p99.9 | max | Spearman vs decision ms | vs frame ms |');
console.log('|---|--:|--:|--:|--:|--:|--:|--:|');
const ms = LA.map(x => x.ms);
const fms = LA.map(x => x.fms);
for (const [name, a] of Object.entries(ACCT)) {
  const v = LA.map(x => u(x, a));
  console.log(`| ${name} | ${f0(qt(v, 0.5))} | ${f0(qt(v, 0.9))} | ${f0(qt(v, 0.99))} | ${f0(qt(v, 0.999))} | ${f0(Math.max(...v))} | ${spearman(v, ms).toFixed(3)} | ${spearman(v, fms).toFixed(3)} |`);
}
console.log('\nOther units (Spearman vs decision ms, look-ahead decisions):');
const alt = {
  'evaluate (R)': x => x.m[0][0],
  'questions (R)': x => x.m[0][1],
  'nodes (R)': x => x.m[0][2],
  'questions (X)': x => x.m[1][1],
  'nodes (F)': x => x.m[2][2],
  'end-board worth computes': x => x.w[1],
  'reply steps': x => x.steps,
  'R evaluate + questions': x => x.m[0][0] + x.m[0][1],
  'X evaluate + questions': x => x.m[1][0] + x.m[1][1],
  'R + worth computes': x => u(x, 0) + x.w[1],
  'X + worth computes': x => u(x, 1) + x.w[1],
  'X evaluate + questions + nodes/500': x => u(x, 1, [1, 1, 1 / 500]),
  'X evaluate + questions + nodes/5000': x => u(x, 1, [1, 1, 1 / 5000]),
  'F evaluate + questions + nodes/500': x => u(x, 2, [1, 1, 1 / 500]),
};
for (const [k, f] of Object.entries(alt)) console.log(`- ${k}: ${spearman(LA.map(f), ms).toFixed(3)}`);
const totW = LA.reduce((a, x) => a + x.w[2], 0), totF = LA.reduce((a, x) => a + x.fms, 0);
console.log(`- end-board worth computes take ${((totW / totF) * 100).toFixed(1)}% of frame ms (meter tree)`);
// Charge-backs by memo kind (F unit)
const ch = {};
for (const x of LA) for (const [k, v] of Object.entries(x.ch ?? {})) ch[k] = (ch[k] ?? 0) + v;
const totRF = LA.reduce((a, x) => a + u(x, 2), 0);
console.log(`- charge-backs as a share of F's total: ${Object.entries(ch).map(([k, v]) => `${k} ${((v / totRF) * 100).toFixed(1)}%`).join(', ')}`);

// ------------------------------------------------------------------------------------------------ the cap
const acct = ACCT[arg('--acct', 'F')];
const acctName = arg('--acct', 'F');
const uv = LA.map(x => u(x, acct));
const p99 = qt(uv, 0.99);
const two = x => {
  const e = Math.floor(Math.log10(x)) - 1;
  return Math.ceil(x / 10 ** e) * 10 ** e;
};
let cap = Number(arg('--cap', 0)) || two(p99);
const over = c => LA.filter(x => u(x, acct) > c);
let note = '';
if (over(cap).length / LA.length > 0.02) {
  while (over(cap).length / LA.length > 0.02) cap = two(cap * 1.01);
  note = ' (moved up: p99 touched more than 2%)';
}
/** ms of the decision done when the meter crossed `c` (the first crossing point at or above c on the grid). */
const crossMs = (x, c) => {
  const cr = x.cross?.[acct] ?? [];
  const gi = GRID.findIndex(g => g >= c);
  for (let i = 0; i < cr.length; i += 2) if (cr[i] >= gi) return cr[i + 1];
  return null;
};
const totMs = ms.reduce((a, b) => a + b, 0);
console.log(`\n## The cap (${acctName}): p99 ${f0(p99)}, cap ${cap.toLocaleString('en-US')}${note}`);
for (const c of [cap / 2, cap, cap * 2, cap * 5].map(two)) {
  const o = over(c);
  // ms past the crossing (meter tree's share of the decision, applied to ctl ms)
  const past = o.reduce((a, x) => {
    const t = crossMs(x, c);
    return a + (t === null ? 0 : Math.max(0, x.ms * (1 - t / x.mms)));
  }, 0);
  console.log(`- cap ${c.toLocaleString('en-US')}: touches ${o.length} look-ahead decisions (${((o.length / LA.length) * 100).toFixed(2)}%; ${((o.length / D.length) * 100).toFixed(2)}% of all); look-ahead ms past the cap ${((past / totMs) * 100).toFixed(1)}%; ms of the decisions touched ${((o.reduce((a, x) => a + x.ms, 0) / totMs) * 100).toFixed(1)}%`);
}
// Concentration
const hit = over(cap);
const byGame = new Map();
for (const x of hit) byGame.set(dealKey(x), (byGame.get(dealKey(x)) ?? 0) + 1);
const games = [...byGame.entries()].sort((a, b) => b[1] - a[1]);
console.log(`- hits by game: ${games.length} games; top 5 ${games.slice(0, 5).map(([k, n]) => `${k} ${n}`).join(', ')} (top 5 = ${((games.slice(0, 5).reduce((a, g) => a + g[1], 0) / Math.max(1, hit.length)) * 100).toFixed(0)}% of hits)`);
const byKind = {};
const laKind = {};
for (const x of LA) laKind[x.kindA] = (laKind[x.kindA] ?? 0) + 1;
for (const x of hit) byKind[x.kindA] = (byKind[x.kindA] ?? 0) + 1;
console.log(`- hits by kind: ${Object.entries(laKind).map(([k, n]) => `${k} ${byKind[k] ?? 0}/${n} (${(((byKind[k] ?? 0) / n) * 100).toFixed(2)}%)`).join(', ')}`);
const byPool = {};
for (const x of hit) byPool[x.pool] = (byPool[x.pool] ?? 0) + 1;
console.log(`- hits by pool: ${Object.entries(byPool).map(([k, n]) => `${k} ${n}`).join(', ')}`);

// ------------------------------------------------------------------------------------------------ ms per unit
const mpu = LA.map(x => x.ms / u(x, acct));
const p50mpu = qt(mpu, 0.5);
console.log(`\n## ms per unit (${acctName}): p50 ${p50mpu.toFixed(3)}, p90 ${qt(mpu, 0.9).toFixed(3)}, p99 ${qt(mpu, 0.99).toFixed(3)}`);

// ------------------------------------------------------------------------------------------------ the slowest decisions
const row = x => {
  const t = crossMs(x, cap);
  const outside = x.ms > 0 ? Math.max(0, 1 - x.fms / x.mms) : 0;
  return `| ${x.pool} ${x.seed} | T${x.T} s${x.step} | ${x.kindA} | ${f0(x.ms)} | ${(outside * 100).toFixed(0)}% | ${f0(u(x, 0))} | ${f0(u(x, 1))} | ${f0(u(x, 2))} | ${((x.ms / u(x, acct)) / p50mpu).toFixed(1)}x | ${t === null ? 'not hit' : `${((t / x.mms) * 100).toFixed(0)}%`} | ${f0(x.sm[acct])} / ${x.smMs} ms | ${x.n} |`;
};
const head = `| deal | decision | kind | ms | outside frame | R | X | F | ms/unit vs p50 | done when cap fires | largest step (${acctName}) | samples |\n|---|---|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|`;
console.log(`\n## The ${TOP} slowest Corp decisions (ctl ms)`);
console.log(head);
for (const x of [...D].filter(x => x.m).sort((a, b) => b.ms - a.ms).slice(0, TOP)) console.log(row(x));
const slowNoFrame = [...D].filter(x => !x.m || !(u(x, 2) > 0)).sort((a, b) => b.ms - a.ms).slice(0, 5);
console.log(`Slowest decisions with no look-ahead: ${slowNoFrame.map(x => `${x.pool} ${x.seed} T${x.T} s${x.step} ${f0(x.ms)} ms`).join('; ')}`);
// Batch 1191
const g1191 = D.filter(x => x.pool === 'batch' && x.seed === 1191 && x.m).sort((a, b) => b.ms - a.ms);
if (g1191.length) {
  const deal = okDeals.find(d => d.pool === 'batch' && d.seed === 1191);
  console.log(`\n## Batch 1191 (game T${deal?.T}, ${deal?.winner}; ctl ${deal?.ctlMin} min): its 5 slowest decisions`);
  console.log(head);
  for (const x of g1191.slice(0, 5)) console.log(row(x));
  const verdict = g1191.slice(0, 5).filter(x => u(x, acct) <= cap || x.ms / u(x, acct) >= 5 * p50mpu);
  console.log(`Item 8's test: ${verdict.length ? `${verdict.length} of the 5 land under the cap or at 5x+ the p50 ms per unit: THE UNIT MISSES ITS COST DRIVER` : 'all 5 are over the cap and under 5x the p50 ms per unit'}`);
}
// Over 5x the cap
const far = LA.filter(x => u(x, acct) > 5 * cap).sort((a, b) => u(b, acct) - u(a, acct));
console.log(`\n## Decisions over 5x the cap (${far.length}): ${far.slice(0, 30).map(x => `${x.pool} ${x.seed} T${x.T} s${x.step} (${f0(u(x, acct))}, ${f0(x.ms)} ms)`).join('; ')}`);

// ------------------------------------------------------------------------------------------------ single steps
const H = {};
for (const h of hists) for (const [k, bins] of Object.entries(h.hist)) for (const [b, n] of Object.entries(bins)) (H[k] ??= {})[b] = (H[k]?.[b] ?? 0) + n;
const hq = (bins, p) => {
  const e = Object.entries(bins).map(([b, n]) => [Number(b), n]).sort((a, b) => a[0] - b[0]);
  const tot = e.reduce((a, x) => a + x[1], 0);
  let s = 0;
  for (const [b, n] of e) if ((s += n) >= p * tot) return b === -99 ? 0 : 2 ** ((b + 1) / 4);
  return NaN;
};
const steps = LA.reduce((a, x) => a + x.steps, 0);
const big = [...LA].sort((a, b) => b.sm[acct] - a.sm[acct])[0];
const slowStep = [...LA].sort((a, b) => b.sMs - a.sMs)[0];
console.log(`\n## Single reply steps (${steps.toLocaleString('en-US')} in look-ahead frames)`);
console.log(`- meter a step (${acctName}): p99 under ${f0(hq(H[acctName] ?? {}, 0.99))}, p99.9 under ${f0(hq(H[acctName] ?? {}, 0.999))}; max ${f0(big.sm[acct])} (${big.pool} ${big.seed} T${big.T} s${big.step}, that step ${big.smMs} ms)`);
console.log(`- ms a step (meter tree): p99 under ${f0(hq(H.ms ?? {}, 0.99) / 1000)}, p99.9 under ${f0(hq(H.ms ?? {}, 0.999) / 1000)}; max ${slowStep.sMs} ms (${slowStep.pool} ${slowStep.seed} T${slowStep.T} s${slowStep.step})`);
const overStep = LA.filter(x => x.sm[acct] > cap);
console.log(`- steps over the cap on their own: ${overStep.length} decisions${overStep.length ? `: ${overStep.slice(0, 10).map(x => `${x.pool} ${x.seed} T${x.T} s${x.step} ${f0(x.sm[acct])}`).join('; ')}` : ''}`);
