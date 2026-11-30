// Untangle U0: u-arms.ts's lines read by plan 3.4's measures (with R2.1). The deal is the unit of every SE (a deal's boards
// are one game's, so they are summed per deal first).
//   node scripts/untangle/u-arms-sum.mjs <dir of shard .txt files> [--classes 8]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const opt = (k, d) => (process.argv.includes(k) ? Number(process.argv[process.argv.indexOf(k) + 1]) : d);
const CLASSES = opt('--classes', 8);
const deals = [];
const errors = [];
const cuts = [];
let done = 0;
let arms = [];
let base = 'Bp';
let cont = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'start') ({ arms, base, cont } = x);
    else if (x.kind === 'deal') deals.push(x);
    else if (x.kind === 'error') errors.push(x);
    else if (x.kind === 'cut') cuts.push(x);
    else if (x.kind === 'done') done++;
  }
}
const seen = new Set();
const D = deals.filter(d => !seen.has(`${d.pool}:${d.seed}`) && seen.add(`${d.pool}:${d.seed}`));
console.log(`shards done ${done}, deals ${D.length} (${deals.length - D.length} repeats), errors ${errors.length}, cut ${cuts.length} (late ${D.filter(d => d.late).length}); arms ${arms.join(' ')}; base ${base}; continuations ${cont.join(' ')}`);
for (const e of errors.slice(0, 5)) console.log(`  error ${e.pool} ${e.seed}: ${e.error.split('\n')[0]}`);
{
  const by = {};
  for (const d of D) for (const [k, v] of Object.entries(d.swallowed ?? {})) by[k] = (by[k] ?? 0) + v;
  const counted = D.filter(d => d.swallowed !== undefined).length;
  console.log(`swallowed throws (AI catches and the deal tripwire; counted on ${counted} of ${D.length} deals): playing tree ${D.reduce((a, d) => a + (d.swallowedSrc ?? 0), 0)}; per arm ${Object.keys(by).length ? Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ') : 'none'}`);
  for (const d of D.filter(d => d.swallowedFirst).slice(0, 5)) console.log(`  swallowed ${d.pool} ${d.seed}: ${d.swallowedFirst}`);
}

