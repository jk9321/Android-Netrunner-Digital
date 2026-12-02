#!/usr/bin/env node
/**
 * Sums scripts/untangle/u9-count.ts's output (untangle U9 step 0, brief netrunner-ai/untangle/briefs/u9-step0-can-get-in.md).
 *   node scripts/untangle/u9-count-sum.mjs <dir with the shards' .txt files> [--json out.json]
 *
 * 1. Calibration on the servers actually run: each Corp board's server paired with the Runner's next run on it in that
 *    Runner turn (got in = the run was successful). Readers: runSuccess as the Corp reads it (rsC), as the Runner's
 *    formulas read it (rsR), and the walk (serverHold 'runnerTurn') mapped to odds by p = 1 / (1 + exp(k x)), x the
 *    margin (need - budget; when the walk says it does not hold, at most 0), clipped to +-CLIP. k is fitted (maximum
 *    likelihood) on the deals of one half (a hash of the source name) and the Brier scores are read on the other half,
 *    paired, the deal the unit of the SE; both folds are printed, fold A is the bar's. The same on the Runner's boards
 *    (rsR against the walk's 'restOfTurn', its own k).
 * 2. Disagreements (every Corp board's server, run or not): |rsC - walk odds| > 0.3, the walk at k fitted on all deals.
 *    Classes by what passOdds cannot see, multi-label and first-in-order (ownIce, tank, money, toll, stopper, rest):
 *    ownIce: unrezzed ice in the server; tank: passOdds took a tank branch; money: passOdds at the walk's budget
 *    (rsBud) comes within 0.3 of the walk; toll: an approach toll; stopper: a stopper card in the root.
 * 3. Cliffs' presence: F139 (an iced remote holding a non-agenda card: its ice worth emptied less as is), R-162 (a rezzed
 *    ice's worth at one Runner click fewer less at the clicks it has), share of boards with a jump over 5.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const CLIP = 30;
const files = [];
const walk = d => {
  for (const f of readdirSync(d, { withFileTypes: true })) {
    if (f.isDirectory()) walk(join(d, f.name));
    else if (f.name.endsWith('.txt')) files.push(join(d, f.name));
  }
};
walk(dir);

const boards = [];
const runs = new Map();
const srcs = new Map();
const errs = [];
let cut = 0;
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.k === 'b') boards.push(o);
    else if (o.k === 'runs') runs.set(o.src, o.runs);
    else if (o.k === 'src') srcs.set(o.src, o);
    else if (o.k === 'err') errs.push(o);
    else if (o.k === 'cut') cut++;
  }

const hash = s => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
const half = src => hash(src) % 2;
const pool = src => src.split(':')[0];
const clip = x => Math.max(-CLIP, Math.min(CLIP, x));
const xOf = (holds, margin) => (holds ? clip(margin) : Math.min(clip(margin), 0));
const sig = (k, x, b = 0) => 1 / (1 + Math.exp(k * x - b));
const r = (x, n = 3) => (Number.isFinite(x) ? Math.round(x * 10 ** n) / 10 ** n : x);

/** The next run on `id` after `step` in turn T (the Runner's half). */
function nextRun(src, T, step, id) {
  const list = runs.get(src) ?? [];
  return list.find(x => x.T === T && x.step > step && x.server === id);
}

// ---------------------------------------------------------------------------------------------- 1. calibration items
const corpItems = [];
const corpAll = [];
for (const b of boards) {
  if (b.side !== 'corp' || !b.rows) continue;
  for (const row of b.rows) {
    const it = { src: b.src, step: b.step, T: b.T, id: row.id, rsC: row.rsC, rsR: row.rsR, x: xOf(row.holds, row.margin), holds: row.holds, row };
    corpAll.push(it);
    const run = nextRun(b.src, b.T, b.step, row.id);
    if (run) corpItems.push({ ...it, y: run.ok });
  }
}
// The last Corp board of each turn (the board the Runner's turn starts from)
const lastKey = new Map();
for (const it of corpItems) {
  const k = `${it.src}:${it.T}`;
  lastKey.set(k, Math.max(lastKey.get(k) ?? -1, it.step));
}
const corpLast = corpItems.filter(it => lastKey.get(`${it.src}:${it.T}`) === it.step);

