// R-C2 Part 1 (brief runner-rework/briefs/rc2-part1-first-steps.md rev 1): sums a scripts/runner-rework/core-lockstep.ts
// run (base = the commit before the step, branch = the step, control = base again).
//   - deals and human files, errors, control differences (the clock's and the tree's reproducibility: must be 0)
//   - first differences branch vs base, by pool and the columns that differ (with FOLLOW=1: changed steps, by side, kind
//     and columns, and the picks moved). Bars 1a-1c: 0 (with MASK_END=1 for 1c); bar 1e: 0 on the Corp's own streams
//     (pick at a Corp decision, crank, cprank, rez)
//   - R149=1: the fire counts by site and scope, base and branch (reader 3's four sites; p71, prompts.ts's sibling 0.8)
//   - time: think ms per tree and side, branch and base over control (the base-control gap is the clock's noise)
//   node scripts/archive/runner-rework/rc2/part1-lockstep-sum.mjs <dir with out/ or the .txt files>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2];
const dir = statSync(join(root, 'out'), { throwIfNoEntry: false }) ? join(root, 'out') : root;
const rows = [];
for (const f of readdirSync(dir, { recursive: true }).map(String)) {
  if (!/\.(txt|out|log)$/.test(f)) continue;
  for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) {
    const i = l.indexOf('{"kind"');
    if (i < 0 && !l.startsWith('{"fault"')) continue;
    try {
      rows.push(JSON.parse(l.slice(Math.max(0, i))));
    } catch {}
  }
}
const deals = rows.filter(r => r.kind === 'deal');
const human = rows.filter(r => r.kind === 'human');
const errors = rows.filter(r => r.kind === 'error');
const P = (...a) => console.log(...a);
P(`deals ${deals.length} (${['batch', 'nrdb', 'g3', 'hard', 'oracle'].map(p => `${p} ${deals.filter(d => d.pool === p).length}`).join(', ')}), human files ${human.length}, errors ${errors.length}`);
for (const e of errors.slice(0, 5)) P('  error', e.pool, e.src, String(e.error).slice(0, 200));

// First differences
const ctl = deals.filter(d => d.diff && d.diff.controlCols?.length);
const first = deals.filter(d => d.diff && !d.diff.controlCols?.length);
P(`control differences: ${ctl.length} deals${human.length ? `, ${human.reduce((n, h) => n + (h.first ?? []).filter(x => x.controlCols?.length).length, 0)} human steps (of the first 3 listed per file)` : ''}`);
for (const d of ctl.slice(0, 5)) P('  ', d.pool, d.seed, JSON.stringify(d.diff).slice(0, 240));
P(`first differences branch vs base: ${first.length} deals; human files with a difference: ${human.filter(h => h.diffs).length} (${human.reduce((n, h) => n + h.diffs, 0)} steps)`);
const by = {};
for (const d of first) {
  const k = `${d.pool} ${d.diff.side}:${d.diff.kind} ${(d.diff.branchCols ?? []).join(',')}`;
  by[k] = (by[k] ?? 0) + 1;
}
for (const h of human) for (const [k, n] of Object.entries(h.diffsBy ?? {})) by[`human ${k}`] = (by[`human ${k}`] ?? 0) + n;
for (const [k, n] of Object.entries(by).sort((a, b) => b[1] - a[1])) P(`  ${String(n).padStart(5)}  ${k}`);
for (const d of first.slice(0, 5)) P('   e.g.', d.pool, d.seed, `T${d.diff.T}`, d.diff.side, d.diff.kind, (d.diff.branchCols ?? []).join(','));

// FOLLOW=1: changed steps
const changed = deals.flatMap(d => (d.changed ?? []).map(c => ({ ...c, pool: d.pool, seed: d.seed })));
if (deals.some(d => d.changed)) {
  P(`changed steps (FOLLOW): ${changed.length} in ${deals.filter(d => d.changed?.length).length} deals; picks moved ${changed.filter(c => c.picks).length} (Corp decisions ${changed.filter(c => c.picks && c.side === 'corp').length})`);
  const cb = {};
  for (const c of changed) {
    const k = `${c.side}:${c.kind} ${[...c.cols].sort().join(',')}${c.picks ? ' MOVED' : ''}`;
    cb[k] = (cb[k] ?? 0) + 1;
  }
  for (const [k, n] of Object.entries(cb).sort((a, b) => b[1] - a[1])) P(`  ${String(n).padStart(5)}  ${k}`);
  const own = changed.filter(c => c.side === 'corp' && (c.picks || c.cols.some(x => ['crank', 'cprank', 'rez'].includes(x))));
  P(`Corp own-stream moves (a Corp decision whose pick moved, or crank/cprank/rez): ${own.length}`);
  for (const c of own.slice(0, 5)) P('   ', c.pool, c.seed, `T${c.T}`, c.kind, c.cols.join(','), c.picks ? JSON.stringify(c.picks).slice(0, 200) : '');
}

