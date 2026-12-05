// The Dividends lockstep (brief netrunner-ai/fixes/dividends/brief.md rev 1, bar 1): sums scripts/dividends/lockstep.ts.
//   node scripts/dividends/lockstep-sum.mjs <dir with the shard .txt files> [--json out.json]
// Reads, per pool and over all: decisions and moved picks per kind, each moved pick tagged 'dividends', 'installed',
// 'sameTurn' or 'other' (bar: 0), the non-'dividends' ones by card or action type; the pool count (main boards with a
// Dividends agenda at or past its requirement and an advance legal: parent pick > tip pick); the Dividends discard-phase
// answers (card:useful|nothing:parent>tip); each game's Dividends facts, the parent's played game against the tip's own
// game of the same deal (scores, counters per score, uses on nothing, counters left at game end); the time per decision
// tip against parent (the deal the unit for the SE), the slowest single decision per kind; copy check, errors, cuts.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const dir = args[0];
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt')) files.push(p);
  }
};
walk(dir);
const rows = [];
for (const f of files)
  for (const l of readFileSync(f, 'utf8').split('\n'))
    if (l.startsWith('{"kind"'))
      try {
        rows.push(JSON.parse(l));
      } catch {
        /* a cut line */
      }
const deals = rows.filter(r => r.kind === 'deal');
const errors = rows.filter(r => r.kind === 'error' || r.kind === 'fatal');
const cuts = rows.filter(r => r.kind === 'cut');
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : '-');
const f3 = x => (Number.isFinite(x) ? x.toFixed(3) : '-');

function sum(ds) {
  const by = {};
  const moved = {};
  const perDeal = [];
  let divBoards = 0;
  const atReq = {};
  const answers = {};
  const about = {};
  const games = [];
  const facts = { play: { games: 0, scores: 0, placed: 0, uses: 0, usesOnNothing: 0, left: 0 }, tip: { games: 0, scores: 0, placed: 0, uses: 0, usesOnNothing: 0, left: 0 } };
  let copy = 0;
  for (const d of ds) {
    let p = 0;
    let t = 0;
    for (const [k, v] of Object.entries(d.dec)) {
      const b = (by[k] ??= { n: 0, parentMs: 0, tipMs: 0, parentMax: 0, tipMax: 0 });
      b.n += v.n;
      b.parentMax = Math.max(b.parentMax, v.parentMax ?? 0);
      b.tipMax = Math.max(b.tipMax, v.tipMax ?? 0);
      b.parentMs += v.parentMs;
      b.tipMs += v.tipMs;
      p += v.parentMs;
      t += v.tipMs;
    }
    for (const [k, n] of Object.entries(d.diffBy)) moved[k] = (moved[k] ?? 0) + n;
    divBoards += d.divBoards ?? 0;
    for (const [k, n] of Object.entries(d.atReq ?? {})) atReq[k] = (atReq[k] ?? 0) + n;
    for (const [k, n] of Object.entries(d.answers ?? {})) answers[k] = (answers[k] ?? 0) + n;
    // Both games of a deal counted only when the tip's game was played (the same deals on both sides)
    if (d.playDivs && d.tipDivs)
      for (const [side, g] of [['play', d.playDivs], ['tip', d.tipDivs]]) {
        const F = facts[side];
        F.games++;
        for (const k of ['scores', 'placed', 'uses', 'usesOnNothing', 'left']) F[k] += g[k] ?? 0;
      }
    for (const [k, n] of Object.entries(d.otherBy ?? {})) about[k] = (about[k] ?? 0) + n;
    if (d.nDiff) games.push(`${d.pool}:${d.seed ?? d.file} ${JSON.stringify(d.diffBy)}`);
    copy += d.copyDiff ?? 0;
    if (p > 0) perDeal.push({ p, t, moved: d.nDiff });
  }
  const P = perDeal.reduce((a, x) => a + x.p, 0);
  const Tt = perDeal.reduce((a, x) => a + x.t, 0);
  const r = Tt / P;
  const n = perDeal.length;
  const resid = perDeal.map(x => x.t - r * x.p);
  const se = n > 1 ? Math.sqrt((n / (n - 1)) * resid.reduce((a, e) => a + e * e, 0)) / P : NaN;
  const m = perDeal.map(x => x.moved);
  const mean = m.reduce((a, x) => a + x, 0) / Math.max(1, n);
  const mse = n > 1 ? Math.sqrt(m.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1) / n) : NaN;
  const med = xs => {
    const v = [...xs].sort((a, b) => a - b);
    return v.length ? v[Math.floor((v.length - 1) / 2)] : NaN;
  };
  return { by, moved, about, games, divBoards, atReq, answers, facts, copy, perGame: { mean, se: mse }, time: { ratio: r, se, deals: n } };
}