const runnerItems = [];
for (const b of boards) {
  if (b.side !== 'runner' || !b.rsR || !b.rest) continue;
  for (const id of Object.keys(b.rsR)) {
    const h = b.rest[id];
    if (!h) continue;
    const run = nextRun(b.src, b.T, b.step, id);
    if (run) runnerItems.push({ src: b.src, step: b.step, T: b.T, id, rsR: b.rsR[id], x: xOf(h[0], h[3]), holds: h[0], y: run.ok });
  }
}

/** Maximum-likelihood k (and with an intercept b) on items' (x, y). */
function fit(items, withB = false) {
  const ll = (k, b) => items.reduce((s, it) => {
    const p = Math.min(1 - 1e-9, Math.max(1e-9, sig(k, it.x, b)));
    return s + (it.y ? Math.log(p) : Math.log(1 - p));
  }, 0);
  let best = { k: 0.1, b: 0, ll: -Infinity };
  const bs = withB ? Array.from({ length: 41 }, (_, i) => -4 + i * 0.2) : [0];
  for (const b of bs)
    for (let e = -4; e <= 1.5; e += 0.02) {
      const k = 10 ** e;
      const v = ll(k, b);
      if (v > best.ll) best = { k, b, ll: v };
    }
  return best;
}

/** Brier and the paired difference against the walk, deal-clustered SE. */
function brier(items, pa, pb) {
  const by = new Map();
  for (const it of items) {
    const a = (pa(it) - it.y) ** 2;
    const b = (pb(it) - it.y) ** 2;
    const g = by.get(it.src) ?? { n: 0, a: 0, b: 0, d: 0 };
    g.n++;
    g.a += a;
    g.b += b;
    g.d += a - b;
    by.set(it.src, g);
  }
  const N = items.length;
  const gs = [...by.values()];
  const mean = k => gs.reduce((s, g) => s + g[k], 0) / N;
  const se = k => {
    const m = mean(k);
    return Math.sqrt(gs.reduce((s, g) => s + (g[k] - m * g.n) ** 2, 0)) / N;
  };
  return { n: N, deals: gs.length, a: r(mean('a'), 4), aSe: r(se('a'), 4), b: r(mean('b'), 4), bSe: r(se('b'), 4), diff: r(mean('d'), 4), diffSe: r(se('d'), 4), z: r(mean('d') / Math.max(1e-12, se('d')), 2) };
}

const lines = [];
const say = s => lines.push(s);
const summary = { files: files.length, boards: boards.length, sources: srcs.size, errs: errs.length, cut };
say(`U9 step 0 count: ${files.length} files, ${srcs.size} sources (${[...new Set([...srcs.keys()].map(pool))].map(p => `${p} ${[...srcs.keys()].filter(s => pool(s) === p).length}`).join(', ')}), ${boards.length} boards, ${errs.length} errors, ${cut} sources cut`);
for (const e of errs.slice(0, 5)) say(`  err ${e.src ?? ''} ${e.what ?? ''}: ${String(e.e).slice(0, 200)}`);

