#!/usr/bin/env node
/**
 * Untangle U8 step 0: sums u8-count.ts output (every *.txt under the given directories, JSON lines). Prints the census,
 * the compare against today in play and in the reply, the judge's facts on the in-play disagreements, the three let-in
 * readers' agreement, time, the counters' later use, and the candidate boards (written to --boards <file> as JSON).
 *
 *   node scripts/untangle/u8-sum.mjs <out dir>... [--boards boards.json]
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const bi = args.indexOf('--boards');
const boardsFile = bi >= 0 ? args.splice(bi, 2)[1] : null;
const files = [];
const walk = p => (statSync(p).isDirectory() ? readdirSync(p).forEach(f => walk(join(p, f))) : p.endsWith('.txt') && files.push(p));
args.forEach(walk);

const W = [], RW = [], SRC = [], ERR = [];
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.k === 'w') W.push(o);
    else if (o.k === 'rw') RW.push(o);
    else if (o.k === 'src') SRC.push(o);
    else if (o.k === 'err') ERR.push(o);
  }
const READERS = ['gotIn', 'leo', 'rl'];
const pool = o => o.src.split(':')[0];
const inc = (m, k, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const P = (...a) => console.log(...a);

P(`files ${files.length}; sources ${SRC.length} (${[...new Set(SRC.map(pool))].map(p => `${p} ${SRC.filter(s => pool(s) === p).length}`).join(', ')}); play windows ${W.length}; reply windows (distinct per ask) ${RW.length}; errors ${ERR.length}`);
const notRun = ERR.filter(e => /MAX_MS/.test(e.e ?? '')).length;
if (ERR.length) P(`  errors: ${notRun} MAX_MS not run; first others:`, ERR.filter(e => !/MAX_MS/.test(e.e ?? '')).slice(0, 3).map(e => `${e.src} ${e.scope ?? ''} ${String(e.e).slice(0, 140)}`));
const hookErr = SRC.reduce((n, s) => n + (s.stats?.hookErr ?? 0), 0);
P(`hook errors ${hookErr}; play asks with no record ${SRC.reduce((n, s) => n + (s.stats?.['play:rez:noRec'] ?? 0) + (s.stats?.['play:prompt:noRec'] ?? 0), 0)}`);

// ------------------------------------------------------------------ 1. census
P('\n## 1. Census (in play): windows where the stopper is legal, fires today (game / copy), what decided');
const census = new Map();
for (const w of W) {
  if (w.kind === 'stop') {
    for (const s of w.stoppers) {
      const k = `${s.card}|${pool(w)}`;
      const c = census.get(k) ?? { win: 0, fireReal: 0, fireCopy: 0, why: new Map(), pre: 0 };
      c.win++;
      if (w.real === s.card) c.fireReal++;
      if (w.todayStop === s.card) c.fireCopy++;
      if (w.pre) c.pre++;
      inc(c.why, s.card === 'LEO' ? (w.why.startsWith('leoGain>0') ? 'leoGain>0' : 'leoGain<=0') : w.why);
      census.set(k, c);
    }
  } else {
    const k = `AnoeticVoid|${pool(w)}`;
    const c = census.get(k) ?? { win: 0, fireReal: 0, fireCopy: 0, why: new Map(), pre: 0 };
    c.win++;
    if (w.real === 'yes') c.fireReal++;
    if (w.today === 'yes') c.fireCopy++;
    inc(c.why, !w.yesLegal ? 'yes not legal' : w.runLoss > 0 ? 'runAnswer asked (runLoss>0)' : 'fallback (runLoss 0)');
    census.set(k, c);
  }
}
P('| card | pool | windows | fires (game) | fires (copy) | rez picked first | what decided |');
P('|---|---|---|---|---|---|---|');
for (const [k, c] of [...census].sort()) {
  const [card, p] = k.split('|');
  P(`| ${card} | ${p} | ${c.win} | ${c.fireReal} | ${c.fireCopy} | ${c.pre} | ${[...c.why].map(([a, b]) => `${a} ${b}`).join('; ')} |`);
}
const byCard = new Map();
for (const [k, c] of census) inc(byCard, k.split('|')[0], c.win);
P(`windows per card, all pools: ${[...byCard].map(([a, b]) => `${a} ${b}`).join(', ')}; total ${[...byCard.values()].reduce((a, b) => a + b, 0)}; excluding the stopper pool ${[...census].filter(([k]) => !k.endsWith('|stopper')).reduce((n, [, c]) => n + c.win, 0)}`);
P(`B-1001 legal windows: ${byCard.get('B1001') ?? 0} (in no path today, F111)`);

// identity check and copy vs game
let idOk = 0, idBad = 0, copyReal = 0, copyRealBad = 0;
for (const w of W.filter(x => x.kind === 'stop')) {
  if (!w.pre) (w.rule === w.todayStop ? idOk++ : idBad++);
  const realStop = w.stoppers.some(s => s.card === w.real) ? w.real : null;
  (realStop === w.todayStop ? copyReal++ : copyRealBad++);
}
P(`identity (runStopper replayed = copy's answer, no rez first): ${idOk} same, ${idBad} differ; copy's stopper call = the game's: ${copyReal} same, ${copyRealBad} differ`);
let leoId = 0, leoIdBad = 0;
for (const w of [...W, ...RW].filter(x => x.kind === 'stop')) for (const s of w.stoppers) if (s.card === 'LEO') (Math.abs(Number(s.gain.leo) - Number(s.leoGain)) < 0.02 ? leoId++ : leoIdBad++);
P(`LEO: the compare's leo reader = leoGain on ${leoId}, differs on ${leoIdBad}`);

// ------------------------------------------------------------------ 2. the compare against today
/** Per window: today's call and the compare's (by reader). A stop window's card is today's stopper or the compare's. */
const calls = (w, r) => {
  if (w.kind === 'av') return { card: 'AnoeticVoid', today: w.today === 'yes' ? 'use' : 'keep', cmp: w.pick[r] === 'yes' ? 'use' : 'keep', todayPick: w.today, cmpPick: w.pick[r] };
  const card = w.todayStop ?? w.pick[r] ?? (w.stoppers.length === 1 ? w.stoppers[0].card : w.stoppers.map(s => s.card).join('+'));
  return { card, today: w.todayStop ? 'use' : 'keep', cmp: w.pick[r] ? 'use' : 'keep', todayPick: w.todayStop, cmpPick: w.pick[r], pre: !!w.pre };
};
const differs = (w, r) => {
  const c = calls(w, r);
  return c.todayPick !== c.cmpPick && !(w.kind === 'av' && c.today === c.cmp);
};
for (const [label, set] of [
  ['in play', W],
  ['in the reply (distinct windows per main-phase ask)', RW],
]) {
  P(`\n## 2. Compare against today, ${label}`);
  P('| card | reader | windows | same | keep->use | use->keep | other stopper | of which a rez was picked first |');
  P('|---|---|---|---|---|---|---|---|');
  const t = new Map();
  for (const w of set)
    for (const r of READERS) {
      const c = calls(w, r);
      const k = `${c.card}|${r}`;
      const x = t.get(k) ?? { n: 0, same: 0, ku: 0, uk: 0, other: 0, pre: 0 };
      x.n++;
      if (!differs(w, r)) x.same++;
      else {
        if (c.today === 'keep' && c.cmp === 'use') x.ku++;
        else if (c.today === 'use' && c.cmp === 'keep') x.uk++;
        else x.other++;
        if (c.pre) x.pre++;
      }
      t.set(k, x);
    }
  for (const [k, x] of [...t].sort()) {
    const [card, r] = k.split('|');
    P(`| ${card} | ${r} | ${x.n} | ${x.same} | ${x.ku} | ${x.uk} | ${x.other} | ${x.pre} |`);
  }
  for (const r of READERS) {
    const d = set.filter(w => differs(w, r));
    P(`${r}: differ ${d.length}/${set.length} (${pct(d.length, set.length)}); without the windows where a rez was picked first ${d.filter(w => !w.pre).length}; stopper pool ${d.filter(w => pool(w) === 'stopper').length}`);
  }
}

