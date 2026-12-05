#!/usr/bin/env node
/**
 * Learned round 1 part 2 step 0: sums count.ts output (every *.txt under the given directories, JSON lines). Sections by
 * the brief's step 0 items (rev 1): 1 census and the compare against today, judged; 2 start values (stopCardKept; the
 * counters' later worth gross and net against evaluate's 2, 1.5 and the formula); 3 let-in agreement; 5 walk and Corp
 * agreement; S3's gate count; M3's Archives hold; time; boards.
 *
 *   node scripts/learn-part2/sum.mjs <out dir>... [--k <stopCardKept>] [--boards boards.json]
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = name => {
  const i = args.indexOf(name);
  return i >= 0 ? args.splice(i, 2)[1] : null;
};
const boardsFile = opt('--boards');
const kArg = opt('--k');
const files = [];
const walk = p => (statSync(p).isDirectory() ? readdirSync(p).forEach(f => walk(join(p, f))) : p.endsWith('.txt') && files.push(p));
args.forEach(walk);

const W = [], SRC = [], ERR = [];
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
    else if (o.k === 'src') SRC.push(o);
    else if (o.k === 'err') ERR.push(o);
  }
const pool = o => o.src.split(':')[0];
const inc = (m, k, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const num = x => (typeof x === 'number' ? x : x === 'inf' ? Infinity : x === '-inf' ? -Infinity : Number(x));
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const median = xs => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : NaN);
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : String(x));
const P = (...a) => console.log(...a);
const CARDS = ['LEO', 'RedRoom', 'PerfectRecall', 'Proprionegation', 'EventHorizon', 'B1001'];

P(`files ${files.length}; sources ${SRC.length} (${[...new Set(SRC.map(pool))].map(p => `${p} ${SRC.filter(s => pool(s) === p).length}`).join(', ')}); windows ${W.length}; errors ${ERR.length}`);
if (ERR.length) P('  errors (first 5):', ERR.slice(0, 5).map(e => `${e.src} ${e.scope ?? ''} ${String(e.e).slice(0, 160)}`));
const sum = k => SRC.reduce((n, s) => n + (s.stats?.[k] ?? 0), 0);
P(`hook errors ${sum('hookErr')}; walk errors ${sum('walkErr')}; windows with no record ${sum('play:noRec')}`);

/** The compare's pick on a window: form, gate ('rev0' zeroes any use the rerun gate catches; 'S3' only with no other use left), k. LEO wins ties (Jeff 12-05). */
function pick(w, form = 'L2', gate = 'S3', k = 0) {
  let best = null;
  for (const u of w.uses) {
    let g = num(u.gain[form]) - (u.cost === 'trashSelf' ? k : 0);
    if (gate !== 'none' && u.clicksLeft && u.hold === false && (gate === 'rev0' || !u.other)) g = 0;
    if (!(g > 1e-9)) continue;
    if (!best || g > best.g + 1e-9 || (Math.abs(g - best.g) <= 1e-9 && u.card === 'LEO')) best = { g, card: u.card };
  }
  return best ? best.card : null;
}

