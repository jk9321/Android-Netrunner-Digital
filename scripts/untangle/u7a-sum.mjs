// Untangle U7a step 0: sums u7a-step0.ts (and u7a-golden.ts) output. node scripts/untangle/u7a-sum.mjs <dir or files...>
// Per scope (play: the game's rez windows; corpMain: the Corp's reply windows; runnerMain; golden) and pool:
// windows asked, gated asks, the walk's classes, today's answer against the walk's, the decisions changed and their cause,
// by ice and by bypass card; (iii) the Runner's play after the rez against each answer, split by held line; main picks changed.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = p => (statSync(p).isDirectory() ? readdirSync(p).forEach(f => walk(join(p, f))) : /\.(txt|jsonl)$/.test(p) && files.push(p));
process.argv.slice(2).forEach(walk);
const W = [];
const M = [];
const S = [];
const E = [];
for (const f of files)
  for (const l of readFileSync(f, 'utf8').split('\n')) {
    if (!l.startsWith('{')) continue;
    let r;
    try {
      r = JSON.parse(l);
    } catch {
      continue;
    }
    if (r.k === 'w') W.push(r);
    else if (r.k === 'm') M.push(r);
    else if (r.k === 'src') S.push(r);
    else if (r.k === 'err') E.push(r);
  }
const pool = r => (r.src ?? 'golden:').split(':')[0];
const inc = (o, k, n = 1) => (o[k] = (o[k] ?? 0) + n);
const bypassed = c => c === 'free' || c === 'paid';
const isRez = p => p.includes('REZ_CARD');
/** Why a window's decision changed (or could): the board (today's answer differs between view and after, S3), the walk
 * disagreeing with today's yes/no, or the same yes with a price now counted (S1). */
function cause(r) {
  const o = r.old.view;
  const a = r.old.after;
  const w = bypassed(r.walk.cls);
  if (o !== a && w === a) return `board(view ${o}, after ${a}; walk agrees with after)`;
  if (o && w && r.walk.cls === 'paid') return 'price(today: free bypass; walk: paid)';
  if (o && !w) return `walk-no(today bypass; walk ${r.walk.cls}${r.walk.line ? ' ' + r.walk.line : ''})`;
  if (!o && w) return `walk-yes(today encounter; walk ${r.walk.cls})`;
  return 'same';
}

console.log(`files ${files.length}; sources ${S.length}; errors ${E.length}; windows recorded ${W.length}; main decisions with a changed reply window ${M.length}`);
const tot = {};
for (const s of S) {
  inc(tot, `sources:${pool(s)}`);
  for (const [k, v] of Object.entries(s.stats ?? {})) inc(tot, `${pool(s)}|${k}`, v);
  inc(tot, `${pool(s)}|asks`, s.ask?.asks ?? 0);
  inc(tot, `${pool(s)}|gated`, s.ask?.gated ?? 0);
  inc(tot, `${pool(s)}|askMs`, s.ask?.ms ?? 0);
  inc(tot, `${pool(s)}|ms`, s.ms ?? 0);
}
console.log('\n== totals (stats from each source)');
for (const k of Object.keys(tot).sort()) console.log(`  ${k}: ${Math.round(tot[k])}`);
for (const e of E.slice(0, 10)) console.log(`  ERR ${e.src} ${String(e.e).slice(0, 160)}`);

for (const scope of [...new Set(W.map(r => r.scope))]) {
  const ws = W.filter(r => r.scope === scope);
  console.log(`\n== scope ${scope}: ${ws.length} recorded windows`);
  const by = {};
  for (const r of ws) {
    const p = pool(r);
    inc(by, `${p}|walk ${r.walk.cls}`);
    inc(by, `${p}|today(after) ${r.old.after ? 'bypass' : 'no'} / walk ${bypassed(r.walk.cls) ? 'bypass' : 'no'}`);
    if (r.old.view !== r.old.after) inc(by, `${p}|today view != after`);
    if (r.changed) inc(by, `${p}|CHANGED ${isRez(r.pick.old) ? 'rez' : 'pass'} -> ${isRez(r.pick.new) ? 'rez' : 'pass'}`);
  }
  for (const k of Object.keys(by).sort()) console.log(`  ${k}: ${by[k]}`);
  const ch = ws.filter(r => r.changed);
  const causes = {};
  for (const r of ch) inc(causes, `${cause(r)} | ${isRez(r.pick.old) ? 'rez' : 'pass'}->${isRez(r.pick.new) ? 'rez' : 'pass'} | ${r.ice.title} | ${r.walk.by ?? r.walk.gate?.join('+') ?? ''}`);
  console.log(`  -- changed decisions: ${ch.length} (by cause | direction | ice | bypass)`);
  for (const [k, v] of Object.entries(causes).sort((a, b) => b[1] - a[1])) console.log(`    ${v}  ${k}`);
  const dis = ws.filter(r => !!r.old.after !== bypassed(r.walk.cls));
  const dc = {};
  for (const r of dis) inc(dc, `${r.old.after ? 'today bypass, walk ' + r.walk.cls : 'today no, walk ' + r.walk.cls} | ${r.ice.title} | ${r.walk.by ?? r.walk.gate?.join('+')}`);
  console.log(`  -- yes/no disagreements (today on after vs walk): ${dis.length}`);
  for (const [k, v] of Object.entries(dc).sort((a, b) => b[1] - a[1]).slice(0, 25)) console.log(`    ${v}  ${k}`);
  // (iii) what the Runner played after the rez
  const pl = ws.filter(r => r.played && !String(r.played.did).startsWith('error'));
  if (pl.length) {
    const agree = { walk: 0, todayAfter: 0, todayView: 0, n: 0 };
    const split = {};
    for (const r of pl) {
      const did = r.played.did === 'bypassed';
      if (!['bypassed', 'encountered'].includes(r.played.did)) {
        inc(split, `played ${r.played.did}`);
        continue;
      }
      agree.n++;
      if (bypassed(r.walk.cls) === did) agree.walk++;
      if (!!r.old.after === did) agree.todayAfter++;
      if (!!r.old.view === did) agree.todayView++;
      inc(split, `played ${r.played.did} | walk ${bypassed(r.walk.cls) ? 'bypass' : 'no'} | today ${r.old.after ? 'bypass' : 'no'} | copy's Runner line ${r.played.held ? 'held(' + r.played.step + ')' : 'not held'}${r.inPlay ? ' | game Runner ' + (r.inPlay.held ? 'held' : 'not held') : ''}`);
    }
    console.log(`  -- (iii) Runner's play after the rez: n ${agree.n}; agrees with walk ${agree.walk}, with today(after) ${agree.todayAfter}, with today(view) ${agree.todayView}`);
    for (const [k, v] of Object.entries(split).sort((a, b) => b[1] - a[1])) console.log(`    ${v}  ${k}`);
  }
}
if (M.length) {
  console.log(`\n== main decisions with a changed reply window: ${M.length}; main pick changed ${M.filter(m => m.mainChanged).length}; count pick != clean pick ${M.filter(m => m.counted !== m.clean).length}`);
  const bySide = {};
  for (const m of M) inc(bySide, `${m.side} ${pool(m)} mainChanged=${m.mainChanged}`);
  for (const [k, v] of Object.entries(bySide)) console.log(`  ${v}  ${k}`);
  for (const m of M.filter(x => x.mainChanged).slice(0, 15)) console.log(`  ${m.src} T${m.T}: ${m.clean} -> ${m.new} (${m.changedWindows}/${m.windows} reply windows changed)`);
}
