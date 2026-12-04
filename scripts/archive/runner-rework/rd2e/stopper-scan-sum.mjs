#!/usr/bin/env node
/**
 * Sums stopper-scan.ts output (one or more files or directories of shard logs; lines that are not JSON are skipped).
 * Per pool, base (the first tree) vs tip (the second): per-game means with SE (the deal is the unit), and the paired
 * difference tip - base on the deals both trees finished, with its SE. Rates (the Corp's win rate, the idle share of
 * stopper turns) are given with their SE too.
 *   node scripts/archive/runner-rework/rd2e/stopper-scan-sum.mjs <file|dir> ...
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = p => {
  if (statSync(p).isDirectory()) for (const f of readdirSync(p)) walk(join(p, f));
  else files.push(p);
};
for (const a of process.argv.slice(2)) walk(a);
if (!files.length) throw new Error('usage: stopper-scan-sum.mjs <file|dir> ...');

const games = [];
const other = { error: 0, cut: 0, fatal: 0, start: 0, end: 0 };
let trees = null;
const seen = new Set();
for (const f of files) {
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const i = line.indexOf('{"kind"');
    if (i < 0) continue;
    let x;
    try {
      x = JSON.parse(line.slice(i));
    } catch {
      continue;
    }
    if (x.kind === 'start') trees ??= x.trees;
    if (x.kind !== 'game') {
      if (x.kind in other) other[x.kind]++;
      if (x.kind === 'error' || x.kind === 'fatal') console.error(`${x.kind} ${x.pool ?? ''}:${x.seed ?? ''} ${String(x.error).split('\n')[0]}`);
      continue;
    }
    const key = `${x.pool}:${x.tree}:${x.seed}`;
    if (seen.has(key)) continue;
    seen.add(key);
    games.push(x);
  }
}
if (!trees) trees = [...new Set(games.map(g => g.tree))];
const [BASE, TIP] = trees;
const short = t => t.slice(0, 8);

const mean = a => (a.length ? a.reduce((s, v) => s + v, 0) / a.length : NaN);
const se = a => {
  if (a.length < 2) return NaN;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / (a.length - 1) / a.length);
};
const f = (x, d = 3) => (Number.isFinite(x) ? x.toFixed(d) : '-');
const ms = a => `${f(mean(a))} ± ${f(se(a))}`;
const sum = a => a.reduce((s, v) => s + v, 0);

/** Reads per game, by name. */
const B1001 = /^B-1001/;
const READS = {
  'Corp win (rate)': g => (g.winner === 'corp' ? 1 : 0),
  turns: g => g.turns,
  'runs (all)': g => g.runs,
  '(a) stopper-ended runs': g => g.stopEnds.length,
  '(a) ... with a click or credit spent past the run click': g => g.stopEnds.filter(e => e.clicks + e.credits > 0).length,
  '(b) clicks spent in stopper-ended runs': g => sum(g.stopEnds.map(e => e.clicks)),
  '(b) credits spent in stopper-ended runs': g => sum(g.stopEnds.map(e => e.credits)),
  "(c) agendas scored from a covered server the Runner didn't run": g => g.scoredUnrun,
  "(c') HQ+R&D runs": g => g.hqRdRuns,
  "(c') HQ+R&D breaches": g => g.hqRdBreaches,
  "(c') HQ+R&D accesses": g => g.hqRdAccesses,
  '(d) steals past a usable stopper (not B-1001 only)': g => g.steals.filter(s => s.stoppers.some(c => !B1001.test(c))).length,
  '(d) steals past B-1001 only (E3)': g => g.steals.filter(s => s.stoppers.every(c => B1001.test(c))).length,
  '(e) Runner turns with a usable stopper': g => g.stopperTurns,
  '(e) ... of them with no run': g => g.idleStopperTurns,
  '(f) bait: rerun after a stopper end, reached': g => g.bait.reached,
  '(f) bait: rerun after a stopper end, not reached': g => g.bait.notReached,
  'S2: same server after a failed run, first ended by ETR': g => g.failedThenSame.etr,
  'S2: same server after a failed run, first ended by a stopper': g => g.failedThenSame.stopper,
  'S2: same server after a failed run, first jacked out': g => g.failedThenSame.jackOut,
};
const ALARM = {
  'Alarm Clock HQ runs': g => g.alarm.runs,
  'Alarm Clock steals': g => g.alarm.steals,
  'Corp ice installed on HQ': g => g.hqIceInstalls,
  'agendas scored the turn installed': g => g.scoredSameTurn,
};

