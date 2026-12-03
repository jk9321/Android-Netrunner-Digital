// R-C1 W2 bar 12, the four tests (the Runner rework ruling 2026-11-30 03:40Z), from a core-lockstep.ts run with
// TIMES=1 CORP=1 FOLLOW=1 (base and control = the base commit's src, branch = W2), every tree timed on the base game's
// boards:
//   1. think time per game (both sides), branch over control, per pool and in all: within the W2 line (about +8% for B+,
//      plus the bound's 0.5%)
//   2. the Corp's decision p99, branch over control: at most 1.5x
//   3. the slowest Corp decision on the pools, branch over the control's slowest: at most 3x (the deal named)
//   4. no shard within 30 minutes of the 2-hour job limit (the pieces' wall seconds, out/<job>-<i>.time, when the run
//      has them)
// The base tree's numbers are printed beside the control's (the two are the same src: their gap is the clock's noise).
//   node scripts/archive/runner-rework/w2-time-sum.mjs <dir with out/>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.argv[2], 'out');
const NAMES = ['base', 'branch', 'control'];
const pools = {};
const errors = [];
let changed = 0;
const pool = p => (pools[p] ??= { games: 0, total: { base: 0, branch: 0, control: 0 }, corp: { base: [], branch: [], control: [] }, slow: { base: null, branch: null, control: null } });
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.kind === 'error') errors.push(`${o.pool} ${o.src ?? o.seed}: ${String(o.error).slice(0, 160)}`);
    if (o.kind !== 'deal' && o.kind !== 'human') continue;
    const p = pool(o.kind === 'human' ? 'human' : o.pool);
    p.games++;
    changed += (o.changed ?? []).length;
    for (const n of NAMES) {
      const ms = o.ms?.[n];
      if (!ms) continue;
      for (const side of ['corp', 'runner']) for (const t of ms[side] ?? []) p.total[n] += t;
      for (const t of ms.corp ?? []) {
        p.corp[n].push(t);
        if (!p.slow[n] || t > p.slow[n].ms) p.slow[n] = { ms: t, at: o.src ?? o.seed };
      }
    }
  }
}
const q = (xs, f) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(f * s.length))] : 0;
};
const pct = (a, b) => `${b ? ((a / b - 1) * 100).toFixed(1) : '?'}%`;
console.log(`errors ${errors.length}${errors.length ? `: ${errors.slice(0, 3).join(' | ')}` : ''}; changed steps followed ${changed}`);
const all = pool('all');
for (const [name, p] of Object.entries(pools)) {
  if (name === 'all') continue;
  all.games += p.games;
  for (const n of NAMES) {
    all.total[n] += p.total[n];
    all.corp[n].push(...p.corp[n]);
    if (p.slow[n] && (!all.slow[n] || p.slow[n].ms > all.slow[n].ms)) all.slow[n] = { ...p.slow[n], at: `${name} ${p.slow[n].at}` };
  }
}
for (const [name, p] of Object.entries(pools)) {
  const per = n => p.total[n] / Math.max(1, p.games) / 1000;
  const p99 = n => q(p.corp[n], 0.99);
  console.log(`\n${name}: ${p.games} games`);
  console.log(`  1. think time per game: base ${per('base').toFixed(1)} s, control ${per('control').toFixed(1)} s, branch ${per('branch').toFixed(1)} s; branch over control ${pct(p.total.branch, p.total.control)} (base over control ${pct(p.total.base, p.total.control)})`);
  console.log(`  2. Corp p99: base ${p99('base')} ms, control ${p99('control')} ms, branch ${p99('branch')} ms; ${(p99('branch') / Math.max(1, p99('control'))).toFixed(2)}x`);
  console.log(`  3. slowest Corp decision: base ${p.slow.base?.ms} ms (${p.slow.base?.at}), control ${p.slow.control?.ms} ms (${p.slow.control?.at}), branch ${p.slow.branch?.ms} ms (${p.slow.branch?.at}); ${((p.slow.branch?.ms ?? 0) / Math.max(1, p.slow.control?.ms ?? 0)).toFixed(2)}x`);
}
const times = readdirSync(dir).filter(f => f.endsWith('.time'));
if (times.length) {
  // A piece's line: "shard <i>/<n> exit <code> seconds <s>"; a job (out/<job>-<k>.time) runs its pieces from a queue, so
  // its wall is about its pieces' sum over the job's parallel count (4 a runner)
  const secs = times.map(f => ({ f, job: f.split('-')[0], s: Number(/seconds (\d+(?:\.\d+)?)/.exec(readFileSync(join(dir, f), 'utf8'))?.[1]) })).filter(x => Number.isFinite(x.s)).sort((a, b) => b.s - a.s);
  const jobs = {};
  for (const x of secs) jobs[x.job] = (jobs[x.job] ?? 0) + x.s;
  const worstJob = Object.entries(jobs).sort((a, b) => b[1] - a[1])[0];
  console.log(`\n4. pieces ${secs.length}; slowest ${secs.slice(0, 3).map(x => `${x.f} ${(x.s / 60).toFixed(1)} min`).join(', ')}; heaviest job ${worstJob?.[0]}: pieces' sum ${((worstJob?.[1] ?? 0) / 60).toFixed(1)} min (about ${((worstJob?.[1] ?? 0) / 240).toFixed(1)} min wall at 4 at a time); limit line 90 min: ${secs[0] && secs[0].s > 90 * 60 ? 'OVER' : 'within'}`);
} else console.log('\n4. no .time files: read the jobs\' durations instead');