// ------------------------------------------------------------------ the start value (item 2), first: the compare reads it
P('\n## 2. Start values: kept stoppers used later in the same game (in play, no rez first)');
P('Later worth of a kept window = the gain of the next use of the same card in that game (L2 form, cost 0), 0 if never used. Gross adds back what evaluate already charges at that use (the counters at counterWorth, Event Horizon at the Corp\'s iceWorth). A later use whose let-in ends the game is counted 0 and shown apart.');
P('| card | kept windows | used later | share | mean net gain of the later uses | later worth / kept window, net | gross | evaluate\'s own price per use (mean at the uses) |');
P('|---|---|---|---|---|---|---|---|');
const bySrc = new Map();
for (const w of W) (bySrc.get(w.src) ?? bySrc.set(w.src, []).get(w.src)).push(w);
for (const xs of bySrc.values()) xs.sort((a, b) => a.step - b.step);
const start = {};
for (const card of ['RedRoom', 'PerfectRecall', 'Proprionegation', 'EventHorizon']) {
  let kept = 0, used = 0, gameEnd = 0;
  const distinct = new Set();
  const net = [], gross = [], perKeptNet = [], perKeptGross = [], price = [];
  for (const w of W) {
    if (w.pre) continue;
    const u = w.uses.find(x => x.card === card);
    if (!u || w.real === card) continue;
    kept++;
    const later = (bySrc.get(w.src) ?? []).find(x => x.step > w.step && x.real === card && x.uses.some(y => y.id === u.id));
    if (!later) {
      perKeptNet.push(0);
      perKeptGross.push(0);
      continue;
    }
    used++;
    distinct.add(`${later.src}|${later.step}`);
    const lu = later.uses.find(y => y.id === u.id);
    const g = num(lu.gain.L2);
    const pr = card === 'EventHorizon' ? num(lu.icePrice) : num(lu.counterPrice);
    // A later use whose let-in ends the game (evaluate's +-1000 sentinel) is counted apart: it is the game, not a card's worth
    if (Math.abs(g) >= 500) {
      gameEnd++;
      perKeptNet.push(0);
      perKeptGross.push(0);
      continue;
    }
    net.push(g);
    gross.push(g + pr);
    price.push(pr);
    perKeptNet.push(g);
    perKeptGross.push(g + pr);
  }
  start[card] = { kept, used, net: mean(perKeptNet), gross: mean(perKeptGross) };
  P(`| ${card} | ${kept} | ${used} (${distinct.size} distinct uses; ${gameEnd} game-ending, counted 0) | ${pct(used, kept)} | ${f2(mean(net))} | ${f2(mean(perKeptNet))} | ${f2(mean(perKeptGross))} | ${f2(mean(price))} |`);
}
const K = kArg !== null ? Number(kArg) : Math.max(0, Math.round((start.EventHorizon?.net ?? 0) * 100) / 100 || 0);
P(`stopCardKept start value used below: ${K}${kArg !== null ? ' (--k)' : ' (Event Horizon\'s later worth per kept window, net, floored at 0)'}`);
// how many of today's fires each value reproduces
P('\nToday\'s fires the compare reproduces (L2, S3 gate), by card, at stopCardKept 0, the start value, and x3, /3 (bounds):');
for (const card of CARDS) {
  const fires = W.filter(w => !w.pre && w.real === card);
  if (!fires.length) continue;
  const at = k => fires.filter(w => pick(w, 'L2', 'S3', k) === card).length;
  P(`- ${card}: today fires ${fires.length}; reproduced at k 0: ${at(0)}, k ${K}: ${at(K)}${card === 'EventHorizon' ? `, k ${f2(K / 3)}: ${at(K / 3)}, k ${f2(K * 3)}: ${at(K * 3)}` : ''}`);
}

// ------------------------------------------------------------------ 1. census
P('\n## 1. Census (in play): windows where the stopper is legal, fires today, a rez picked first');
P('| card | pool | windows | fires (game) | fires (copy) | rez first |');
P('|---|---|---|---|---|---|');
const census = new Map();
for (const w of W)
  for (const u of w.uses) {
    const k = `${u.card}|${pool(w)}`;
    const c = census.get(k) ?? { n: 0, real: 0, copy: 0, pre: 0 };
    c.n++;
    if (w.real === u.card) c.real++;
    if (w.todayStop === u.card) c.copy++;
    if (w.pre) c.pre++;
    census.set(k, c);
  }
for (const [k, c] of [...census].sort()) P(`| ${k.split('|').join(' | ')} | ${c.n} | ${c.real} | ${c.copy} | ${c.pre} |`);
let idOk = 0, idBad = 0, leoOk = 0, leoBad = 0;
for (const w of W) {
  const realStop = w.uses.some(u => u.card === w.real) ? w.real : null;
  (realStop === w.todayStop ? idOk++ : idBad++);
  for (const u of w.uses) if (u.card === 'LEO') (Math.abs(num(u.gain.L0) - num(u.leoGain)) < 0.02 || (num(u.leoGain) === 0 && u.clicksLeft && u.hold === false) ? leoOk++ : leoBad++);
}
P(`identity: the copy's stopper call = the game's on ${idOk}, differs on ${idBad}. Pure lift (commit 1): L0's LEO gain = leoGain (its rerun gate applied) on ${leoOk}, differs on ${leoBad}`);

