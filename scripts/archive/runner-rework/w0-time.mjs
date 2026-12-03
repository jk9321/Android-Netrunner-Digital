// R-C1 W0 bar 4 (brief runner-rework/briefs/rc1-w0-one-traversal.md rev 1; the clock of step 0, r-c1/w0/reading-rule.md):
// the time line from a core-lockstep.ts run with TIMES=1 CORP=1 (BASE and control = beta, branch = W0).
// Per shard (one out/*.txt file): each kind's time in the branch tree over the control tree, less 1; then the per-shard
// mean ± SE over the shards, the pooled ratio and seconds, and the line: a barred kind is over only if mean - 1% > 2 SE.
// Barred: corp:main, corp:rez, corp:prompt, runner:main, runner:prompt (red team minor 4: the walk runs in the Runner's
// kinds through the Corp agents of its rollouts). Also the run's own check (every deal and human file the same in the
// three trees, no error lines), reported before the times.
// R-C1 W0b bar 5: with FOLLOW=1 the steps the branch changed (`changed`, picks or columns) are counted, not differing,
// and the coverage of W0b's two classes per kind (`cover`) is summed.
//   node scripts/archive/runner-rework/w0-time.mjs <dir with out/*.txt>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.argv[2], 'out');
const KINDS = ['corp:main', 'corp:rez', 'corp:prompt', 'runner:main', 'runner:prompt'];
const shards = [];
const pooled = {};
let deals = 0;
let humans = 0;
const differ = [];
const errors = [];
const changed = { steps: 0, picks: 0, deals: 0 };
const cover = {};
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  const sums = {};
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.kind === 'error') errors.push(`${o.pool} ${o.src ?? o.seed}: ${String(o.error).slice(0, 160)}`);
    if (o.kind === 'human') {
      humans++;
      if (o.diffs) differ.push(`human ${o.src}: ${o.diffs}`);
      if (o.errors?.length) errors.push(`human ${o.src}: ${JSON.stringify(o.errors).slice(0, 160)}`);
    }
    if (o.kind !== 'deal') continue;
    deals++;
    if (o.diff) differ.push(`deal ${o.pool} ${o.seed}: step ${o.diff.step} T${o.diff.T} ${o.diff.side} ${o.diff.kind}`);
    if (o.changed?.length) {
      changed.deals++;
      changed.steps += o.changed.length;
      changed.picks += o.changed.filter(c => c.picks).length;
    }
    for (const [k, c] of Object.entries(o.cover ?? {})) {
      const a = (cover[k] ??= { n: 0, bypass: 0, approach: 0 });
      for (const f of ['n', 'bypass', 'approach']) a[f] += c[f];
    }
    if (!o.kinds) continue;
    for (const [tree, ks] of Object.entries(o.kinds))
      for (const [k, v] of Object.entries(ks)) {
        (sums[k] ??= {})[tree] = (sums[k][tree] ?? 0) + v.ms;
        (pooled[k] ??= {})[tree] = (pooled[k][tree] ?? 0) + v.ms;
      }
  }
  if (Object.keys(sums).length) shards.push(sums);
}
const stat = xs => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, xs.length - 1));
  return [m, sd / Math.sqrt(xs.length)];
};
const pc = x => `${(x * 100).toFixed(2)}%`;
console.log(`deals ${deals}, human files ${humans}, shards with times ${shards.length}`);
console.log(`run check: ${differ.length} differing, ${errors.length} errors`);
for (const d of differ.slice(0, 20)) console.log(`  differs: ${d}`);
for (const e of errors.slice(0, 20)) console.log(`  error: ${e}`);
if (changed.deals) console.log(`FOLLOW: ${changed.steps} steps changed in ${changed.deals} deals (${changed.picks} with a different pick, base's played)`);
if (Object.keys(cover).length) {
  console.log('\n| kind | timed decisions | with a bypass card or first-ice use | with a rezzed approach toll |\n|---|---|---|---|');
  for (const [k, c] of Object.entries(cover).sort()) console.log(`| ${k} | ${c.n} | ${c.bypass} | ${c.approach} |`);
}
console.log('\n| kind | control s | branch vs control (shard mean ± SE) | control vs base | pooled branch vs control | branch - control s | line |\n|---|---|---|---|---|---|---|');
const over = [];
for (const k of Object.keys(pooled).sort((a, b) => (pooled[b].control ?? 0) - (pooled[a].control ?? 0))) {
  const rows = shards.filter(s => s[k]?.control > 0 && s[k]?.base > 0);
  if (!rows.length) continue;
  const [m, se] = stat(rows.map(s => s[k].branch / s[k].control - 1));
  const [cm, cse] = stat(rows.map(s => s[k].control / s[k].base - 1));
  const p = pooled[k];
  const barred = KINDS.includes(k);
  const isOver = barred && m - 0.01 > 2 * se;
  if (isOver) over.push(k);
  console.log(`| ${k} | ${(p.control / 1000).toFixed(0)} | ${pc(m)} ± ${(se * 100).toFixed(2)} | ${pc(cm)} ± ${(cse * 100).toFixed(2)} | ${pc(p.branch / p.control - 1)} | ${((p.branch - p.control) / 1000).toFixed(1)} | ${barred ? (isOver ? '**over**' : 'within') : 'not barred'} |`);
}
console.log(`\nBar 4: ${over.length ? `OVER: ${over.join(', ')} (to the Corp side and the Runner rework coordinator with the seconds, before anything else is tried)` : `every barred kind within 1% (${KINDS.join(', ')})`}`);
