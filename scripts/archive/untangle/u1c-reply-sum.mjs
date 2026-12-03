// Untangle U1c: sums scripts/archive/untangle/u1c-reply.ts's shard outputs (commit 1's gate (i) to (iii) and bar 1(b); the bars
// in netrunner-ai/untangle/u1c/bars.md). Usage: node scripts/archive/untangle/u1c-reply-sum.mjs <dir or files...> [--skip NAME=pool:seed:turn,...]...
// The deal is the unit of every SE. Each --skip names a set of turns left out of the time tails (U0's F143 list: the
// reply's walk with no node bound; F144: Muse's install prompt), reported with all boards and then without each set in turn
// (cumulative), so a tail that grows only on those boards shows.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const skipSets = [];
const inputs = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] !== '--skip') inputs.push(args[i]);
  else {
    const [name, list] = args[++i].split('=');
    skipSets.push({ name, keys: new Set(list.split(',')) });
  }
}
const turnKey = b => `${b.pool}:${b.seed}:${b.turn}`;
const files = inputs.flatMap(p => (statSync(p).isDirectory() ? readdirSync(p, { recursive: true }).filter(f => /\.(txt|log|jsonl|out)$/.test(f)).map(f => join(p, f)) : [p]));
const rows = [];
for (const f of files)
  for (const l of readFileSync(f, 'utf8').split('\n')) {
    const i = l.indexOf('{"kind"');
    if (i < 0) continue;
    try {
      rows.push(JSON.parse(l.slice(i)));
    } catch {}
  }
const boards = rows.filter(r => r.kind === 'board');
const by = k => rows.filter(r => r.kind === k);
const ARMS = ['B', 'ctl', 'C', 'Ct'];
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(2) : '-');
const mean = xs => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
/** Mean of per-deal sums' difference, its SE by deal (paired). */
function paired(f) {
  const deals = new Map();
  for (const b of boards) {
    const k = `${b.pool}:${b.seed}`;
    const v = f(b);
    if (v === undefined) continue;
    deals.set(k, (deals.get(k) ?? 0) + v);
  }
  const xs = [...deals.values()];
  const m = mean(xs);
  const sd = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1));
  return { n: xs.length, sum: xs.reduce((a, b) => a + b, 0), m, se: sd / Math.sqrt(xs.length || 1) };
}
const q = (xs, p) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

console.log(`shards started ${by('start').length}, ended ${by('end').length}, deals ${by('deal').length}, cut ${by('cut').length}, errors ${by('error').length}, fatal ${by('fatal').length}`);
for (const e of by('error').slice(0, 5)) console.log('  error', e.pool, e.seed, e.error.slice(0, 200));
console.log(`boards ${boards.length} (batch ${boards.filter(b => b.pool === 'batch').length}, nrdb ${boards.filter(b => b.pool === 'nrdb').length})`);
console.log(`harness: copy faithful (B = the game) ${boards.filter(b => b.copyOk).length}/${boards.length}; ctl = B ${boards.filter(b => b.ctl.pick === b.B.pick).length}/${boards.length}; Ct = C ${boards.filter(b => b.Ct.pick === b.C.pick).length}/${boards.length}`);

// Gate (i): the one-Runner twin
const twins = by('twin');
const tAsked = boards.reduce((n, b) => n + (b.Ct.twinAsked ?? 0), 0);
const tDiffs = boards.reduce((n, b) => n + (b.Ct.twinDiffs ?? 0), 0);
console.log(`\nGATE (i) one Runner: reply-sample decisions checked ${tAsked}, the twin (planner-off deciding Runner) differs on ${tDiffs}  ${tDiffs === 0 ? 'PASS' : 'FAIL'}`);
const kinds = {};
for (const t of twins) kinds[t.kind] = (kinds[t.kind] ?? 0) + 1;
if (twins.length) console.log('  differing kinds (first 3 a board printed):', JSON.stringify(kinds));
for (const t of twins.slice(0, 5)) console.log('  ', t.pool, t.seed, t.step, t.kind, JSON.stringify(t.reply).slice(0, 120), '|', JSON.stringify(t.deciding).slice(0, 120));

