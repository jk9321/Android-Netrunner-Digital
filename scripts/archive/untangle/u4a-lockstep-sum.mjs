// Untangle U4a lockstep, summed (scripts/archive/untangle/u4a-lockstep.ts). Per pool: decisions, Corp main moves per game for
// commit 1 (mid - parent) and commit 2 (tip - mid), Runner first differences, time per tree, the intake's dropped
// credit or draw (M3), and commit 1's moves split by what the install goes over (M5).
//   node scripts/archive/untangle/u4a-lockstep-sum.mjs <dir of shard .txt files>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const deals = [];
const errors = [];
let cut = 0;
let ends = 0;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'deal' && !x.skipped) deals.push(x);
    else if (x.kind === 'error' || x.kind === 'fatal') errors.push(x);
    else if (x.kind === 'cut') cut++;
    else if (x.kind === 'end') ends++;
  }
}
const seen = new Set();
const D = deals.filter(d => !seen.has(`${d.pool}:${d.seed}`) && seen.add(`${d.pool}:${d.seed}`));
console.log(`shards ended ${ends}, deals ${D.length}, errors ${errors.length}, cut ${cut}, late ${D.filter(d => d.late).length}, human replays broken ${D.filter(d => d.replayBroke).length}`);
for (const e of errors.slice(0, 4)) console.log(`  error ${e.pool} ${e.seed}: ${(e.error ?? '').split('\n')[0]}`);
const mean = xs => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const se = xs => (xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - mean(xs)) ** 2, 0) / (xs.length - 1) / xs.length) : NaN);
const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-');
const overOf = r => {
  if (!r || r.type !== 'INSTALL_CARD' || !r.root?.length) return null;
  const top = r.root.find(x => x.startsWith('agenda')) ?? r.root[0];
  return `${r.ctype} over ${top.startsWith('agenda') ? (top.includes('+') ? 'advanced agenda' : 'agenda') : top.includes('*') ? 'rezzed asset' : 'unrezzed asset'}`;
};

for (const pool of ['all', 'selfplay', ...new Set(D.map(d => d.pool))]) {
  const ds = pool === 'all' ? D : pool === 'selfplay' ? D.filter(d => d.pool !== 'human') : D.filter(d => d.pool === pool);
  if (!ds.length) continue;
  console.log(`\n## ${pool}: ${ds.length} games`);
  const kinds = [...new Set(ds.flatMap(d => Object.keys(d.dec ?? {})))].sort();
  const ms = { parent: 0, mid: 0, tip: 0 };
  for (const k of kinds) {
    const n = ds.reduce((a, d) => a + (d.dec[k]?.n ?? 0), 0);
    const m = { parent: 0, mid: 0, tip: 0 };
    for (const d of ds) for (const t of Object.keys(m)) m[t] += d.dec[k]?.ms[t] ?? 0;
    for (const t of Object.keys(ms)) ms[t] += m[t];
    const c1 = ds.reduce((a, d) => a + (d.diffBy?.[`c1|${k}`] ?? 0), 0);
    const c2 = ds.reduce((a, d) => a + (d.diffBy?.[`c2|${k}`] ?? 0), 0);
    console.log(`  ${k.padEnd(14)} n ${String(n).padStart(6)} | commit 1 differs ${c1} (${f(c1 / ds.length)} a game) | commit 2 differs ${c2} (${f(c2 / ds.length)} a game) | ms parent ${Math.round(m.parent)} mid ${Math.round(m.mid)} tip ${Math.round(m.tip)}`);
  }
  console.log(`  time: mid/parent ${f((100 * ms.mid) / ms.parent - 100, 1)}%, tip/mid ${f((100 * ms.tip) / ms.mid - 100, 1)}%, tip/parent ${f((100 * ms.tip) / ms.parent - 100, 1)}% (bar: within +2% each commit)`);
  for (const c of ['c1', 'c2']) {
    const per = ds.map(d => d.diffs.filter(r => r.c === c && r.k === 'corp:main').length);
    const rn = ds.filter(d => d.first?.[`${c}runner`]).length;
    console.log(`  ${c === 'c1' ? 'commit 1' : 'commit 2'}: Corp main moves ${f(mean(per))} ± ${f(se(per))} a game; games with a Runner difference ${rn} (bar 0)${rn ? `: ${ds.filter(d => d.first?.[`${c}runner`]).slice(0, 4).map(d => `${d.pool} ${d.seed} T${d.first[`${c}runner`].T} ${d.first[`${c}runner`].k}`).join('; ')}` : ''}`);
    const firstCorp = ds.filter(d => d.first?.[`${c}corp`] && (!d.first[`${c}runner`] || d.first[`${c}runner`].step >= d.first[`${c}corp`].step)).length;
    if (rn) console.log(`    of those, games whose Corp differed first: ${firstCorp}`);
    const split = {};
    const later = c === 'c1' ? 'mid' : 'tip';
    const earlier = c === 'c1' ? 'parent' : 'mid';
    for (const d of ds)
      for (const r of d.diffs.filter(r => r.c === c && r.k === 'corp:main')) {
        const o = overOf(r[later]) ?? (r[later]?.ctype === 'asset' ? `asset ${r[later].econ ? 'econ' : 'non-econ'} to ${r[later].dest}${r[later].ice ? ' (iced)' : ' (bare)'}` : r[later]?.type === 'INSTALL_CARD' ? `${r[later].ctype} install` : r[later]?.type ?? 'none');
        split[o] = (split[o] ?? 0) + 1;
        const back = overOf(r[earlier]);
        if (back) split[`(${earlier}) ${back}`] = (split[`(${earlier}) ${back}`] ?? 0) + 1;
      }
    console.log(`    ${later}'s move where it differs: ${Object.entries(split).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('; ')}`);
  }
  const it = { parent: [0, 0], mid: [0, 0], tip: [0, 0] };
  for (const d of ds) for (const t of Object.keys(it)) it[t] = [it[t][0] + (d.intake?.[t]?.asks ?? 0), it[t][1] + (d.intake?.[t]?.dropped ?? 0)];
  console.log(`  intake (M3): a credit or draw left out by the caps, per game: parent ${f(it.parent[1] / ds.length)}, mid ${f(it.mid[1] / ds.length)}, tip ${f(it.tip[1] / ds.length)} (of ${f(it.parent[0] / ds.length)} planner intakes a game)`);
  const sw = {};
  for (const d of ds) for (const [k, v] of Object.entries(d.swallowedBy ?? {})) sw[k] = (sw[k] ?? 0) + v;
  console.log(`  swallowed throws: ${Object.keys(sw).length ? Object.entries(sw).map(([k, v]) => `${k} ${v}`).join(', ') : 'none'}; copy check (parent against the played move) ${ds.reduce((a, d) => a + (d.copyDiff ?? 0), 0)}`);
}