// ------------------------------------------------------------------ 1. compare against today, judged
function verdict(w, a, b) {
  // a, b: card names or null (pass). Returns which arm the facts favour: 'a', 'b', 'mixed', null; and plain|lean
  const arm = x => (w.judge ?? []).find(j => j.arm === (x ? `use:${x}` : 'pass'));
  const A = arm(a), B = arm(b);
  if (!A || !B || A.err || B.err) return { v: null };
  if (A.stolen !== B.stolen) return { v: A.stolen < B.stolen ? 'a' : 'b', kind: 'plain', why: `points ${A.stolen} v ${B.stolen}` };
  if ((A.winner === 'runner') !== (B.winner === 'runner')) return { v: A.winner === 'runner' ? 'b' : 'a', kind: 'plain', why: 'a Runner win in one arm' };
  const lost = j => Math.max(0, j.installedLost) + Math.max(0, -j.hqDelta);
  // A let-in that took nothing (no points, no card lost) against a use: the stopper's cost bought nothing
  if (!a && lost(A) === 0) return { v: 'a', kind: 'plain', why: 'the let-in took nothing' };
  if (!b && lost(B) === 0) return { v: 'b', kind: 'plain', why: 'the let-in took nothing' };
  if (lost(A) !== lost(B)) return { v: lost(A) < lost(B) ? 'a' : 'b', kind: 'lean', why: `cards lost ${lost(A)} v ${lost(B)}` };
  return { v: 'mixed', why: `same points and cards; Corp credits ${A.corpCreditsDelta} v ${B.corpCreditsDelta}` };
}
const CONFIGS = [
  ['final: L2, S3 gate, k start', w => pick(w, 'L2', 'S3', K)],
  ['L2, no rerun gate, k start', w => pick(w, 'L2', 'none', K)],
  ['L2, S3 gate, k 0', w => pick(w, 'L2', 'S3', 0)],
  ['L2, rev 0 gate, k start', w => pick(w, 'L2', 'rev0', K)],
  ['L1 (no next), S3, k start', w => pick(w, 'L1', 'S3', K)],
  ['L0 (pure lift), S3, k start', w => pick(w, 'L0', 'S3', K)],
];
const judged = W.filter(w => !w.pre);
for (const [label, fn] of CONFIGS) {
  P(`\n## 1. Compare against today (in play, no rez first): ${label}`);
  P('| card | windows | same | keep->use | use->keep | other stopper | facts favour compare (plain/lean) | favour today (plain/lean) | mixed | no judge |');
  P('|---|---|---|---|---|---|---|---|---|---|');
  const t = new Map();
  const tot = { n: 0, same: 0, ku: 0, uk: 0, ot: 0, cp: 0, cl: 0, tp: 0, tl: 0, mx: 0, nj: 0 };
  for (const w of judged) {
    const cmp = fn(w);
    const today = w.real && w.uses.some(u => u.card === w.real) ? w.real : null;
    const card = cmp ?? today ?? w.uses.map(u => u.card).join('+');
    const x = t.get(card) ?? { n: 0, same: 0, ku: 0, uk: 0, ot: 0, cp: 0, cl: 0, tp: 0, tl: 0, mx: 0, nj: 0 };
    for (const o of [x, tot]) {
      o.n++;
      if (cmp === today) {
        o.same++;
        continue;
      }
      if (!today) o.ku++;
      else if (!cmp) o.uk++;
      else o.ot++;
      const v = verdict(w, cmp, today);
      if (v.v === null) o.nj++;
      else if (v.v === 'mixed') o.mx++;
      else if (v.v === 'a') v.kind === 'plain' ? o.cp++ : o.cl++;
      else v.kind === 'plain' ? o.tp++ : o.tl++;
    }
    t.set(card, x);
  }
  const row = (k, x) => P(`| ${k} | ${x.n} | ${x.same} | ${x.ku} | ${x.uk} | ${x.ot} | ${x.cp}/${x.cl} | ${x.tp}/${x.tl} | ${x.mx} | ${x.nj} |`);
  for (const [k, x] of [...t].sort()) row(k, x);
  row('**total**', tot);
}