// Gate (ii): faults
console.log('\nGATE (ii) faults, per arm (sums over boards):');
console.log('  arm   asks errors swallowed samples capped(loops)  runAction/sample  inRunAsks/sample refused/sample gaps/sample deep/sample  refused/ask gaps/ask');
for (const a of ARMS) {
  const s = k => boards.reduce((n, b) => n + (b[a][k] ?? 0), 0);
  const smp = s('samples');
  const errs = boards.filter(b => b[a].error).length;
  console.log(`  ${a.padEnd(4)} ${String(boards.length).padStart(5)} ${String(errs).padStart(6)} ${String(s('swallowed')).padStart(9)} ${String(smp).padStart(7)} ${String(s('capped')).padStart(6)}        ${(s('runAction') / smp).toFixed(3).padStart(8)}          ${(s('asked') / smp).toFixed(3).padStart(8)}      ${(s('refused') / smp).toFixed(3)}        ${(s('gaps') / smp).toFixed(3)}      ${(s('deep') / smp).toFixed(3)}     ${pct(s('refused'), s('asked'))}%  ${pct(s('gaps'), s('asked'))}%`);
}
/** Per deal, C's rate (num / den over the deal's boards) minus B's; deals where either den is 0 are left out. */
function rateDiff(num, den) {
  const deals = new Map();
  for (const b of boards) {
    const d = deals.get(`${b.pool}:${b.seed}`) ?? { cn: 0, cd: 0, bn: 0, bd: 0 };
    d.cn += b.C[num] ?? 0;
    d.cd += b.C[den] ?? 0;
    d.bn += b.B[num] ?? 0;
    d.bd += b.B[den] ?? 0;
    deals.set(`${b.pool}:${b.seed}`, d);
  }
  const xs = [...deals.values()].filter(d => d.cd && d.bd).map(d => d.cn / d.cd - d.bn / d.bd);
  const m = mean(xs);
  const se = Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / Math.max(1, xs.length - 1)) / Math.sqrt(xs.length || 1);
  return { n: xs.length, m, se, up: m - 2 * se > 0 };
}
console.log('  the (ii) reading (bars.md): C - B per deal, "up" = above 0 at 2 SE');
for (const [num, den, gate] of [['runAction', 'samples', true], ['capped', 'samples', true], ['refused', 'asked', 'named'], ['gaps', 'asked', 'named'], ['refused', 'samples', false], ['gaps', 'samples', false], ['asked', 'samples', false]]) {
  const r = rateDiff(num, den);
  console.log(`    ${`${num}/${den}`.padEnd(18)} ${r.m.toFixed(4)} ± ${r.se.toFixed(4)} (${r.n} deals)  ${gate === 'named' ? (r.up ? 'UP: name the class' : 'not up') : gate ? (r.up ? 'UP: FAIL' : 'not up: PASS') : 'reported'}`);
}
const cErr = boards.filter(b => b.C.error).length + boards.reduce((n, b) => n + (b.C.swallowed ?? 0), 0);
console.log(`    C errors + swallowed ${cErr}  ${cErr === 0 ? 'PASS' : 'FAIL'}`);
for (const k of ['runAction', 'refused', 'gaps', 'capped']) {
  const p = paired(b => (b.C[k] ?? 0) - (b.B[k] ?? 0));
  const ps = paired(b => b.C.samples - b.B.samples);
  console.log(`  C - B ${k}: per deal ${p.m.toFixed(3)} ± ${p.se.toFixed(3)} (sum ${p.sum}; samples C - B ${ps.sum})`);
}

// Gate (iii): time per kind, with tails, against ctl in the same run
for (let cut = 0; cut <= skipSets.length; cut++) {
  const out = skipSets.slice(0, cut);
  const keep = b => !out.some(o => o.keys.has(turnKey(b)));
  const ms = (a, kind) => boards.filter(b => (!kind || b.agenda === kind) && keep(b) && b[a].samples > 0).map(b => b[a].ms);
  const left = boards.filter(b => !keep(b)).length;
  console.log(`\nGATE (iii) time, Corp main decisions with a reply sample${cut ? ` (without ${out.map(o => o.name).join(' and ')}: ${left} boards left out)` : ''}: ms p50 / p99 / max / sum, and C / ctl`);
  for (const kind of [null, 'installed', 'hq', 'neither']) {
    const line = ARMS.map(a => {
      const xs = ms(a, kind);
      return `${a} ${q(xs, 0.5)}/${q(xs, 0.99)}/${Math.max(0, ...xs)}/${Math.round(xs.reduce((x, y) => x + y, 0) / 1000)}s`;
    }).join('  ');
    const c = ms('C', kind).reduce((x, y) => x + y, 0);
    const k = ms('ctl', kind).reduce((x, y) => x + y, 0);
    const b = ms('B', kind).reduce((x, y) => x + y, 0);
    console.log(`  ${(kind ?? 'all').padEnd(9)} n ${ms('C', kind).length}  ${line}  C/ctl ${(c / k).toFixed(3)}  B/ctl ${(b / k).toFixed(3)}`);
  }
  const top = boards.filter(keep).sort((x, y) => y.C.ms - x.C.ms).slice(0, 8);
  console.log('  slowest C asks:', top.map(b => `${turnKey(b)} step ${b.step} C ${b.C.ms} ctl ${b.ctl.ms}`).join(', '));
}

// Bar 1(b): the Corp-side trace
const moved = boards.filter(b => b.moved);
const withS = boards.filter(b => b.B.samples > 0);
console.log(`\nBAR 1(b) Corp picks moved (C against B): ${moved.length}/${boards.length} boards (${pct(moved.length, boards.length)}%), ${moved.filter(b => b.B.samples > 0).length}/${withS.length} of those with a reply (${pct(moved.filter(b => b.B.samples > 0).length, withS.length)}%)`);
const lf = paired(b => (b.cont && !b.cont.error ? b.cont.C.leaf - b.cont.B.leaf : undefined));
const rs = paired(b => (b.cont?.full && !b.cont.error ? b.cont.C.result - b.cont.B.result : undefined));
const nFull = moved.filter(b => b.cont?.full && !b.cont.error).length;
console.log(`  leaf (C's pick - B's, Corp's evaluate at the Runner's next turn end): mean per deal ${lf.m.toFixed(3)} ± ${lf.se.toFixed(3)} (${lf.n} deals, sum ${lf.sum.toFixed(1)})`);
console.log(`  result to the game's end (Corp win 1): ${nFull} games played both ways, C - B per deal ${rs.m.toFixed(3)} ± ${rs.se.toFixed(3)} (sum ${rs.sum}); gate: not worse at 2 SE: ${rs.m + 2 * rs.se >= 0 ? 'PASS' : 'FAIL'}`);
console.log(`  continuation errors ${moved.filter(b => b.cont?.error).length}`);