// ------------------------------------------------------------------ 3. judge
/** The judge's plain call from the facts: 'use', 'keep', or 'mixed' (a hand read), or null (no arms). */
function verdict(w, card) {
  const arms = w.judge ?? [];
  const keep = arms.find(a => a.arm === (w.kind === 'av' ? 'no' : 'pass'));
  const use = arms.find(a => a.arm === (w.kind === 'av' ? 'yes' : `use:${card}`));
  if (!keep || !use || keep.err || use.err) return { v: null };
  const f = { keep, use };
  if (use.stolen < keep.stolen) return { v: 'use', why: `let in steals ${keep.stolen}, stopped ${use.stolen}`, f };
  if (use.stolen > keep.stolen) return { v: 'keep', why: `stopped steals ${use.stolen}, let in ${keep.stolen}`, f };
  if ((use.winner === 'runner') !== (keep.winner === 'runner')) return { v: use.winner === 'runner' ? 'keep' : 'use', why: 'a Runner win in one arm', f };
  const lost = a => Math.max(0, a.installedLost) + Math.max(0, -a.hqDelta);
  // The same points: a let-in that took nothing of the Corp's (no installed card, no HQ card lost) makes the stopper's cost a pure loss
  if (lost(keep) === 0 && keep.accessed >= 0) return { v: 'keep', why: `let in steals ${keep.stolen} and trashes nothing (accessed ${keep.accessed})`, f };
  return { v: 'mixed', why: `same points; let in loses ${lost(keep)} card(s), the stopper costs ${lost(use)} card(s), ${-use.corpCreditsDelta} cr`, f };
}
P('\n## 3. Judge (in play): facts on each window where the compare and today differ (no rez picked first)');
const fav = new Map();
const rows = [];
for (const r of READERS)
  // A window where a rez was picked first is asked again after the rez (the stopper is reached then): not a keep, left out
  for (const w of W.filter(x => !x.pre && differs(x, r))) {
    const c = calls(w, r);
    const card = c.cmp === 'use' ? (w.kind === 'av' ? 'AnoeticVoid' : c.cmpPick) : c.todayPick ?? c.card;
    const v = verdict(w, w.kind === 'av' ? 'AnoeticVoid' : card);
    const who = v.v === null ? 'no judge' : v.v === 'mixed' ? 'mixed' : v.v === c.cmp ? 'compare' : 'today';
    inc(fav, `${r}|${who}`);
    if (r === 'gotIn' || r === 'leo') rows.push({ r, w, c, card, v, who });
  }