function calib(name, items, readers) {
  say(`\n## 1. Calibration: ${name} (${items.length} board-servers run, ${new Set(items.map(i => i.src)).size} deals; got in ${r(items.reduce((s, i) => s + i.y, 0) / Math.max(1, items.length))})`);
  const out = {};
  for (const [fold, fitHalf] of [['A', 0], ['B', 1]]) {
    const fitOn = items.filter(i => half(i.src) === fitHalf);
    const scoreOn = items.filter(i => half(i.src) !== fitHalf);
    const f = fit(fitOn);
    const f2 = fit(fitOn, true);
    const walk = it => sig(f.k, it.x);
    const walk2 = it => sig(f2.k, it.x, f2.b);
    say(`fold ${fold}: k = ${r(f.k, 4)} fitted on ${fitOn.length} (with an intercept: k ${r(f2.k, 4)}, b ${r(f2.b, 2)}); scored on ${scoreOn.length}`);
    const base = scoreOn.reduce((s, i) => s + i.y, 0) / Math.max(1, scoreOn.length);
    const fo = { k: f.k, k2: f2.k, b2: f2.b, n: scoreOn.length };
    for (const [rn, p] of readers) {
      const res = brier(scoreOn, p, walk);
      const res2 = brier(scoreOn, p, walk2);
      fo[rn] = res;
      say(`  ${rn.padEnd(6)} Brier ${res.a} ± ${res.aSe} | walk ${res.b} ± ${res.bSe} | ${rn} - walk ${res.diff} ± ${res.diffSe} (z ${res.z}) | walk with intercept ${res2.b}, ${rn} - it ${res2.diff} ± ${res2.diffSe}`);
    }
    const bb = brier(scoreOn, () => base, walk);
    say(`  constant (the half's own rate ${r(base)}) Brier ${bb.a}`);
    out[fold] = fo;
  }
  // Calibration tables (all items, the walk at fold A's k)
  const k = out.A.k;
  const bins = (label, p) => {
    const cuts = [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1.0001];
    const row = [];
    for (let i = 0; i < cuts.length - 1; i++) {
      const xs = items.filter(it => p(it) >= cuts[i] && p(it) < cuts[i + 1]);
      if (xs.length) row.push(`[${cuts[i]},${r(Math.min(1, cuts[i + 1]), 1)}) n ${xs.length} said ${r(xs.reduce((s, x) => s + p(x), 0) / xs.length, 2)} got ${r(xs.reduce((s, x) => s + x.y, 0) / xs.length, 2)}`);
    }
    say(`  ${label}: ${row.join(' | ')}`);
  };
  for (const [rn, p] of readers) bins(rn, p);
  bins('walk', it => sig(k, it.x));
  const held = items.filter(i => i.holds);
  const open = items.filter(i => !i.holds);
  say(`  the walk's own call: held ${held.length} (got in ${r(held.reduce((s, i) => s + i.y, 0) / Math.max(1, held.length))}), not held ${open.length} (got in ${r(open.reduce((s, i) => s + i.y, 0) / Math.max(1, open.length))})`);
  return out;
}
const rsC = it => it.rsC;
const rsR = it => it.rsR ?? it.rsC;
summary.corp = calib('Corp boards, every main decision', corpItems, [
  ['rsC', rsC],
  ['rsR', rsR],
]);
summary.corpLast = calib('Corp boards, the last of each turn', corpLast, [
  ['rsC', rsC],
  ['rsR', rsR],
]);
for (const p of ['batch', 'nrdb', 'human']) {
  const xs = corpItems.filter(i => pool(i.src) === p);
  if (xs.length > 50) summary[`corp_${p}`] = calib(`Corp boards, pool ${p}`, xs, [['rsC', rsC]]);
}
summary.runner = calib("Runner boards (the walk's 'restOfTurn')", runnerItems, [['rsR', it => it.rsR]]);

