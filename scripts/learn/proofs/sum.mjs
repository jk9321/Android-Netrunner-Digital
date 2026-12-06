// Learned round 1 part 1 proofs: sums the ai-script outputs (one JSON row a line) of audit.ts, order.ts, cold.ts and
// live.ts, and compares two deals.json files (proofs 1 and 2: the turn records cr/sc, RULE-BASELINES).
//   node scripts/learn/proofs/sum.mjs audit|order|cold|time|ship-time <out dir or files...>
//   node scripts/learn/proofs/sum.mjs live <out dir or files...>     (reads src/ai/params.ts's sides through the rows' ids)
//   node scripts/learn/proofs/sum.mjs deals <a.deals.json> <b.deals.json>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [kind, ...paths] = process.argv.slice(2);
const files = paths.flatMap(p => (statSync(p).isDirectory() ? readdirSync(p).filter(f => /\.(txt|json)$/.test(f)).map(f => join(p, f)) : [p]));
const rows = () => files.flatMap(f => readFileSync(f, 'utf8').split('\n').filter(l => l.startsWith('{')).map(l => JSON.parse(l)));
const print = x => console.log(JSON.stringify(x, null, 1));

if (kind === 'audit') {
  const r = rows();
  const deals = r.filter(x => x.kind === 'deal');
  const total = {};
  for (const d of deals) for (const [k, v] of Object.entries(d)) if (v && typeof v === 'object' && 'checked' in v) {
    total[k] ??= { checked: 0, wrong: 0 };
    total[k].checked += v.checked;
    total[k].wrong += v.wrong;
  }
  print({ deals: deals.length, runnerTuned: deals.filter(d => d.tuned === 'runner').length, corpTuned: deals.filter(d => d.tuned === 'corp').length, errors: r.filter(x => x.kind === 'error'), total, wrongDeals: deals.filter(d => Object.values(d).some(v => v && typeof v === 'object' && v.wrong > 0)).map(d => d.seed) });
} else if (kind === 'order') {
  const r = rows().filter(x => x.kind === 'order');
  const key = x => JSON.stringify([x.winner, x.turns, x.cr, x.sc]);
  const out = [];
  for (const seed of [...new Set(r.map(x => x.seed))]) {
    const m = mode => r.find(x => x.seed === seed && x.mode === mode);
    out.push({ seed, bAfterA: m('AB') && m('B') ? key(m('AB')) === key(m('B')) : null, aAfterB: m('BA') && m('A') ? key(m('BA')) === key(m('A')) : null, aDiffersFromB: m('A') && m('B') ? key(m('A')) !== key(m('B')) : null });
  }
  print({ processes: r.length, deals: out, failures: out.filter(x => x.bAfterA !== true || x.aAfterB !== true).length });
} else if (kind === 'cold') {
  const r = rows().filter(x => x.kind === 'cold');
  const asked = r.filter(x => !x.none);
  print({ pieces: r.length, decisions: asked.length, same: asked.filter(x => x.same).length, differ: asked.filter(x => !x.same), none: r.filter(x => x.none).length, bySide: { corp: asked.filter(x => x.side === 'corp').length, runner: asked.filter(x => x.side === 'runner').length } });
} else if (kind === 'time') {
  const r = rows().filter(x => x.kind === 'time');
  const play = r.reduce((n, x) => n + x.play.secs, 0);
  const training = r.reduce((n, x) => n + x.training.secs, 0);
  const d = r.map(x => x.training.secs - x.play.secs);
  const mean = d.reduce((a, b) => a + b, 0) / d.length;
  const se = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / (d.length - 1) / d.length);
  print({ deals: r.length, playSecs: +(play / r.length).toFixed(2), trainingSecs: +(training / r.length).toFixed(2), costPct: +((100 * (training - play)) / play).toFixed(2), pairedDiffSecs: +mean.toFixed(2), se: +se.toFixed(2), differentGames: r.filter(x => x.play.key !== x.training.key).map(x => x.seed) });
} else if (kind === 'ship-time') {
  // Part 7 P3 (ship-time.ts). Rev 2 (coordinator 12-06): GATE the Runner's own decision time (mean ms per decision within
  // +25% of base; no game over 600 s of Runner time); REPORT Corp time by deck, game time, per-decision quantiles per side
  // and the five worst seeds per side, each with and without the Topan and Tadpole deals (EXCLUDE env, comma deck ids).
  const all = rows().filter(x => x.kind === 'ship-time');
  const arms = ['base', 'null', 'shipped'].filter(a => all.every(x => x[a]));
  const excluded = (process.env.EXCLUDE ?? 'vp-they-are-huge-with-it,nrdb-tadpole-of-wealth').split(',');
  const q = (v, p) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  const r2 = x => +x.toFixed(2);
  const pick = (x, arm, side) => (side === 'runnerMain' ? x[arm].runner.main : x[arm][side]);
  const sideStats = (r, arm, side) => {
    const list = r.flatMap(x => pick(x, arm, side).list).sort((a, b) => a - b);
    const ms = r.reduce((n, x) => n + pick(x, arm, side).ms, 0), n = r.reduce((k, x) => k + pick(x, arm, side).n, 0);
    return { decisions: n, meanMs: r2(ms / n), median: q(list, 0.5), p90: q(list, 0.9), p99: q(list, 0.99), max: list[list.length - 1] };
  };
  const report = r => {
    const out = { deals: r.length, gameSecs: {}, perDecision: {} };
    for (const arm of arms) {
      out.gameSecs[arm] = r2(r.reduce((n, x) => n + x[arm].secs, 0) / r.length);
      out.perDecision[arm] = { runner: sideStats(r, arm, 'runner'), runnerMain: sideStats(r, arm, 'runnerMain'), corp: sideStats(r, arm, 'corp') };
    }
    if (arms.includes('shipped')) {
      const pct = side => r2((100 * (out.perDecision.shipped[side].meanMs - out.perDecision.base[side].meanMs)) / out.perDecision.base[side].meanMs);
      out.runnerMeanPct = pct('runner');
      out.runnerMainMeanPct = pct('runnerMain');
      out.corpMeanPct = pct('corp');
      out.gamePct = r2((100 * (out.gameSecs.shipped - out.gameSecs.base)) / out.gameSecs.base);
    }
    return out;
  };
  const withAll = report(all);
  const without = report(all.filter(x => !excluded.includes(x.runnerDeck) && !excluded.includes(x.corpDeck)));
  const sideSecs = (x, arm, side) => x[arm][side].ms / 1000;
  const worst = side => [...all].sort((a, b) => sideSecs(b, 'shipped', side) - sideSecs(a, 'shipped', side)).slice(0, 5)
    .map(x => ({ seed: x.seed, corp: x.corpDeck, runner: x.runnerDeck, baseSecs: r2(sideSecs(x, 'base', side)), shippedSecs: r2(sideSecs(x, 'shipped', side)), decisions: [x.base[side].n, x.shipped[side].n], maxMs: Math.max(...x.shipped[side].list) }));
  const corpByDeck = {};
  for (const x of all) for (const arm of ['base', 'shipped']) {
    const d = (corpByDeck[x.corpDeck] ??= { deals: 0, base: { ms: 0, n: 0 }, shipped: { ms: 0, n: 0 } });
    if (arm === 'base') d.deals++;
    d[arm].ms += x[arm].corp.ms;
    d[arm].n += x[arm].corp.n;
  }
  const capByDeck = {};
  for (const x of all) for (const arm of ['base', 'shipped']) {
    const d = (capByDeck[x.runnerDeck] ??= { base: { work: 0, capped: 0 }, shipped: { work: 0, capped: 0 } });
    d[arm].work += x[arm].runnerCap?.work ?? 0;
    d[arm].capped += x[arm].runnerCap?.capped ?? 0;
  }
  const share = c => (c.work ? r2((100 * c.capped) / c.work) : null);
  const capTotal = arm => Object.values(capByDeck).reduce((t, d) => ({ work: t.work + d[arm].work, capped: t.capped + d[arm].capped }), { work: 0, capped: 0 });
  const runnerOver600 = all.filter(x => sideSecs(x, 'shipped', 'runner') > 600).map(x => ({ seed: x.seed, secs: r2(sideSecs(x, 'shipped', 'runner')) }));
  print({
    gate: { runnerMeanPct: withAll.runnerMeanPct, runnerMainMeanPct: withAll.runnerMainMeanPct, allAsksPass: withAll.runnerMeanPct <= 25, mainPass: withAll.runnerMainMeanPct <= 25, runnerOver600 },
    runnerCappedPct: { base: share(capTotal('base')), shipped: share(capTotal('shipped')), byRunnerDeck: Object.fromEntries(Object.entries(capByDeck).map(([k, d]) => [k, { base: share(d.base), shipped: share(d.shipped), shippedDecisions: d.shipped.work }])) },
    all: withAll,
    [`without ${excluded.join('+')}`]: without,
    worstRunner: worst('runner'),
    worstCorp: worst('corp'),
    corpByDeck: Object.fromEntries(Object.entries(corpByDeck).map(([k, d]) => [k, { deals: d.deals, baseMs: r2(d.base.ms / d.base.n), shippedMs: r2(d.shipped.ms / d.shipped.n), baseSecsPerGame: r2(d.base.ms / 1000 / d.deals), shippedSecsPerGame: r2(d.shipped.ms / 1000 / d.deals) }])),
    shippedDifferentGames: all.filter(x => x.shipped.key !== x.base.key).length,
  });
} else if (kind === 'live') {
  const r = rows().filter(x => x.kind === 'live');
  const ids = r[0].ids;
  const sum = role => ids.map((_, i) => r.reduce((n, x) => n + x.counts[role][i], 0));
  const roles = ['activeCorp', 'activeRunner', 'publishedCorp', 'publishedRunner'];
  const s = Object.fromEntries(roles.map(k => [k, sum(k)]));
  const src = readFileSync('src/ai/params.ts', 'utf8');
  const sidesOf = id => JSON.parse((src.match(new RegExp(`id: "${id}", rows: \\[[^\\]]*\\], sides: (\\[[^\\]]*\\])`)) ?? [, '[]'])[1]);
  const table = ids.map((id, i) => ({ id, sides: sidesOf(id), activeCorp: s.activeCorp[i], activeRunner: s.activeRunner[i], publishedCorp: s.publishedCorp[i], publishedRunner: s.publishedRunner[i] }));
  const dead = table.filter(t => t.sides.some(side => t[side === 'corp' ? 'activeCorp' : 'activeRunner'] === 0)).map(t => ({ id: t.id, sides: t.sides, activeCorp: t.activeCorp, activeRunner: t.activeRunner }));
  const outside = table.filter(t => t.sides.length < 2 && ((!t.sides.includes('corp') && t.activeCorp > 0) || (!t.sides.includes('runner') && t.activeRunner > 0))).map(t => ({ id: t.id, sides: t.sides, activeCorp: t.activeCorp, activeRunner: t.activeRunner }));
  print({ processes: r.length, games: r.reduce((n, x) => n + x.games, 0), crashed: r.reduce((n, x) => n + x.crashed, 0), vectorEntriesWithNoReads: dead, readOutsideItsVector: outside, neverRead: table.filter(t => roles.every(k => t[k] === 0)).map(t => t.id) });
  if (process.env.TABLE) for (const t of table) console.log([t.id, t.sides.join('+') || '-', t.activeCorp, t.activeRunner, t.publishedCorp, t.publishedRunner].join(','));
} else if (kind === 'deals') {
  const [a, b] = files.map(f => JSON.parse(readFileSync(f, 'utf8')));
  const list = x => (Array.isArray(x) ? x : x.deals ?? Object.values(x));
  const key = d => JSON.stringify([d.winner, d.cr, d.sc, !!d.crashed]);
  const bySeed = new Map(list(b).map(d => [`${d.seed}|${d.corpDeck}|${d.runnerDeck}`, d]));
  let same = 0;
  const differ = [];
  const missing = [];
  for (const d of list(a)) {
    const o = bySeed.get(`${d.seed}|${d.corpDeck}|${d.runnerDeck}`);
    if (!o) missing.push(d.seed);
    else if (key(d) === key(o)) same++;
    else differ.push(d.seed);
  }
  print({ a: list(a).length, b: list(b).length, same, differ, missing, crashedA: list(a).filter(d => d.crashed).length, crashedB: list(b).filter(d => d.crashed).length });
} else throw new Error('sum.mjs: audit | order | cold | time | ship-time | live | deals');