// ------------------------------------------------------------------ 3. let-in agreement
P('\n## 3. Let-in agreement (in play, all windows): the compare\'s call under each reader (S3 gate, k start)');
{
  const ok = (a, b) => W.filter(w => pick(w, a, 'S3', K) === pick(w, b, 'S3', K)).length;
  const all3 = W.filter(w => pick(w, 'L2', 'S3', K) === pick(w, 'gotIn', 'S3', K) && pick(w, 'L2', 'S3', K) === pick(w, 'rl', 'S3', K)).length;
  P(`letInValue (L2) v gotIn: ${ok('L2', 'gotIn')}/${W.length} (${pct(ok('L2', 'gotIn'), W.length)}); L2 v runLoss: ${pct(ok('L2', 'rl'), W.length)}; gotIn v runLoss: ${pct(ok('gotIn', 'rl'), W.length)}; all three ${pct(all3, W.length)}; L0 v gotIn ${pct(ok('L0', 'gotIn'), W.length)}`);
  const terms = new Map();
  for (const w of W) {
    const a = pick(w, 'L2', 'S3', K), b = pick(w, 'gotIn', 'S3', K);
    if (a === b) continue;
    const where = w.rootAgenda ? 'root agenda' : (w.dest ?? '').startsWith('remote') ? 'remote, no agenda (gotIn reads trash costs)' : `central ${w.dest}`;
    inc(terms, `${where}: L2 ${a ?? 'keep'} / gotIn ${b ?? 'keep'}`);
  }
  for (const [k, n] of [...terms].sort((a, b) => b[1] - a[1]).slice(0, 15)) P(`  ${k}: ${n}`);
}

// ------------------------------------------------------------------ S3: the gate with another use left
P('\n## S3. The rerun gate where another stopper use is left (in play)');
{
  const hits = W.filter(w => w.uses.some(u => num(u.gain.L2) - (u.cost === 'trashSelf' ? K : 0) > 0 && u.clicksLeft && u.hold === false && u.other));
  P(`windows where rev 0's gate zeroes a positive use while another use is left: ${hits.length} of ${W.length}`);
  const by = new Map();
  for (const w of hits) inc(by, `${w.uses.filter(u => u.clicksLeft && u.hold === false && u.other).map(u => u.card).join('+')} | today ${w.real} | S3 ${pick(w, 'L2', 'S3', K) ?? 'keep'} | rev0 ${pick(w, 'L2', 'rev0', K) ?? 'keep'}`);
  for (const [k, n] of [...by].sort((a, b) => b[1] - a[1])) P(`  ${k}: ${n}`);
  const fav = { s3: 0, rev0: 0, mixed: 0, nj: 0, same: 0 };
  for (const w of hits.filter(x => !x.pre)) {
    const a = pick(w, 'L2', 'S3', K), b = pick(w, 'L2', 'rev0', K);
    if (a === b) {
      fav.same++;
      continue;
    }
    const v = verdict(w, a, b);
    v.v === 'a' ? fav.s3++ : v.v === 'b' ? fav.rev0++ : v.v === 'mixed' ? fav.mixed++ : fav.nj++;
  }
  P(`  judged (no rez first): facts favour S3 ${fav.s3}, rev 0 ${fav.rev0}, mixed ${fav.mixed}, no judge ${fav.nj}, same call ${fav.same}`);
}