// ---------------------------------------------------------------------------------------------- 2. disagreements
const kAll = fit(corpItems).k;
summary.kAll = kAll;
const f2All = fit(corpItems, true);
summary.f2All = { k: f2All.k, b: f2All.b };
say(`\nAll deals' run servers: one-parameter k ${r(kAll, 4)}; with an intercept k ${r(f2All.k, 4)}, b ${r(f2All.b, 2)} (arm A's mapping)`);
const MAP = process.env.MAP === '1' ? it => sig(kAll, it.x) : it => sig(f2All.k, it.x, f2All.b);
const MAPNAME = process.env.MAP === '1' ? `one-parameter k ${r(kAll, 4)}` : `with an intercept (k ${r(f2All.k, 4)}, b ${r(f2All.b, 2)})`;
say(`\n## 2. Disagreements (|rsC - walk| > 0.3, the walk ${MAPNAME}, fitted on all deals' run servers), every Corp board's server`);
const flags = it => {
  const w = MAP(it);
  const row = it.row;
  return {
    ownIce: row.unrez > 0,
    tank: /t/.test(row.tr ?? ''),
    money: Math.abs(row.rsBud - w) <= 0.3,
    toll: row.toll > 0,
    stopper: row.stop > 0,
  };
};
const ORDER = ['ownIce', 'tank', 'money', 'toll', 'stopper'];
const dis = corpAll.filter(it => Math.abs(it.rsC - MAP(it)) > 0.3);
summary.disagreements = { boardServers: corpAll.length, n: dis.length, share: dis.length / Math.max(1, corpAll.length) };
say(`${dis.length} of ${corpAll.length} board-servers (${r((100 * dis.length) / Math.max(1, corpAll.length), 1)}%); passOdds higher (says open, the walk held) ${dis.filter(i => i.rsC > MAP(i)).length}, lower ${dis.filter(i => i.rsC < MAP(i)).length}`);
const multi = Object.fromEntries(ORDER.map(f => [f, 0]));
const first = Object.fromEntries([...ORDER, 'rest'].map(f => [f, { n: 0, up: 0, run: 0, got: 0, rsSq: 0, wSq: 0, servers: {} }]));
const disItems = new Map(corpItems.map(i => [`${i.src}:${i.step}:${i.id}`, i]));
for (const it of dis) {
  const fl = flags(it);
  for (const f of ORDER) if (fl[f]) multi[f]++;
  const c = ORDER.find(f => fl[f]) ?? 'rest';
  const e = first[c];
  e.n++;
  if (it.rsC > MAP(it)) e.up++;
  const kind = it.id.startsWith('remote') ? 'remote' : it.id;
  e.servers[kind] = (e.servers[kind] ?? 0) + 1;
  const judged = disItems.get(`${it.src}:${it.step}:${it.id}`);
  if (judged) {
    e.run++;
    e.got += judged.y;
    e.rsSq += (judged.rsC - judged.y) ** 2;
    e.wSq += (MAP(judged) - judged.y) ** 2;
  }
}
say(`multi-label: ${ORDER.map(f => `${f} ${multi[f]}`).join(', ')}`);
say('first in order (ownIce, tank, money, toll, stopper, rest): class | n | passOdds higher | servers | run next turn: n, got in, Brier passOdds vs walk');
for (const [c, e] of Object.entries(first)) say(`  ${c.padEnd(8)} ${String(e.n).padStart(6)} | ${e.up} | ${JSON.stringify(e.servers)} | run ${e.run}, got in ${r(e.got / Math.max(1, e.run), 2)}, Brier ${r(e.rsSq / Math.max(1, e.run))} vs ${r(e.wSq / Math.max(1, e.run))}`);
summary.disagreements.multi = multi;
summary.disagreements.first = first;

// ---------------------------------------------------------------------------------------------- 3. cliffs' presence
const corpBoards = boards.filter(b => b.side === 'corp');
const f139 = corpBoards.filter(b => (b.f139 ?? []).some(x => x.ice[1] - x.ice[0] > 5));
const f139any = corpBoards.filter(b => (b.f139 ?? []).length);
const jumps = corpBoards.flatMap(b => (b.f139 ?? []).map(x => x.ice[1] - x.ice[0]));
say(`\n## 3. Cliffs' presence`);
say(`F139: Corp boards ${corpBoards.length}; with an iced remote holding a non-agenda card ${f139any.length}; with its ice worth jumping over 5 if the root empties ${f139.length} (${r((100 * f139.length) / Math.max(1, corpBoards.length), 1)}% of Corp boards, in ${new Set(f139.map(b => b.src)).size} sources); mean jump ${r(jumps.reduce((s, x) => s + x, 0) / Math.max(1, jumps.length), 2)}, max ${r(Math.max(0, ...jumps), 1)}`);
const runnerBoards = boards.filter(b => b.side === 'runner');
const rj = (b, i, j) => (b.r162 ?? []).some(x => Math.abs(x.w[i] - x.w[j]) > 5);
const r162r = runnerBoards.filter(b => rj(b, 0, 1));
const r162c = runnerBoards.filter(b => rj(b, 2, 3));
const cardsHit = {};
for (const b of runnerBoards) for (const x of b.r162 ?? []) if (Math.abs(x.w[0] - x.w[1]) > 5 || Math.abs(x.w[2] - x.w[3]) > 5) cardsHit[x.c] = (cardsHit[x.c] ?? 0) + 1;
say(`R-162: Runner boards ${runnerBoards.length}; an ice's worth moving over 5 with one click fewer: viewer runner ${r162r.length} (${r((100 * r162r.length) / Math.max(1, runnerBoards.length), 1)}%), viewer corp ${r162c.length} (${r((100 * r162c.length) / Math.max(1, runnerBoards.length), 1)}%); by card ${JSON.stringify(cardsHit)}`);
summary.cliffs = { corpBoards: corpBoards.length, f139Boards: f139.length, runnerBoards: runnerBoards.length, r162Runner: r162r.length, r162Corp: r162c.length, cardsHit };

console.log(lines.join('\n'));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(summary, null, 1));
