// Untangle U-M step 0 (brief netrunner-ai/untangle/briefs/u-mirror-count.md rev 0): umirror-count.ts's lines read by the
// brief's bars. The deal is the unit of every SE (a deal's decisions are one game's, so they are summed per deal first).
//   node scripts/archive/untangle/umirror-sum.mjs <dir of shard .txt files> [--json <file>]
// Bars (written in the brief before the run): harness 0 errors, control 0 differences (and the gate's audit 0, the copy
// check 0); quiet under 1 changed decision per 20 games in both pools, loud 1 per 20 or more in either; time: an arm
// adding over 3% of corp:main time says so.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const files = [];
const walk = d => {
  for (const e of readdirSync(d, { withFileTypes: true })) {
    if (e.isDirectory()) walk(join(d, e.name));
    else if (e.name.endsWith('.txt')) files.push(join(d, e.name));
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
const D = deals.filter(d => !seen.has(`${d.pool}:${d.seed}`) && seen.add(`${d.pool}:${d.seed}`));
const pools = [...new Set(D.map(d => d.pool))].sort();
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
const late = D.filter(d => d.late).length;
console.log(`pieces done ${done} (max rss ${maxRss} MB), deals ${D.length} (${pools.map(p => `${p} ${D.filter(d => d.pool === p).length}`).join(', ')}; ${deals.length - D.length} repeats), errors ${errors.length}, cut ${cuts.length}, late ${late}`);
for (const e of errors.slice(0, 5)) console.log(`  error ${e.pool} ${e.seed}: ${e.error.split('\n')[0]}`);

// ---------------------------------------------------------------- harness bars
const swArm = {};
for (const d of D) for (const [k, v] of Object.entries(d.swallowed ?? {})) swArm[k] = (swArm[k] ?? 0) + v;
const gate = {};
for (const d of D) for (const [n, a] of Object.entries(d.arms)) gate[n] = (gate[n] ?? 0) + a.gateFail;
const gateN = sum(Object.values(gate), x => x);
const audits = sum(D, d => d.audits);
console.log(
  `HARNESS: errors ${errors.length}; control differences ${sum(D, d => d.ctlDiff)}; copy differences (Bp against the game's own answer) ${sum(D, d => d.copyDiff)}; gate failures ${gateN} on ${audits} audit decisions${gateN ? ` (${Object.entries(gate).filter(([, v]) => v).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}; swallowed throws: playing tree ${sum(D, d => d.swallowedSrc ?? 0)}, asked trees ${Object.keys(swArm).length ? Object.entries(swArm).map(([k, v]) => `${k} ${v}`).join(', ') : 'none'}`,
);
for (const d of D.filter(d => d.firstDiff).slice(0, 5)) console.log(`  ${d.pool} ${d.seed}: ${JSON.stringify(d.firstDiff).slice(0, 400)}`);
for (const d of D.filter(d => d.swallowedFirst).slice(0, 5)) console.log(`  swallowed ${d.pool} ${d.seed}: ${d.swallowedFirst}`);

// ---------------------------------------------------------------- decisions and time
const kinds = ['main', 'prompt', 'other', 'rez'];
for (const p of pools) {
  const P = D.filter(d => d.pool === p);
  const path = {};
  for (const d of P) for (const [k, v] of Object.entries(d.path)) path[k] = (path[k] ?? 0) + v;
  console.log(
    `${p}: ${P.length} games; Corp decisions a game ${kinds.map(k => `${k} ${(sum(P, d => d.dec[k].n) / P.length).toFixed(1)}`).join(', ')}; main by path ${Object.entries(path).map(([k, v]) => `${k} ${(v / P.length).toFixed(1)}`).join(', ')}; ctl corp:main ${(sum(P, d => d.dec.main.ctlMs) / P.length / 1000).toFixed(1)} s a game (Bp ${(sum(P, d => d.dec.main.bpMs) / P.length / 1000).toFixed(1)} s)`,
  );
}

/** Mean of x per deal with its SE over deals. */
function perGame(xs) {
  const n = xs.length;
  const m = sum(xs, x => x) / n;
  const v = n > 1 ? sum(xs, x => (x - m) ** 2) / (n - 1) / n : NaN;
  return { m, se: Math.sqrt(v), n };
}
const changedOf = (a, pred = () => true) => sum(Object.entries(a.changed), ([k, v]) => (pred(k) ? v : 0));
const fmt = (x, d = 3) => `${x.m.toFixed(d)} ± ${x.se.toFixed(d)}`;
const rows = [];
console.log('\nPER ARM: changed Corp decisions a game (mean ± SE by deal), per pool; fires a game; share of look-ahead decisions changed; time against ctl on the same boards, as % of the pool\'s ctl corp:main time; verdict (quiet < 0.05 a game in both pools, loud >= 0.05 in either)');
for (const n of arms) {
  const r = { arm: n, pools: {} };
  for (const p of pools) {
    const P = D.filter(d => d.pool === p);
    const ch = perGame(P.map(d => changedOf(d.arms[n])));
    const fires = sum(P, d => d.arms[n].fired) / P.length;
    const ran = sum(P, d => d.path.ran ?? 0);
    const chRan = sum(P, d => d.arms[n].changed['main:ran'] ?? 0);
    const byKind = {};
    for (const d of P) for (const [k, v] of Object.entries(d.arms[n].changed)) byKind[k] = (byKind[k] ?? 0) + v;
    const mainCtl = sum(P, d => d.dec.main.ctlMs);
    // The arm's extra ms on the decisions it was asked (unasked decisions run the same code: 0), against the pool's corp:main
    const extra = perGame(P.map(d => d.arms[n].armMs - d.arms[n].ctlMs));
    r.pools[p] = { games: P.length, changed: ch, fires, lookahead: ran ? chRan / ran : 0, chRan, ran, byKind, timePct: (extra.m * P.length) / mainCtl, timeSe: (extra.se * P.length) / mainCtl, asked: sum(P, d => d.arms[n].asked) };
  }
  const loud = pools.some(p => r.pools[p].changed.m >= 0.05);
  r.verdict = loud ? 'loud' : 'quiet';
  r.slow = pools.some(p => r.pools[p].timePct > 0.03);
  rows.push(r);
  console.log(
    `${n.padEnd(4)} ${r.verdict.padEnd(5)} ${pools
      .map(p => {
        const x = r.pools[p];
        return `${p}: ${fmt(x.changed)} a game (${Object.entries(x.byKind).map(([k, v]) => `${k} ${v}`).join(' ') || 'none'}), fires ${x.fires.toFixed(2)}, look-ahead ${(x.lookahead * 100).toFixed(2)}% (${x.chRan}/${x.ran}), time ${(x.timePct * 100).toFixed(2)}% ± ${(x.timeSe * 100).toFixed(2)}`;
      })
      .join(' | ')}${r.slow ? '  OVER 3% TIME' : ''}`,
  );
}
console.log('\nEXAMPLES (deal, turn, step: Bp pick -> arm pick), up to 3 an arm:');
for (const n of arms) {
  const ex = D.flatMap(d => d.arms[n].ex.map(e => ({ pool: d.pool, seed: d.seed, ...e }))).slice(0, 3);
  for (const e of ex) console.log(`  ${n} ${e.pool} ${e.seed} T${e.T} step ${e.step} ${e.kind}: ${e.bp} -> ${e.arm}`);
}
const loud = rows.filter(r => r.verdict === 'loud').map(r => r.arm);
console.log(`\nLOUD (${loud.length}): ${loud.join(' ') || 'none'}\nQUIET (${rows.length - loud.length}): ${rows.filter(r => r.verdict === 'quiet').map(r => r.arm).join(' ')}`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ deals: D.length, errors: errors.length, cuts: cuts.length, rows }, null, 1));