const out = [];
const p = s => out.push(s);
const flags = [];

function table(title, set, reads) {
  const by = t => new Map(set.filter(g => g.tree === t).map(g => [g.seed, g]));
  const b = by(BASE);
  const t = by(TIP);
  const both = [...b.keys()].filter(k => t.has(k));
  p(`\n#### ${title}: base ${b.size} games, tip ${t.size}, paired ${both.length}\n`);
  p(`| read (per game) | base ${short(BASE)} | tip ${short(TIP)} | tip - base (paired) |`);
  p('|---|---|---|---|');
  const res = {};
  for (const [name, fn] of Object.entries(reads)) {
    const d = both.map(k => fn(t.get(k)) - fn(b.get(k)));
    res[name] = { d: mean(d), se: se(d) };
    p(`| ${name} | ${ms([...b.values()].map(fn))} | ${ms([...t.values()].map(fn))} | ${ms(d)} |`);
  }
  return res;
}

function byCard(title, set, pick) {
  const count = t => {
    const m = new Map();
    for (const g of set.filter(x => x.tree === t)) for (const [k, v] of pick(g)) m.set(k, (m.get(k) ?? [0, 0, 0]).map((s, i) => s + v[i]));
    return m;
  };
  const b = count(BASE);
  const t = count(TIP);
  const keys = [...new Set([...b.keys(), ...t.keys()])].sort();
  if (!keys.length) return p(`\n${title}: none on either tree.`);
  p(`\n${title}\n`);
  p(`| card | base: n, clicks, credits | tip: n, clicks, credits |`);
  p('|---|---|---|');
  for (const k of keys) p(`| ${k} | ${(b.get(k) ?? [0, 0, 0]).join(', ')} | ${(t.get(k) ?? [0, 0, 0]).join(', ')} |`);
}