const pick = (b, n) => (b.picks[n] === undefined ? undefined : b.picks[n] === '=' ? b.base : b.picks[n]);
function ratio(rows) {
  const X = rows.reduce((a, r) => a + r.x, 0), N = rows.reduce((a, r) => a + r.n, 0);
  if (!N) return { m: NaN, se: NaN, N };
  const m = X / N, k = rows.length;
  const v = k > 1 ? (rows.reduce((a, r) => a + (r.x - m * r.n) ** 2, 0) / (k - 1)) * k / N ** 2 : NaN;
  return { m, se: Math.sqrt(v), N };
}
const show = ({ m, se, N }, scale = 100, unit = '%', d = 2) => `${(m * scale).toFixed(d)}${unit} ± ${(se * scale).toFixed(d)} (n ${N}${se ? `, ${(m / se).toFixed(1)} SE` : ''})`;
const typeOf = k => {
  const t = /"type":"([A-Z_]+)"/.exec(k ?? '')?.[1] ?? String(k).slice(0, 30);
  if (t !== 'INSTALL_CARD') return t;
  return `INSTALL${/"asNewRemote":true/.test(k) ? '(new)' : (/"targetServerId":"([a-z]+)/.exec(k)?.[1] ? `(${/"targetServerId":"([a-z]+)/.exec(k)[1]})` : '')}`;
};

for (const pool of ['all', ...new Set(D.map(d => d.pool))]) {
  const ds = pool === 'all' ? D : D.filter(d => d.pool === pool);
  const boards = ds.flatMap(d => d.boards);
  const full = b => !b.heavy && arms.every(n => b.picks[n] !== undefined);
  console.log(`\n## ${pool}: ${ds.length} deals, ${boards.length} Corp decisions asked (${boards.filter(b => b.heavy).length} heavy, asked of Bp only; ${boards.filter(b => !full(b) && !b.heavy).length} cut short)`);
  console.log(`  bar: copy faithful (Bp asked = played) ${boards.filter(b => b.played === 'same').length}, differs ${boards.filter(b => b.played === 'differs').length}`);
  if (arms.includes('ctl')) console.log(`  bar: ctl against Bp ${boards.filter(b => b.picks.ctl !== undefined && pick(b, 'ctl') !== pick(b, 'Bp')).length} differences of ${boards.filter(b => b.picks.ctl !== undefined).length}`);
  const fb = d => d.boards.filter(full);
  // Measure 4: ms per decision, each arm against the control (ctl if asked, else the base), per deal: (sum arm - sum control) / sum control
  const ctl = arms.includes('ctl') ? 'ctl' : base;
  console.log(`  measure 4, ms per decision (mean; against ${ctl}, SE by deal):`);
  for (const n of arms) {
    const r = ratio(ds.map(d => ({ x: fb(d).reduce((a, b) => a + b.ms[n] - b.ms[ctl], 0), n: fb(d).reduce((a, b) => a + b.ms[ctl], 0) })));
    const mean = fb({ boards }).reduce((a, b) => a + b.ms[n], 0) / Math.max(1, fb({ boards }).length);
    console.log(`    ${n.padEnd(8)} ${mean.toFixed(1)} ms  ${n === ctl ? '' : show(r, 100, '%', 1)}`);
  }
  // Measure 2: picks moved from the base, and measure 1: each arm against its salted twin
  console.log(`  measure 2, picks differing from ${base} (share of boards, SE by deal):`);
  for (const n of arms.filter(n => n !== base)) console.log(`    ${n.padEnd(8)} ${show(ratio(ds.map(d => ({ x: fb(d).filter(b => pick(b, n) !== pick(b, base)).length, n: fb(d).length }))))}`);
  console.log('  measure 1, pick stability: an arm against its salted twin (share of boards that differ), by decision kind:');
  for (const n of arms.filter(n => arms.includes(`${n}s`))) {
    const s = `${n}s`;
    const by = k => ratio(ds.map(d => { const bs = fb(d).filter(b => k === 'all' || b.kindA === k); return { x: bs.filter(b => pick(b, n) !== pick(b, s)).length, n: bs.length }; }));
    console.log(`    ${n.padEnd(4)} vs ${s.padEnd(5)} all ${show(by('all'))}; installed ${show(by('installed'))}; hq ${show(by('hq'))}; neither ${show(by('neither'))}`);
  }
  // Paired differences in stability: arm minus base's (same boards)
  if (arms.includes(`${base}s`))
    for (const n of arms.filter(n => n !== base && arms.includes(`${n}s`))) {
      const r = ratio(ds.map(d => ({ x: fb(d).reduce((a, b) => a + (pick(b, n) !== pick(b, `${n}s`)) - (pick(b, base) !== pick(b, `${base}s`)), 0), n: fb(d).length })));
      console.log(`    ${n} instability minus ${base}'s: ${show(r)}`);
    }
  // Classes of the moved picks
  for (const n of arms.filter(n => n !== base && !n.endsWith('s') && n !== 'ctl')) {
    const moved = boards.filter(b => full(b) && pick(b, n) !== pick(b, base));
    if (!moved.length) continue;
    const cls = {};
    for (const b of moved) {
      const k = `${b.kindA}: ${typeOf(pick(b, base))} -> ${typeOf(pick(b, n))}`;
      cls[k] = (cls[k] ?? 0) + 1;
    }
    console.log(`  ${n}: ${moved.length} moved; classes ${Object.entries(cls).sort((a, b) => b[1] - a[1]).slice(0, CLASSES).map(([k, v]) => `${k} ${v}`).join('; ')}`);
  }
  // Measure 3: paired continuations, arm minus base, where they differ
  console.log(`  measure 3, paired continuations (arm's pick minus ${base}'s; leaf at the end of the Runner's next turn, Corp's view; result: Corp wins):`);
  for (const n of cont) {
    const k = `cont_${n}`;
    const leaf = ratio(ds.map(d => { const bs = d.boards.filter(b => b[k]); return { x: bs.reduce((a, b) => a + b[k].arm.leaf - b[k].base.leaf, 0), n: bs.length }; }));
    const res = ratio(ds.map(d => { const bs = d.boards.filter(b => b[k]?.arm.result !== undefined); return { x: bs.reduce((a, b) => a + b[k].arm.result - b[k].base.result, 0), n: bs.length }; }));
    // the leaf with the +-1000 game ends capped at +-100 (one game end otherwise decides the mean)
    const cap = v => Math.max(-100, Math.min(100, v));
    const leafCap = ratio(ds.map(d => { const bs = d.boards.filter(b => b[k]); return { x: bs.reduce((a, b) => a + cap(b[k].arm.leaf) - cap(b[k].base.leaf), 0), n: bs.length }; }));
    console.log(`    ${n.padEnd(8)} leaf ${show(leaf, 1, '', 2)}; capped ±100 ${show(leafCap, 1, '', 2)}; result ${show(res)}`);
  }
  if (arms.includes('F138')) {
    const fired = boards.filter(b => b.fires?.F138 > 0);
    console.log(`  F138: boards where a reply sample redealt drawn cards ${fired.length} of ${boards.filter(b => b.fires).length}; pick changed there ${fired.filter(b => pick(b, 'F138') !== pick(b, base)).length} (${show(ratio(ds.map(d => { const bs = d.boards.filter(b => b.fires?.F138 > 0); return { x: bs.filter(b => pick(b, 'F138') !== pick(b, base)).length, n: bs.length }; })))}); against Bp's salted noise on the same boards ${arms.includes('Bs') ? fired.filter(b => pick(b, 'Bs') !== pick(b, 'Bp')).length : '-'}`);
  }
}