const pools = [...new Set(deals.map(d => d.pool))].sort();
const report = { deals: deals.length, errors: errors.length, cuts: cuts.length, late: deals.filter(d => d.late).length, pools: {}, all: null };
const lines = [];
for (const p of [...pools, 'all']) {
  const ds = p === 'all' ? deals : deals.filter(d => d.pool === p);
  const s = sum(ds);
  if (p === 'all') report.all = s;
  else report.pools[p] = s;
  lines.push(`\n## ${p}: ${ds.length} deals; moved picks ${f3(s.perGame.mean)} ± ${f3(s.perGame.se)} a game; Dividends boards asked ${s.divBoards}; copy check ${s.copy}`);
  lines.push(`pool count, main boards with a Dividends agenda at/past its requirement and an advance legal (parent>tip): ${JSON.stringify(s.atReq)}`);
  lines.push(`Dividends discard answers (card:useful|nothing:parent>tip): ${JSON.stringify(s.answers)}`);
  for (const side of ['play', 'tip']) {
    const F = s.facts[side];
    lines.push(`${side === 'play' ? "parent's played games" : "tip's own games"} (${F.games}): Dividends scores ${F.scores}, counters placed ${F.placed} (${f2(F.placed / Math.max(1, F.scores))} a score), uses ${F.uses} (on nothing ${F.usesOnNothing}), counters left at game end ${F.left}`);
  }
  lines.push(`moved, not on a 'dividends' board, by card or action: ${JSON.stringify(s.about)}`);
  lines.push(`games with moved picks (${s.games.length}): ${s.games.slice(0, 40).join('; ')}`);
  lines.push(`time tip/parent ${f2(100 * (s.time.ratio - 1))}% ± ${f2(100 * s.time.se)} (SE, the deal the unit)`);
  lines.push('| kind | decisions | parent ms/dec | tip ms/dec | time | parent worst ms | tip worst ms |');
  lines.push('|---|--:|--:|--:|--:|--:|--:|');
  for (const [k, b] of Object.entries(s.by).sort()) lines.push(`| ${k} | ${b.n} | ${f2(b.parentMs / b.n)} | ${f2(b.tipMs / b.n)} | ${f2(100 * (b.tipMs / b.parentMs - 1))}% | ${b.parentMax} | ${b.tipMax} |`);
  lines.push(`moved by kind and board: ${JSON.stringify(s.moved)}`);
}
const moved = deals.flatMap(d => d.diffs.map(x => ({ pool: d.pool, seed: d.seed, file: d.file, ...x })));
console.log(`Dividends lockstep: ${report.deals} deals, ${report.errors} errors, ${report.cuts} cuts, ${report.late} late`);
console.log(lines.join('\n'));
console.log(`\n## Moved picks (bar: every one 'dividends', 'installed' or 'sameTurn'; 'other' 0): ${moved.length} kept`);
for (const x of moved.slice(0, 20)) console.log(JSON.stringify(x));
if (errors.length) {
  console.log('\n## Errors');
  for (const e of errors.slice(0, 10)) console.log(JSON.stringify(e).slice(0, 500));
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 1));