const pools = [...new Set(games.map(g => g.pool))].sort();
p(`# stopper-scan sum: base ${BASE} vs tip ${TIP}`);
p(`\nGames read: ${games.length}; errors ${other.error}, cuts ${other.cut}, fatal ${other.fatal}; shards started ${other.start}, ended ${other.end}.`);
for (const pool of [...pools, ...(pools.length > 1 ? ['all'] : [])]) {
  const set = pool === 'all' ? games : games.filter(g => g.pool === pool);
  const key = g => `${g.pool}:${g.seed}`;
  // Pair on pool and seed: renumber seeds in 'all'
  const ren = pool === 'all' ? set.map(g => ({ ...g, seed: key(g) })) : set;
  p(`\n## Pool ${pool}`);
  const all = table('All games', ren, READS);
  const leo = ren.filter(g => g.leo);
  const leoRes = leo.length ? table('LEO decks (Agency, Totes Undefeated Leo)', leo, READS) : null;
  table('Games without a LEO Corp', ren.filter(g => !g.leo), { 'Corp win (rate)': READS['Corp win (rate)'] });
  const idle = t => {
    const s = ren.filter(g => g.tree === t);
    const n = sum(s.map(g => g.stopperTurns));
    const k = sum(s.map(g => g.idleStopperTurns));
    const r = n ? k / n : NaN;
    return `${k}/${n} = ${f(r)} ± ${f(n ? Math.sqrt((r * (1 - r)) / n) : NaN)}`;
  };
  p(`\n(e) idle share of stopper turns (turn-level rate): base ${idle(BASE)}, tip ${idle(TIP)}.`);
  byCard('(a)/(b) stopper-ended runs by card (runs, clicks, credits spent past the run click)', ren, g =>
    g.stopEnds.map(e => [e.card, [1, e.clicks, e.credits]])
  );
  byCard('(d) steals past a usable stopper at approach, by card (n = steals the card stood at)', ren, g =>
    g.steals.flatMap(s => s.stoppers.map(c => [c, [1, 0, 0]]))
  );
  const al = ren.filter(g => g.alarm.installed);
  if (al.length) table('2d: games with Alarm Clock installed', al, ALARM);
  else p('\n2d: no game with Alarm Clock installed.');
  // Flags: a lock-out in (c') or (e), a jump in ETR reruns
  if (pool !== 'all') {
    const jump = (r, name, sign, why) => {
      const x = r?.[name];
      if (x && Number.isFinite(x.se) && sign * x.d > 2 * x.se && Math.abs(x.d) > 0) flags.push(`${pool}: ${why}: ${name} ${f(x.d)} ± ${f(x.se)} a game (paired)`);
    };
    for (const [r, w] of [
      [all, 'all games'],
      [leoRes, 'LEO decks'],
    ]) {
      jump(r, "(c') HQ+R&D runs", -1, `${w}, fewer HQ/R&D runs`);
      jump(r, "(c') HQ+R&D accesses", -1, `${w}, fewer HQ/R&D accesses`);
      jump(r, '(e) ... of them with no run', 1, `${w}, more idle stopper turns`);
      jump(r, 'S2: same server after a failed run, first ended by ETR', 1, `${w}, more ETR reruns`);
    }
  }
}
// The batch alarm 'known remote run for nothing', per tree (every tree read, not only the first two)
p(`\n## The batch alarm 'known remote run for nothing', by what the run was`);
for (const pool of pools) {
  for (const tree of [...new Set(games.filter(g => g.pool === pool).map(g => g.tree))]) {
    const set = games.filter(g => g.pool === pool && g.tree === tree && g.remoteNothing);
    if (!set.length) continue;
    const ev = set.flatMap(g => g.remoteNothing.map(e => ({ ...e, seed: g.seed, corp: g.corp, runner: g.runner })));
    const cls = e =>
      e.after.includes('stopper') ? 'rerun after a stopper end (C1)'
      : e.after.includes('etr') ? 'rerun after an ETR end'
      : e.after.length ? 'again after a success or jack-out'
      : e.stoppersAtApproach.length ? 'first run, a usable stopper at approach (the Corp let it in)'
      : e.card ? `first run, run card ${e.card}`
      : `first run, plain, ${e.root}`;
    const by = new Map();
    for (const e of ev) by.set(cls(e), (by.get(cls(e)) ?? 0) + 1);
    p(`\n${pool} ${short(tree)}: ${ev.length} in ${new Set(ev.map(e => e.seed)).size} games of ${set.length} (${f((100 * ev.length) / set.length, 1)} per 100)`);
    for (const [k, v] of [...by].sort((a, b) => b[1] - a[1])) p(`- ${k}: ${v}`);
    for (const e of ev)
      p(`  - ${e.seed} T${e.turn} ${e.corp} v ${e.runner}: ${e.server} ${e.root} [${e.titles.join(', ')}]${e.card ? ' card ' + e.card : ''}; stoppers at approach [${e.stoppersAtApproach.join(', ')}]; earlier this turn [${e.after.join(', ')}]; spent ${e.spent.clicks}c/${e.spent.credits}cr`);
  }
}
// Detail: the reruns after a failed run, and the idle stopper turns (games that carry them)
const tally = (rows, key) => {
  const m = new Map();
  for (const r of rows) for (const k of [key(r)].flat()) m.set(k, (m.get(k) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join('; ');
};
p(`\n## Detail: reruns after a failed run, and idle stopper turns`);
for (const pool of pools) {
  for (const tree of [...new Set(games.filter(g => g.pool === pool).map(g => g.tree))]) {
    const set = games.filter(g => g.pool === pool && g.tree === tree && g.reruns);
    if (!set.length) continue;
    const rr = set.flatMap(g => g.reruns);
    const where = r => (/^remote/.test(r.server) ? 'remote' : r.server);
    p(`\n${pool} ${short(tree)}, ${set.length} games: ${rr.length} reruns after a failed run`);
    p(`- by first end, where, reached: ${tally(rr, r => `${r.first}/${where(r)}/${r.reached ? 'reached' : 'not'}`) || 'none'}`);
    p(`- run cards: ${tally(rr.filter(r => r.card), r => r.card) || 'none'}`);
    const idle = set.flatMap(g => g.idle);
    p(`- idle stopper turns ${idle.length}; stoppers standing (by card): ${tally(idle, t => [...new Set(Object.values(t.covered).flat())]) || 'none'}`);
    p(`- what the Runner did on them (actions, all turns summed): ${tally(idle.flatMap(t => Object.entries(t.acts).flatMap(([k, v]) => Array(v).fill(k))), x => x) || 'none'}`);
  }
}
console.log(`FLAGS: ${flags.length ? '\n- ' + flags.join('\n- ') : 'none (no read moved past 2 SE the wrong way)'}`);
console.log(out.join('\n'));
