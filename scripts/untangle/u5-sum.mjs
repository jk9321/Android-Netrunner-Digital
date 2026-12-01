// Untangle U5 step 0b (brief netrunner-ai/untangle/briefs/u5-shared-pools-count.md rev 0): u5-count.ts's lines read by
// the brief's reading rule. The deal (a human file counts as one) is the unit of every SE.
//   node scripts/untangle/u5-sum.mjs <dir of shard .txt files> [--json <file>]
// Bars (written in untangle/u5/step0-report.md before the run): harness 0 errors, ctl = Bp on every audited board, the
// copy check 0, the gate 0 (a quiet arm picks as Bp). Reading rule: an arm under 0.5 moved picks per 100 decisions on
// every decision kind is a correctness move (lockstep only); over it, its own commit and strength arm; an arm whose
// continuations read worse than Bp's by 2 SE is traced first.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const files = [];
const walk = d => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(d, e.name));
    else if (e.name.endsWith('.txt') || e.name.endsWith('.jsonl')) files.push(join(d, e.name));
  }
};
walk(dir);
const deals = [];
const errors = [];
const cuts = [];
let done = 0;
let arms = [];
let maxRss = 0;
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'start') arms = x.arms;
    else if (x.kind === 'deal') deals.push(x);
    else if (x.kind === 'error') errors.push(x);
    else if (x.kind === 'cut') cuts.push(x);
    else if (x.kind === 'done') (done++, (maxRss = Math.max(maxRss, x.rss)));
  }
const seen = new Set();
const D = deals.filter(d => !seen.has(`${d.pool}:${d.seed}:${d.file ?? ''}`) && seen.add(`${d.pool}:${d.seed}:${d.file ?? ''}`));
const pools = [...new Set(D.map(d => d.pool))].sort();
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
const KINDS = ['cMain', 'cPrompt', 'cRez', 'cOther', 'rMain', 'rRun', 'rPrompt', 'rOff'];
const r = (x, k = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** k) / 10 ** k : null);
const meanSe = xs => {
  if (!xs.length) return { n: 0, mean: null, se: null };
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const v = xs.length > 1 ? xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1) : 0;
  return { n: xs.length, mean: m, se: Math.sqrt(v / xs.length) };
};
const clamp = (x, c) => Math.max(-c, Math.min(c, x));

function read(ds) {
  const dec = Object.fromEntries(KINDS.map(k => [k, sum(ds, d => d.dec[k]?.n ?? 0)]));
  const bpMs = Object.fromEntries(KINDS.map(k => [k, sum(ds, d => d.dec[k]?.bpMs ?? 0)]));
  const out = { deals: ds.length, dec, bpMsPerDec: Object.fromEntries(KINDS.map(k => [k, dec[k] ? r(bpMs[k] / dec[k], 0) : null])), arms: {} };
  for (const a of arms) {
    const st = ds.map(d => d.sites[a]).filter(Boolean);
    const calls = sum(st, s => s.calls);
    const hist = new Array(101).fill(0);
    for (const s of st) s.hist.forEach((n, i) => (hist[i] += n));
    // p90 of |d| over every call: the upper edge of the bin where the running share reaches 0.9
    let acc = 0;
    let p90 = null;
    for (let i = 0; i < hist.length && calls; i++) {
      acc += hist[i];
      if (acc >= 0.9 * calls) {
        p90 = i === 0 ? (sum(st, s => s.nDiff) <= 0.1 * calls ? 0 : 0.01) : (i + 1) / 100;
        break;
      }
    }
    const A = ds.map(d => d.arms[a]).filter(Boolean);
    const moved = {};
    for (const k of KINDS) {
      const top = sum(A, x => x.moved[`${k}:top`] ?? 0);
      const la = sum(A, x => x.moved[`${k}:la`] ?? 0);
      const fired = sum(A, x => x.fired[k] ?? 0);
      if (dec[k]) moved[k] = { per100: r((100 * (top + la)) / dec[k]), top, la, fired, firedPer100: r((100 * fired) / dec[k], 1) };
    }
    const per100Max = Math.max(0, ...Object.values(moved).map(m => m.per100 ?? 0));
    // Continuations: per deal, the mean of arm - base over its moved picks (a game end 1000); also with game ends at 100
    const contDeals = A.filter(x => x.cont.length);
    const cont = meanSe(contDeals.map(x => sum(x.cont, c => c.arm - c.base) / x.cont.length));
    const contC = meanSe(contDeals.map(x => sum(x.cont, c => clamp(c.arm, 100) - clamp(c.base, 100)) / x.cont.length));
    const ends = sum(A, x => x.cont.filter(c => Math.abs(c.arm) >= 1e3 || Math.abs(c.base) >= 1e3).length);
    const contBy = {};
    for (const x of A)
      for (const c of x.cont) {
        const k = `${c.k}:${c.w}`;
        (contBy[k] ??= []).push(c.arm - c.base);
      }
    out.arms[a] = {
      callsPerGame: r(calls / Math.max(1, ds.length), 0),
      topShare: r(sum(st, s => s.top) / Math.max(1, calls), 3),
      diffShare: r(sum(st, s => s.nDiff) / Math.max(1, calls), 3),
      meanAbs: r(sum(st, s => s.sumD) / Math.max(1, calls), 4),
      p90Abs: p90,
      msPerCall: { own: r(sum(st, s => s.ownMs) / Math.max(1, calls), 4), pool: r(sum(st, s => s.poolMs) / Math.max(1, calls), 4) },
      asked: sum(A, x => x.asked),
      armMsOverBp: r(sum(A, x => x.armMs) / Math.max(1, sum(A, x => x.bpMs)), 3),
      gateFail: sum(A, x => x.gateFail),
      moved,
      per100Max: r(per100Max),
      cont: { ...cont, mean: r(cont.mean), se: r(cont.se), clamped: { mean: r(contC.mean), se: r(contC.se) }, picks: sum(A, x => x.cont.length), ends },
      contByKind: Object.fromEntries(Object.entries(contBy).map(([k, xs]) => [k, { n: xs.length, mean: r(xs.reduce((p, q) => p + q, 0) / xs.length) }])),
      rule: per100Max < 0.5 ? 'correctness move (lockstep only)' : 'own commit + strength arm',
      trace: cont.n > 1 && cont.mean + 2 * cont.se < 0 ? 'TRACE: arm reads worse by 2 SE' : '',
      ex: A.flatMap(x => x.ex).slice(0, 3),
    };
  }
  return out;
}