// HOLDS (1d): changed deals and moved picks by whether the Runner's deck holds one of the listed cards
if (deals.some(d => d.holds)) {
  const moved = d => (d.changed ?? []).filter(c => c.picks);
  const held = deals.filter(d => d.holds?.length);
  P(`HOLDS: ${held.length} deals hold a listed card (${[...new Set(held.flatMap(d => d.holds))].join(', ')})`);
  for (const [name, set] of [['holding', held], ['not holding', deals.filter(d => !d.holds?.length)]]) {
    const ch = set.filter(d => d.changed?.length || d.diff);
    const mv = set.flatMap(moved);
    P(`  ${name.padEnd(12)} deals ${set.length}: changed ${ch.length}, picks moved ${mv.length} (runner ${mv.filter(c => c.side === 'runner').length}, corp ${mv.filter(c => c.side === 'corp').length}), games ${set.reduce((n, d) => n + 1, 0)}`);
    if (name === 'not holding') for (const d of ch.slice(0, 8)) P(`     ${d.pool} ${d.seed}: ${(d.changed ?? []).length} changed, e.g. ${JSON.stringify((d.changed ?? [])[0] ?? d.diff).slice(0, 220)}`);
  }
  const g = held.length || 1;
  P(`  picks moved per holding game: runner ${(held.flatMap(moved).filter(c => c.side === 'runner').length / g).toFixed(2)}, corp ${(held.flatMap(moved).filter(c => c.side === 'corp').length / g).toFixed(2)}; per game over the pools: ${(deals.flatMap(moved).length / (deals.length || 1)).toFixed(2)}`);
  for (const d of held.filter(x => moved(x).length).slice(0, 12)) P(`     ${d.pool} ${d.seed} [${d.holds.join(',')}]: ${moved(d).map(c => `T${c.T} ${c.side}:${c.kind}`).join('; ').slice(0, 200)}`);
}

// R149 fire counts
const cnt = { base: {}, branch: {} };
for (const r of [...deals, ...human]) for (const t of ['base', 'branch']) for (const [k, n] of Object.entries(r.cnt?.[t] ?? {})) cnt[t][k] = (cnt[t][k] ?? 0) + n;
if ([...deals, ...human].some(r => r.cnt)) {
  P('fire counts (R149 sites, R143 seam readers; site:scope):');
  for (const t of ['base', 'branch']) P(`  ${t.padEnd(7)}`, Object.keys(cnt[t]).length ? JSON.stringify(cnt[t]) : 'none');
  // R179: second runs on a planner line by class and the clicks of the board the line stood on; `back`: the line went on
  for (const t of ['base', 'branch']) {
    const c = cnt[t];
    const sum = f => Object.entries(c).filter(([k]) => f(k)).reduce((n, [, v]) => n + v, 0);
    const brk = cls => sum(k => k.startsWith(`brk:${cls}:`));
    const left = cls => sum(k => k.startsWith(`brk:${cls}:`) && !/:c0:/.test(k));
    if (!sum(k => k.startsWith('brk:'))) continue;
    const back = sum(k => k.startsWith('back:'));
    const games = deals.length + human.length || 1;
    P(`  R179 ${t.padEnd(6)} second runs: direct ${brk('direct')} (${left('direct')} with clicks left), prompt ${brk('prompt')} (${left('prompt')} with clicks left); went on (back) ${back}; lines ended by the break ${brk('direct') + brk('prompt') - back} (${((brk('direct') + brk('prompt') - back) / games).toFixed(1)} a game)`);
  }
  // R143: the deals where a seam reader added a lost card's counters, and whether the deal changed
  for (const site of ['lost', 'removal']) {
    const at = deals.filter(d => Object.keys(d.cnt?.branch ?? {}).some(k => k.startsWith(`${site}:`) || k.startsWith(`${site}.`)));
    const codes = {};
    for (const [k, n] of Object.entries(cnt.branch)) if (k.startsWith(`${site}.`)) codes[k.split(':')[0].slice(site.length + 1)] = (codes[k.split(':')[0].slice(site.length + 1)] ?? 0) + n;
    if (Object.keys(codes).length) P(`  ${site} by card: ${Object.entries(codes).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', ')}`);
    if (at.length) P(`  ${site}: ${at.length} deals (${at.filter(d => d.changed?.length || d.diff).length} changed; ${at.filter(d => d.holds && !d.holds.length).length} not holding a listed card): ${at.slice(0, 10).map(d => `${d.pool} ${d.seed}`).join(', ')}`);
  }
}

// Time
const NAMES = ['base', 'branch', 'control'];
const tot = Object.fromEntries(NAMES.map(n => [n, { corp: 0, runner: 0, nc: 0, nr: 0 }]));
for (const r of [...deals, ...human])
  for (const n of NAMES)
    for (const side of ['corp', 'runner']) {
      const xs = r.ms?.[n]?.[side] ?? [];
      tot[n][side] += xs.reduce((a, b) => a + b, 0);
      tot[n][side === 'corp' ? 'nc' : 'nr'] += xs.length;
    }
const pct = (a, b) => (b ? `${((a / b - 1) * 100).toFixed(2)}%` : '?');
P('time (s) per tree: corp / runner / both; over control');
for (const n of NAMES) {
  const t = tot[n];
  P(`  ${n.padEnd(7)} ${(t.corp / 1000).toFixed(1)} / ${(t.runner / 1000).toFixed(1)} / ${((t.corp + t.runner) / 1000).toFixed(1)}   corp ${pct(t.corp, tot.control.corp)}, runner ${pct(t.runner, tot.control.runner)}, both ${pct(t.corp + t.runner, tot.control.corp + tot.control.runner)} (runner decisions ${t.nr})`);
}
P('  (branch over control is the step\'s time; base over control is the noise on the same boards)');