P('| reader | facts favour the compare | favour today | mixed (hand read) | no judge |');
P('|---|---|---|---|---|');
for (const r of READERS) P(`| ${r} | ${fav.get(`${r}|compare`) ?? 0} | ${fav.get(`${r}|today`) ?? 0} | ${fav.get(`${r}|mixed`) ?? 0} | ${fav.get(`${r}|no judge`) ?? 0} |`);
P('\nIn-play disagreements (gotIn and leo readers): src T card today->compare | verdict: why | keep arm / use arm (stolen, accessed, installed lost, HQ change, Corp credits)');
const fx = a => (a ? `${a.stolen}pt acc${a.accessed} inst-${a.installedLost} hq${a.hqDelta} cr${a.corpCreditsDelta}` : '-');
for (const x of rows) P(`- [${x.r}] ${x.w.src} T${x.w.T} s${x.w.step} ${x.card} @${x.w.dest ?? x.w.server} imp ${x.w.importance ?? '-'}: ${x.c.today}->${x.c.cmp}${x.w.pre ? ' (rez first)' : ''} | ${x.v.v ?? 'none'}: ${x.v.why ?? ''} | ${fx(x.v.f?.keep)} / ${fx(x.v.f?.use)} | gains ${JSON.stringify(x.w.stoppers?.map(s => [s.card, s.gain]) ?? x.w.gain)}`);

