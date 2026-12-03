#!/usr/bin/env node
// R-C2 Part 4b bar 3b: sums scripts/archive/runner-rework/rc2/part4b-turns.ts (brief netrunner-ai/runner-rework/briefs/
// rc2-part4b-dominated.md rev 2, S1). A turn is the unit, its seeds averaged; SEs are clustered by game.
// Pass (written before the run): the branch's "credit click while a usable loaded Telework is left unused" turns are not
// above the base's "Telework left loaded" turns by more than 2 SE, and end money (pool + hosted) is not below the base's
// by more than 2 SE.
//   node scripts/archive/runner-rework/rc2/part4b-turns-sum.mjs <dir of shard outputs> [more dirs]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(json|txt|out|jsonl|log)$/.test(f)) files.push(p);
  }
};
for (const d of process.argv.slice(2)) walk(d);
const L = [];
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    try {
      L.push(JSON.parse(line));
    } catch {
      /* a cut line */
    }
  }
const P = (...a) => console.log(...a);
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : String(x));
const f3 = x => (Number.isFinite(x) ? x.toFixed(3) : String(x));
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
/** Mean of per-turn values and its SE clustered by game. items: {g, v}. */
function cl(items) {
  const n = items.length;
  if (!n) return { m: NaN, se: NaN, n };
  const m = mean(items.map(x => x.v));
  const by = new Map();
  for (const x of items) by.set(x.g, (by.get(x.g) ?? 0) + (x.v - m));
  const ss = [...by.values()].reduce((a, r) => a + r * r, 0);
  return { m, se: by.size > 1 ? Math.sqrt((ss * by.size) / (by.size - 1)) / n : NaN, n };
}
const fmt = c => `${f3(c.m)} ± ${f3(c.se)}`;

const turns = L.filter(x => x.kind === 't');
const errs = L.filter(x => x.kind === 'err' || x.kind === 'error');
const deals = L.filter(x => x.kind === 'deal');
P(`shards started ${L.filter(x => x.kind === 'start').length}, done ${L.filter(x => x.kind === 'done').length}; deals ${deals.length} (skipped, no Telework: ${deals.filter(d => d.skipped).length}); fire turns ${turns.length}; errors ${errs.length}`);
for (const e of errs.slice(0, 5)) P('  err', e.where ?? '', e.src, e.T ?? '', String(e.error).split('\n')[0]);

const avg = (rs, f) => mean(rs.map(f));
const M = {
  teleUsed: r => +(r.tele > 0),
  creditClicks: r => r.credit,
  creditLeft: r => +r.creditLeft,
  left: r => +(r.left > 0),
  money: r => r.money,
  cards: r => r.cards,
};
const GROUPS = [
  ['self-play', t => t.who === 'play'],
  ['  batch g1', t => t.who === 'play' && t.pool === 'batch'],
  ['  NRDB g1', t => t.who === 'play' && t.pool === 'nrdb'],
  ["people's boards", t => t.who === 'people'],
  ['ours on a person', t => t.who === 'aiOnHuman'],
];
P('\n## Per fire turn (seeds averaged): base | branch | branch - base (paired), SE clustered by game');
for (const [name, f] of GROUPS) {
  const ts = turns.filter(f);
  if (!ts.length) continue;
  P(`${name}: ${ts.length} turns, ${new Set(ts.map(t => t.src)).size} games, ${ts[0].res.base.length} seeds`);
  for (const [k, fn] of Object.entries(M)) {
    const b = cl(ts.map(t => ({ g: t.src, v: avg(t.res.base, fn) })));
    const n = cl(ts.map(t => ({ g: t.src, v: avg(t.res.branch, fn) })));
    const d = cl(ts.map(t => ({ g: t.src, v: avg(t.res.branch, fn) - avg(t.res.base, fn) })));
    P(`  ${k.padEnd(13)} ${fmt(b)} | ${fmt(n)} | ${fmt(d)}${Number.isFinite(d.se) && d.se > 0 ? ` (${f2(d.m / d.se)} SE)` : ''}`);
  }
}

P('\n## The bar (self-play and people\'s boards together, and self-play alone)');
for (const [name, f] of [['all', t => t.who === 'play' || t.who === 'people'], ['self-play', t => t.who === 'play']]) {
  const ts = turns.filter(f);
  if (!ts.length) continue;
  // (a) branch's credit-click-with-Telework-left turns against base's Telework-left turns, paired by turn
  const a = cl(ts.map(t => ({ g: t.src, v: avg(t.res.branch, M.creditLeft) - avg(t.res.base, M.left) })));
  const m = cl(ts.map(t => ({ g: t.src, v: avg(t.res.branch, M.money) - avg(t.res.base, M.money) })));
  const passA = !(a.m > 2 * a.se);
  const passM = !(m.m < -2 * m.se);
  P(`${name}: (a) branch creditLeft - base left = ${fmt(a)} -> ${passA ? 'pass' : 'FAIL'}; (b) end money branch - base = ${fmt(m)} -> ${passM ? 'pass' : 'FAIL'}; bar 3b ${passA && passM ? 'PASS' : 'FAIL'}`);
}

P('\n## Turns where the branch leaves a loaded Telework unused after a credit click (seed 0), with the base turn');
{
  const ts = turns.filter(t => t.res.branch[0]?.creditLeft).slice(0, 12);
  for (const t of ts) P(`  ${t.src} T${t.T} cl${t.clicks} cr${t.credits} tele${JSON.stringify(t.loaded)}: base ${t.res.base[0].moves} (money ${t.res.base[0].money}, left ${t.res.base[0].left}) | branch ${t.res.branch[0].moves} (money ${t.res.branch[0].money}, left ${t.res.branch[0].left})`);
  P(`  (${turns.filter(t => t.res.branch.some(r => r.creditLeft)).length} turns with one at some seed; base: ${turns.filter(t => t.res.base.some(r => r.creditLeft)).length})`);
}