const report = {
  files: files.length,
  done,
  maxRss,
  deals: D.length,
  dupes: deals.length - D.length,
  errors: errors.length,
  firstErrors: errors.slice(0, 3),
  cuts: cuts.length,
  late: D.filter(d => d.late).length,
  ctlDiff: sum(D, d => d.ctlDiff),
  copyDiff: sum(D, d => d.copyDiff),
  audits: sum(D, d => d.audits),
  gateFail: sum(D, d => sum(Object.values(d.arms), a => a.gateFail)),
  swallowed: sum(D, d => sum(Object.values(d.swallowed ?? {}), n => n)),
  firstDiffs: D.flatMap(d => (d.firstDiff ?? []).map(x => ({ pool: d.pool, seed: d.seed, ...x }))).slice(0, 6),
  all: read(D),
  byPool: Object.fromEntries(pools.map(p => [p, read(D.filter(d => d.pool === p))])),
};
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));

// Text summary
const L = [];
L.push(`deals ${report.deals} (dupes ${report.dupes}) errors ${report.errors} cuts ${report.cuts} late ${report.late} | ctl diff ${report.ctlDiff} / ${report.audits} audits | copy diff ${report.copyDiff} | gate ${report.gateFail} | swallowed ${report.swallowed} | maxRss ${maxRss}`);
for (const [name, R] of [['all', report.all], ...Object.entries(report.byPool)]) {
  L.push(`\n== ${name}: ${R.deals} deals; decisions ${KINDS.filter(k => R.dec[k]).map(k => `${k} ${R.dec[k]}`).join(', ')}`);
  for (const a of arms) {
    const x = R.arms[a];
    const mv = KINDS.filter(k => x.moved[k]).map(k => `${k} ${x.moved[k].per100}${x.moved[k].top + x.moved[k].la ? ` (${x.moved[k].top}t/${x.moved[k].la}l)` : ''}`).join(' ');
    L.push(`${a.padEnd(4)} calls/game ${x.callsPerGame} top ${x.topShare} diff ${x.diffShare} |d| mean ${x.meanAbs} p90 ${x.p90Abs} | ms own ${x.msPerCall.own} pool ${x.msPerCall.pool} | moved/100: ${mv} | max ${x.per100Max} -> ${x.rule}`);
    L.push(`     cont ${x.cont.picks} picks, ${x.cont.n} deals: ${x.cont.mean} ± ${x.cont.se} (ends ${x.cont.ends}; ends at 100: ${x.cont.clamped.mean} ± ${x.cont.clamped.se}) ${x.trace} | gate ${x.gateFail} | asked ${x.asked} arm/Bp ms ${x.armMsOverBp}`);
  }
}
console.log(L.join('\n'));