// ------------------------------------------------------------------ the gate's own effect
P('\n## Gate. Windows where the S3 gate zeroes a positive use (Runner clicks left, serverHold restOfTurn false, no other use left)');
{
  const zeroed = W.filter(w => w.uses.some(u => num(u.gain.L2) - (u.cost === 'trashSelf' ? K : 0) > 0 && u.clicksLeft && u.hold === false && !u.other));
  const by = new Map();
  for (const w of zeroed) inc(by, `${w.uses.filter(u => num(u.gain.L2) > 0 && u.clicksLeft && u.hold === false && !u.other).map(u => u.card).join('+')} | today ${w.uses.some(u => u.card === w.real) ? w.real : 'keep'}`);
  P(`windows ${zeroed.length} of ${W.length}; of which a game-ending let-in (a gain of 500 or more zeroed): ${zeroed.filter(w => w.uses.some(u => num(u.gain.L2) >= 500 && u.clicksLeft && u.hold === false && !u.other)).length}`);
  for (const [k, n] of [...by].sort((a, b) => b[1] - a[1])) P(`  ${k}: ${n}`);
  const fav = { gate: 0, none: 0, mixed: 0, nj: 0, same: 0 };
  const lines = [];
  for (const w of zeroed.filter(x => !x.pre)) {
    const a = pick(w, 'L2', 'S3', K), b = pick(w, 'L2', 'none', K);
    if (a === b) {
      fav.same++;
      continue;
    }
    const v = verdict(w, a, b);
    v.v === 'a' ? fav.gate++ : v.v === 'b' ? fav.none++ : v.v === 'mixed' ? fav.mixed++ : fav.nj++;
    if (v.kind === 'plain') lines.push(`  - ${w.src} T${w.T} s${w.step} @${w.dest} clicks ${w.runnerClicks}: gate ${a ?? 'keep'} / no gate ${b ?? 'keep'} / today ${w.uses.some(u => u.card === w.real) ? w.real : 'keep'}: favours ${v.v === 'a' ? 'the gate' : 'no gate'} (${v.why})`);
  }
  P(`  judged (no rez first), the gate against no gate: facts favour the gate ${fav.gate}, no gate ${fav.none}, mixed ${fav.mixed}, no judge ${fav.nj}, same call ${fav.same}`);
  lines.slice(0, 20).forEach(l => P(l));
}

// ------------------------------------------------------------------ M3: Proprionegation and Archives
P('\n## M3. Proprionegation: the Archives run read as a breach');
{
  const pw = W.filter(w => w.uses.some(u => u.card === 'Proprionegation'));
  const fired = pw.filter(w => pick(w, 'L2', 'S3', K) === 'Proprionegation');
  P(`windows ${pw.length}; the compare redirects on ${fired.length}; of those Archives holds this run (serverHold thisRun) on ${fired.filter(w => w.uses.find(u => u.card === 'Proprionegation').archHold === true).length}, not ${fired.filter(w => w.uses.find(u => u.card === 'Proprionegation').archHold === false).length}, unread ${fired.filter(w => w.uses.find(u => u.card === 'Proprionegation').archHold == null).length}; with an agenda in Archives ${fired.filter(w => w.archivesAgenda).length}; today redirects on ${pw.filter(w => w.real === 'Proprionegation').length}`);
}