// ------------------------------------------------------------------ 4. readers
P('\n## 4. The three let-in readers');
for (const [label, set] of [
  ['in play', W],
  ['in the reply', RW],
]) {
  const all = set.length;
  const same = set.filter(w => READERS.every(r => (w.kind === 'av' ? w.pick[r] === w.pick.gotIn : w.pick[r] === w.pick.gotIn))).length;
  P(`${label}: all three the same call on ${same}/${all} (${pct(same, all)})`);
  const terms = new Map();
  for (const w of set) {
    const p = w.pick;
    if (p.gotIn === p.leo && p.leo === p.rl) continue;
    const odd = p.leo === p.rl ? 'gotIn' : p.gotIn === p.rl ? 'leo' : p.gotIn === p.leo ? 'rl' : 'all three';
    const where = w.kind === 'av' ? `AV ${w.rootAgenda ? 'root agenda' : (w.server ?? '').startsWith('remote') ? 'remote no agenda' : w.server}` : w.rootAgenda ? 'root agenda' : (w.dest ?? '').startsWith('remote') ? 'remote, no agenda (trash costs)' : `central ${w.dest} (odds)`;
    inc(terms, `${odd} differs | ${where}`);
  }
  for (const [k, n] of [...terms].sort((a, b) => b[1] - a[1])) P(`  ${k}: ${n}`);
}

// ------------------------------------------------------------------ 5. time
P('\n## 5. Time per window (ms, mean)');
for (const [label, set] of [
  ['play', W],
  ['reply', RW],
]) {
  const st = set.filter(w => w.kind === 'stop');
  const av = set.filter(w => w.kind === 'av');
  const m = (xs, f) => (xs.length ? (xs.reduce((a, x) => a + Number(f(x) || 0), 0) / xs.length).toFixed(2) : '-');
  P(`${label} stop (${st.length}): today's decideRez ${m(st, w => w.ms.today)}, today's rule alone ${m(st, w => w.ms.rule)}, compare (all readers) ${m(st, w => w.ms.compare)}, of which gotIn ${m(st, w => w.ms.gotIn)}, leo ${m(st, w => w.ms.leo)}, rl ${m(st, w => w.ms.rl)}; after-boards ${m(st, w => w.stoppers.reduce((a, s) => a + s.afterMs, 0))}`);
  P(`${label} AV (${av.length}): today's answer ${m(av, w => w.ms.today)}, compare ${m(av, w => w.ms.compare)}`);
}
const games = SRC.filter(s => s.holds);
P(`games whose Corp holds a stopper: ${games.length}, mean ${(games.reduce((a, s) => a + s.ms, 0) / Math.max(1, games.length) / 1000).toFixed(1)} s a game with the count`);

// ------------------------------------------------------------------ 6. counters used later
P('\n## 6. The Red Room and Perfect Recall: counters kept, used later in the same game?');
const uses = new Map(SRC.map(s => [s.src, s.uses ?? []]));
for (const card of ['RedRoom', 'PerfectRecall']) {
  let kept = 0, laterUsed = 0, keptCmpUse = 0, keptCmpUseLater = 0;
  for (const w of W.filter(x => x.kind === 'stop' && x.stoppers.some(s => s.card === card))) {
    const s = w.stoppers.find(s => s.card === card);
    if (w.real === card) continue;
    kept++;
    const later = (uses.get(w.src) ?? []).some(u => u.id === s.id && u.step > w.step);
    if (later) laterUsed++;
    if (w.pick.gotIn === card) {
      keptCmpUse++;
      if (later) keptCmpUseLater++;
    }
  }
  P(`${card}: kept in ${kept} windows, the same card used later in ${laterUsed}; where the compare (gotIn) would use it: ${keptCmpUse}, used later anyway in ${keptCmpUseLater}`);
}

// ------------------------------------------------------------------ 7. boards
const plain = rows.filter(x => x.r === 'gotIn' && (x.who === 'compare' || x.who === 'today'));
const boards = plain.slice(0, 8).map(x => ({ src: x.w.src, T: x.w.T, step: x.w.step, kind: x.w.kind, card: x.card, today: x.c.today, compare: x.c.cmp, favours: x.who, why: x.v.why, keep: x.v.f?.keep, use: x.v.f?.use }));
P(`\n## 7. Boards: ${plain.length} in-play gotIn disagreements with a plain verdict; first ${boards.length} listed${boardsFile ? ` in ${boardsFile}` : ''}`);
for (const b of boards) P(`- ${b.src} T${b.T} step ${b.step} ${b.card}: today ${b.today}, compare ${b.compare}; facts favour ${b.favours} (${b.why})`);
if (boardsFile) writeFileSync(boardsFile, JSON.stringify(boards, null, 1));
