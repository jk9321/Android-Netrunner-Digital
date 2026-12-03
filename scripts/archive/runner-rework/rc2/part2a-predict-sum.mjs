// R-C2 Part 2a step 1: sums part2a-predict.ts (today's ranking and rev 1's re-pricing on the same boards).
//   - people (by set: r0, new): the mirror (the person did not run, the first row is a run); coverage by the person's
//     kind (the person's move outside the top four), today and under 2a; standard errors per game (a file is a game)
//   - play (self-play, by pool): on boards with an agenda in HQ, the share whose first row is an HQ run, today and 2a;
//     first rows run -> non-run and back; the counts (rows with n > 1, clamps, Window rows left, no-parts rows)
//   node scripts/archive/runner-rework/rc2/part2a-predict-sum.mjs <dir of .txt files>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const rows = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt')))
  for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!l.startsWith('{')) continue;
    try {
      rows.push(JSON.parse(l));
    } catch {}
  }
const P = (...a) => console.log(...a);
const errs = rows.filter(r => r.kind === 'err' || r.kind === 'error');
P(`errors ${errs.length}${errs.length ? ': ' + JSON.stringify(errs.slice(0, 3)) : ''}`);
/** A share and its SE with the game (src) as the unit: ratio estimator over clusters. */
function share(list, num, den = () => true) {
  const by = new Map();
  for (const x of list) {
    if (!den(x)) continue;
    const g = by.get(x.src) ?? { a: 0, b: 0 };
    g.b++;
    if (num(x)) g.a++;
    by.set(x.src, g);
  }
  const gs = [...by.values()];
  const A = gs.reduce((n, g) => n + g.a, 0);
  const B = gs.reduce((n, g) => n + g.b, 0);
  if (!B) return { p: NaN, se: NaN, a: 0, b: 0, games: 0 };
  const p = A / B;
  const k = gs.length;
  const mb = B / k;
  const v = k > 1 ? gs.reduce((n, g) => n + (g.a - p * g.b) ** 2, 0) / (k - 1) / k / mb ** 2 : NaN;
  return { p, se: Math.sqrt(v), a: A, b: B, games: k };
}
/** Paired difference of two indicators per board (2a - today), SE by game. */
function diff(list, f1, fa, den = () => true) {
  const by = new Map();
  for (const x of list) {
    if (!den(x)) continue;
    const g = by.get(x.src) ?? { d: 0, b: 0 };
    g.b++;
    g.d += (fa(x) ? 1 : 0) - (f1(x) ? 1 : 0);
    by.set(x.src, g);
  }
  const gs = [...by.values()];
  const D = gs.reduce((n, g) => n + g.d, 0);
  const B = gs.reduce((n, g) => n + g.b, 0);
  const d = D / B;
  const k = gs.length;
  const mb = B / k;
  const v = k > 1 ? gs.reduce((n, g) => n + (g.d - d * g.b) ** 2, 0) / (k - 1) / k / mb ** 2 : NaN;
  return { d, se: Math.sqrt(v) };
}
const pc = s => (Number.isFinite(s.p) ? `${(100 * s.p).toFixed(1)}% ± ${(100 * s.se).toFixed(1)} (${s.a}/${s.b}, ${s.games} games)` : '-');
const pd = s => `${s.d >= 0 ? '+' : ''}${(100 * s.d).toFixed(1)} ± ${(100 * s.se).toFixed(1)} pts${Number.isFinite(s.se) && s.se > 0 ? ` (${(s.d / s.se).toFixed(1)} SE)` : ''}`;

const people = rows.filter(r => r.kind === 'people');
// A person's first or second run of the turn (part0's C3 split): the order of run moves within (src, T)
const seen = new Map();
for (const x of people.sort((a, b) => (a.src < b.src ? -1 : a.src > b.src ? 1 : a.j - b.j))) {
  if (x.pk !== 'run') continue;
  const k = `${x.src}|${x.T}`;
  const n = (seen.get(k) ?? 0) + 1;
  seen.set(k, n);
  x.runNo = n;
}
for (const set of ['r0', 'new', 'pooled']) {
  const L = people.filter(x => set === 'pooled' ? x.set === 'r0' || x.set === 'new' : x.set === set);
  if (!L.length) continue;
  P(`\n== people, ${set} set: ${L.length} boards, ${new Set(L.map(x => x.src)).size} games`);
  const noRun = x => x.pk !== 'run';
  P(`mirror (no run by the person, first row a run): today ${pc(share(L, x => x.f1 === 'run', noRun))}; 2a ${pc(share(L, x => x.fa === 'run', noRun))}; change ${pd(diff(L, x => x.f1 === 'run', x => x.fa === 'run', noRun))}`);
  const out = k => x => k(x) < 0 || k(x) >= 4;
  for (const [name, den] of [
    ['first runs', x => x.pk === 'run' && x.runNo === 1],
    ['second runs', x => x.pk === 'run' && x.runNo >= 2],
    ['all runs', x => x.pk === 'run'],
    ['card plays', x => ['event', 'eventMoney'].includes(x.pk)],
    ['installs', x => x.pk === 'install'],
    ['credits', x => x.pk === 'credit'],
    ['draws', x => x.pk === 'draw'],
  ]) {
    const a = share(L, out(x => x.r1), den);
    if (!a.b) continue;
    P(`coverage ${name} (outside the top four): today ${pc(a)}; 2a ${pc(share(L, out(x => x.a), den))}; change ${pd(diff(L, out(x => x.r1), out(x => x.a), den))}`);
  }
}
const play = rows.filter(r => r.kind === 'play');
for (const pool of [...new Set(play.map(x => x.pool))]) {
  const L = play.filter(x => x.pool === pool);
  P(`\n== self-play, ${pool}: ${L.length} boards, ${new Set(L.map(x => x.src)).size} games`);
  const ag = x => x.hqAg;
  P(`HQ run first, boards with an agenda in HQ: today ${pc(share(L, x => x.hq1, ag))}; 2a ${pc(share(L, x => x.hqa, ag))}; change ${pd(diff(L, x => x.hq1, x => x.hqa, ag))}`);
  P(`run first, all boards: today ${pc(share(L, x => x.f1 === 'run'))}; 2a ${pc(share(L, x => x.fa === 'run'))}; change ${pd(diff(L, x => x.f1 === 'run', x => x.fa === 'run'))}`);
  const moves = {};
  for (const x of L) if (x.f1 !== x.fa) moves[`${x.f1}->${x.fa}`] = (moves[`${x.f1}->${x.fa}`] ?? 0) + 1;
  P(`first row changed on ${L.filter(x => x.f1 !== x.fa).length} boards (by kind; same-kind changes not shown): ${JSON.stringify(Object.fromEntries(Object.entries(moves).sort((a, b) => b[1] - a[1]).slice(0, 12)))}`);
}
const all = [...people, ...play];
const sum = k => all.reduce((n, x) => n + (x.meta?.[k] ?? 0), 0);
P(`\ncounts over ${all.length} boards: run rows with n > 1 ${sum('n1')}, clamps ${sum('clamps')}, event rows re-priced ${sum('events')}, Window rows left ${sum('window')}, no-parts rows ${sum('noParts')}`);