// ------------------------------------------------------------------ 5. walk and Corp agreement
P('\n## 5. Walk and Corp agreement (in play): the stop the walk\'s line assumes at this window against the Corp\'s call');
const walkFire = (w, side) => {
  if (!w.walk) return undefined;
  const ks = Object.keys(w.walk.aligned ?? {}).map(Number);
  const near = ks.length ? ks.reduce((a, b) => (Math.abs(b - K) < Math.abs(a - K) ? b : a)) : 0;
  const r = side === 'today' ? w.walk.today : w.walk.aligned?.[String(near)];
  if (!r || r.refused) return undefined;
  const ids = new Map(w.uses.map(u => [u.id, u.card]));
  const s = r.stops.find(([id]) => ids.has(id));
  return !s || s[1] === 'x' ? null : ids.get(s[0]);
};
for (const [label, wf, cf] of [
  ['today (walk losses today, the Corp\'s policy today)', w => walkFire(w, 'today'), w => (w.uses.some(u => u.card === w.real) ? w.real : null)],
  ['with the compare (walk aligned at the nearest k, the compare final)', w => walkFire(w, 'aligned'), w => pick(w, 'L2', 'S3', K)],
]) {
  const m = new Map();
  let agree = 0, fireAgree = 0, n = 0, unread = 0;
  for (const w of W) {
    const a = wf(w);
    if (a === undefined) {
      unread++;
      continue;
    }
    const c = cf(w);
    n++;
    if (a === c) agree++;
    if (!!a === !!c) fireAgree++;
    inc(m, `walk ${a ?? 'keep'} | Corp ${c ?? 'keep'}`);
  }
  P(`\n${label}: same card ${agree}/${n} (${pct(agree, n)}); fire-or-not ${fireAgree}/${n} (${pct(fireAgree, n)}); walk unread ${unread}`);
  P('| walk assumes | Corp does | windows |');
  P('|---|---|---|');
  for (const [k, x] of [...m].sort((a, b) => b[1] - a[1])) P(`| ${k.split(' | ')[0].slice(5)} | ${k.split(' | ')[1].slice(5)} | ${x} |`);
}
P('\nBy card (fire-or-not agreement, today -> with the compare):');
for (const card of CARDS) {
  const ws = W.filter(w => w.uses.some(u => u.card === card) && walkFire(w, 'today') !== undefined);
  if (!ws.length) continue;
  const t0 = ws.filter(w => !!walkFire(w, 'today') === !!(w.uses.some(u => u.card === w.real) ? w.real : null)).length;
  const t1 = ws.filter(w => !!walkFire(w, 'aligned') === !!pick(w, 'L2', 'S3', K)).length;
  P(`- ${card}: ${ws.length} windows, ${pct(t0, ws.length)} -> ${pct(t1, ws.length)}`);
}

// ------------------------------------------------------------------ time
P('\n## Time per window (ms, mean, in play)');
{
  const m = f => { const xs = W.map(f).filter(Number.isFinite); return `${f2(mean(xs))} (median ${f2(median(xs))})`; };
  P(`today's decideRez ${m(w => w.ms.today)}; the compare (L2 letIn + after-boards + gate) ${m(w => w.ms.compareL2)}: letIn L2 ${m(w => w.ms.L2)}, after-boards ${m(w => w.ms.afterBoards)}, gate ${m(w => w.ms.gate)}; gotIn ${m(w => w.ms.gotIn)}, runLoss ${m(w => w.ms.rl)}`);
  const wt = W.filter(w => w.walk);
  P(`walk at the window: today ${m(w => w.walk?.today?.ms)}; aligned (first k) ${f2(mean(wt.map(w => Object.values(w.walk.aligned ?? {})[0]?.ms).filter(Number.isFinite)))}`);
  const games = SRC.filter(s => s.holds && s.steps > 0);
  P(`games ${games.length}, mean ${(mean(games.map(s => s.ms)) / 1000).toFixed(1)} s a game with the count`);
}

// ------------------------------------------------------------------ boards
const rows = [];
for (const w of judged) {
  const cmp = pick(w, 'L2', 'S3', K);
  const today = w.uses.some(u => u.card === w.real) ? w.real : null;
  if (cmp === today) continue;
  const v = verdict(w, cmp, today);
  if (v.kind !== 'plain') continue;
  rows.push({ src: w.src, T: w.T, step: w.step, dest: w.dest, clicks: w.runnerClicks, today: today ?? 'keep', compare: cmp ?? 'keep', favours: v.v === 'a' ? 'compare' : 'today', why: v.why, gains: w.uses.map(u => [u.card, u.gain.L2, u.clicksLeft && u.hold === false ? (u.other ? 'gate,other' : 'gate') : '']) });
}
P(`\n## Boards: ${rows.length} in-play disagreements (final compare) with a plain verdict`);
for (const b of rows) P(`- ${b.src} T${b.T} s${b.step} @${b.dest} clicks ${b.clicks}: today ${b.today}, compare ${b.compare}; favours ${b.favours} (${b.why}); L2 gains ${JSON.stringify(b.gains)}`);
if (boardsFile) writeFileSync(boardsFile, JSON.stringify(rows, null, 1));
