// Untangle U1c bar 1(a) (brief netrunner-ai/untangle/briefs/u1c-reply-reads-walk.md rev 1, red team M7; reading rule in
// netrunner-ai/untangle/u1c/bars.md): sums a scripts/runner-rework/core-lockstep.ts run with FOLLOW=1 CORP=1 TIMES=1
// (base and control = beta's src, branch = commit 1). Every changed step is listed by side and kind with the columns
// that moved. The bar: errors 0, control differences 0, and no Runner decision whose top-scope pick, own rank list
// (drank, offrank) or planner rank list (rank) moved. Columns that may move: pick on a Corp decision, reply, oracle, rez,
// crank, cprank, hard, and the scope-wide run / prompt / off / legacy / value streams (they hold the reply's own answers).
// Time per game: scripts/archive/runner-rework/w2-time-sum.mjs on the same run.
//   node scripts/archive/untangle/u1c-lockstep-sum.mjs <dir with out/ or the .txt files> [--list]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const list = args.includes('--list');
const root = args.find(a => !a.startsWith('--'));
const dir = statSync(join(root, 'out'), { throwIfNoEntry: false }) ? join(root, 'out') : root;
const rows = [];
const errLines = new Map();
for (const f of readdirSync(dir, { recursive: true }).map(String)) {
  if (!/\.(txt|out|log|err)$/.test(f)) continue;
  const text = readFileSync(join(dir, f), 'utf8');
  for (const l of text.split('\n')) {
    const i = l.indexOf('{"kind"');
    if (i < 0) {
      if (f.endsWith('.err') && /Error|throw/.test(l)) errLines.set(l.slice(0, 160), (errLines.get(l.slice(0, 160)) ?? 0) + 1);
      continue;
    }
    try {
      rows.push(JSON.parse(l.slice(i)));
    } catch {}
  }
}
const deals = rows.filter(r => r.kind === 'deal');
const human = rows.filter(r => r.kind === 'human');
const errors = rows.filter(r => r.kind === 'error');
const FORBIDDEN = ['drank', 'offrank', 'rank'];
console.log(`deals ${deals.length} (${['batch', 'nrdb', 'hard', 'oracle'].map(p => `${p} ${deals.filter(d => d.pool === p).length}`).join(', ')}), human games ${human.length}, errors ${errors.length}, stderr error lines ${[...errLines.values()].reduce((a, b) => a + b, 0)}`);
for (const e of errors.slice(0, 5)) console.log('  error', e.pool, e.src, String(e.error).slice(0, 200));
const ctl = deals.filter(d => d.diff);
console.log(`control or stop differences (the deal stopped): ${ctl.length}`);
for (const d of ctl.slice(0, 5)) console.log('  ', d.pool, d.seed, JSON.stringify(d.diff).slice(0, 300));

const by = {};
const colsBy = {};
const bad = [];
let steps = 0;
for (const d of deals) {
  steps += d.steps;
  for (const c of d.changed ?? []) {
    const k = `${c.side}:${c.kind}`;
    const b = (by[k] ??= { n: 0, moved: 0 });
    b.n++;
    if (c.picks) b.moved++;
    const ck = `${k} ${[...c.cols].sort().join(',')}`;
    colsBy[ck] = (colsBy[ck] ?? 0) + 1;
    if (c.side === 'runner' && (c.picks || c.cols.some(x => FORBIDDEN.includes(x)))) bad.push({ pool: d.pool, seed: d.seed, ...c });
  }
}
console.log(`\nsteps ${steps}; changed steps by decision (moved = the top-level pick differs, the branch then takes base's):`);
for (const [k, v] of Object.entries(by).sort()) console.log(`  ${k.padEnd(14)} ${String(v.n).padStart(6)} changed, ${String(v.moved).padStart(5)} moved`);
console.log('changed steps by the columns that moved:');
for (const [k, v] of Object.entries(colsBy).sort((a, b) => b[1] - a[1]).slice(0, list ? 999 : 20)) console.log(`  ${String(v).padStart(6)}  ${k}`);

console.log(`\nhuman games: decisions ${human.reduce((a, h) => a + h.decisions, 0)}, differing ${human.reduce((a, h) => a + h.diffs, 0)} (Corp ${human.reduce((a, h) => a + (h.diffsSide?.corp ?? 0), 0)}, Runner ${human.reduce((a, h) => a + (h.diffsSide?.runner ?? 0), 0)}), stopped ${human.filter(h => h.stopped).length}`);
for (const h of human.filter(h => h.diffsSide?.runner)) console.log('  Runner difference', h.src, JSON.stringify(h.first).slice(0, 300));

const hRunner = human.reduce((a, h) => a + (h.diffsSide?.runner ?? 0), 0);
console.log(`\nBAR 1(a) the deciding Runner's own decisions outside the reply: ${bad.length} changed (batch/NRDB) + ${hRunner} (human)  ${bad.length + hRunner === 0 ? 'PASS' : 'FAIL'}; errors ${errors.length} and control differences ${ctl.length}  ${errors.length + ctl.length === 0 ? 'PASS' : 'FAIL'}`);
for (const b of bad.slice(0, list ? 999 : 10)) console.log('  ', b.pool, b.seed, 'step', b.step, 'T', b.T, b.kind, b.cols.join(','), b.picks ? JSON.stringify(b.picks).slice(0, 240) : '');
