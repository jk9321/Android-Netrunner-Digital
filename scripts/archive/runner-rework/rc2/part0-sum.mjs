#!/usr/bin/env node
// R-C2 Part 0: sums the shard outputs of scripts/runner-rework/rc2/part0.ts (RUN=log or RUN=arms) by the reading rules
// (netrunner-ai/runner-rework/r-c2/part0/reading-rules.md). Standard errors are per game (a game is the unit).
//   node scripts/archive/runner-rework/rc2/part0-sum.mjs <dir of shard outputs> [more dirs]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const files = [];
const walk = d => {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(json|txt|out|jsonl)$/.test(f)) files.push(p);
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
const by = k => L.filter(x => x.kind === k);
const P = (...a) => console.log(...a);
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : String(x));
const f3 = x => (Number.isFinite(x) ? x.toFixed(3) : String(x));
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}% (${a}/${b})` : `- (0/0)`);
const num = x => (typeof x === 'number' ? x : NaN);
const q = (xs, p) => {
  const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN;
};
const mean = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
/** A ratio with its standard error, clustered by game: items {g, n, d}. */
function ratio(items) {
  const per = new Map();
  for (const it of items) {
    const x = per.get(it.g) ?? { n: 0, d: 0 };
    x.n += it.n;
    x.d += it.d;
    per.set(it.g, x);
  }
  const gs = [...per.values()];
  const N = gs.reduce((a, b) => a + b.n, 0);
  const D = gs.reduce((a, b) => a + b.d, 0);
  const r = D ? N / D : NaN;
  const k = gs.length;
  const dbar = D / k;
  const v = k > 1 ? gs.reduce((a, g) => a + (g.n - r * g.d) ** 2, 0) / (k - 1) / k / dbar ** 2 : NaN;
  return { r, se: Math.sqrt(v), N, D, k };
}
const rtxt = x => `${f3(x.r)} ± ${f3(x.se)} (${x.N}/${x.D}, ${x.k} games)`;
const errs = L.filter(x => x.kind === 'err' || x.kind === 'error');
const deals = by('deal');
const starts = by('start');
const done = by('done');
P(`# R-C2 Part 0 sum (${files.length} files; ${starts.length} shards started, ${done.length} done; run ${starts[0]?.run ?? '?'})`);
P(`sources: ${deals.length} (${[...new Set(deals.map(d => d.pool))].map(p => `${p} ${deals.filter(d => d.pool === p).length}`).join(', ')}); errors ${errs.length}`);
for (const e of errs.slice(0, 5)) P(`  err ${e.where ?? ''} ${e.src ?? ''}: ${(e.error ?? '').split('\n')[0].slice(0, 160)}`);
const stopped = deals.filter(d => d.stopped);
if (stopped.length) P(`stopped human files: ${stopped.map(d => `${d.src} ${d.stopped}`).join('; ')}`);
const gamesOf = pool => deals.filter(d => d.pool === pool).length;
const whoPools = [
  ['play', x => x.who === 'play'],
  ['reply', x => x.who === 'reply'],
  ['aiOnHuman', x => x.who === 'aiOnHuman'],
];

// ------------------------------------------------------------------------------------------------ C1
const c1 = by('c1');
if (c1.length) {
  P('\n## C1, the scale log');
  for (const [who, sel] of whoPools) {
    const boards = c1.filter(sel);
    if (!boards.length) continue;
    const rows = boards.flatMap(b => b.rows.map(r => ({ ...r, g: b.src, T: b.T, who: b.who })));
    const runs = rows.filter(r => r.row === 'run' && !r.refused && !r.filtered && Number.isFinite(num(r.r1)));
    const evs = rows.filter(r => r.row === 'event' && !r.refused && !r.skipped && Number.isFinite(num(r.r1)));
    P(`\n### ${who}: ${boards.length} boards, ${runs.length} plain run rows (finite), ${rows.filter(r => r.filtered).length} filtered (W2's -click filter), ${rows.filter(r => r.refused).length} refused, ${evs.length} run-event rows`);
    // (i) 2a = r1 on plain runs
    const d = runs.map(r => num(r.a2) - num(r.r1));
    const agree = runs.filter(r => Math.abs(num(r.a2) - num(r.r1)) < 0.01);
    const oneClick = runs.filter(r => Math.abs(num(r.parts?.cl) + num(r.ta?.rClicks ?? 0)) < 0.01);
    P(`- 2a vs r1 (plain runs): equal within 0.01 on ${pct(agree.length, runs.length)}; a2 - r1 mean ${f3(mean(d))}, p5 ${f3(q(d, 0.05))}, p95 ${f3(q(d, 0.95))}; where the walk's click part equals the board's click term: ${pct(oneClick.filter(r => Math.abs(num(r.a2) - num(r.r1)) < 0.01).length, oneClick.length)} equal`);
    // (ii) other terms on the 2a board of a plain run
    const other = {};
    for (const r of runs) for (const k of Object.keys(r.ta ?? {})) if (k !== 'rClicks') other[k] = (other[k] ?? 0) + 1;
    P(`- 2a board, terms other than rClicks that move on plain run rows: ${Object.entries(other).map(([k, n]) => `${k} ${pct(n, runs.length)}`).join(', ') || 'none'}`);
    const ttl = {};
    for (const r of runs) for (const k of Object.keys(r.ta ?? {})) if (k !== 'rClicks') ttl[k] = (ttl[k] ?? []).concat(Math.abs(r.ta[k]));
    if (Object.keys(ttl).length) P(`  mean |value|: ${Object.entries(ttl).map(([k, xs]) => `${k} ${f3(mean(xs))}`).join(', ')}`);
    // 2b artefacts
    const withB = runs.filter(r => r.art);
    for (const k of ['rec', 'clk', 'ice']) {
      const hit = withB.filter(r => Math.abs(num(r.art[k])) > 0.01);
      P(`- 2b artefact ${k}: non-zero on ${pct(hit.length, withB.length)} of plain run rows; mean |value| where non-zero ${f3(mean(hit.map(r => Math.abs(num(r.art[k])))))}, max ${f3(Math.max(0, ...hit.map(r => Math.abs(num(r.art[k])))))}; games ${new Set(hit.map(r => r.g)).size}`);
    }
    const evB = evs.filter(r => r.art);
    for (const k of ['rec', 'clk', 'ice']) {
      const hit = evB.filter(r => Math.abs(num(r.art[k])) > 0.01);
      P(`  run-event rows ${k}: ${pct(hit.length, evB.length)}, mean |value| ${f3(mean(hit.map(r => Math.abs(num(r.art[k])))))}`);
    }
    const db = withB.map(r => num(r.b2) - num(r.r1));
    P(`- 2b vs r1 (plain runs): b2 - r1 mean ${f3(mean(db))}, p5 ${f3(q(db, 0.05))}, p95 ${f3(q(db, 0.95))}; |b2 - a2| > 0.01 on ${pct(withB.filter(r => Math.abs(num(r.b2) - num(r.a2)) > 0.01).length, withB.length)}`);
    // Known answer
    const ka = withB.filter(r => Math.abs(num(r.art.kaDev)) > 0.01);
    const sure = runs.filter(r => r.sure);
    P(`- known answer: kaDev non-zero on ${pct(ka.length, withB.length)} of plain run rows (max ${f3(Math.max(0, ...ka.map(r => Math.abs(num(r.art.kaDev)))))}); sure-steal rows ${sure.length}, of which kaDev non-zero ${sure.filter(r => r.art && Math.abs(num(r.art.kaDev)) > 0.01).length}; breach vs serverValue on sure rows: ${pct(sure.filter(r => Math.abs(num(r.sure.br) - num(r.sure.sv)) < 0.01).length, sure.length)} equal`);
    for (const r of sure.slice(0, 3)) P(`  sure ${r.g} T${r.T} ${r.server}: pts ${r.sure.pts}, breach ${r.sure.br}, serverValue ${r.sure.sv}, kaDev ${r.art?.kaDev}`);
    for (const r of ka.slice(0, 3)) P(`  kaDev ${r.g} T${r.T} ${r.server}: ${r.art.kaDev}`);
    // By part (M4): the 2b board's term against the worth's part, board - worth
    const pairs = [
      ['money', r => num(r.tb?.rCredits ?? 0), r => -num(r.parts.mo)],
      ['tags', r => num(r.tb?.rTags ?? 0), r => -num(r.parts.tg)],
      ['damage', r => num(r.tb?.rHand ?? 0) + num(r.tb?.rClock ?? 0) + num(r.tb?.rCore ?? 0), r => -num(r.parts.dm)],
      ['counters+lost', r => num(r.tb?.rRig ?? 0), r => -num(r.parts.co) - num(r.parts.lc)],
      ['corpCredits', r => num(r.tb?.cCredits ?? 0), r => -num(r.parts.cm)],
      ['clicks', r => num(r.tb?.rClicks ?? 0), r => -num(r.parts.cl)],
    ];
    for (const [name, board, worth] of pairs) {
      const rs = withB.filter(r => r.tb && (Math.abs(board(r)) > 0.01 || Math.abs(worth(r)) > 0.01));
      const dd = rs.map(r => board(r) - worth(r));
      P(`- part ${name}: ${rs.length} rows; board - worth mean ${f3(mean(dd))}, p5 ${f3(q(dd, 0.05))}, p95 ${f3(q(dd, 0.95))}; |diff| > 0.25 on ${pct(dd.filter(x => Math.abs(x) > 0.25).length, rs.length)}`);
    }
    // Run-event rows
    const de = evs.map(r => num(r.a2) - num(r.r1));
    P(`- run-event rows: a2 - r1 mean ${f3(mean(de))}, p5 ${f3(q(de, 0.05))}, p95 ${f3(q(de, 0.95))}; branch begun ${evs.filter(r => r.branch === 'begun').length}, prompt ${evs.filter(r => r.branch === 'prompt').length}; by card (top 6): ${Object.entries(evs.reduce((m, r) => ((m[r.code] = (m[r.code] ?? 0) + 1), m), {})).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([c, n]) => `${c} ${n}`).join(', ')}`);
    // First row and top four
    const share = k => pct(boards.filter(b => b[k]).length, boards.length);
    P(`- first row changed: 2a ${share('firstA')}, 2b ${share('firstB')}; top four changed: 2a ${share('top4A')}, 2b ${share('top4B')}`);
    const trans = {};
    for (const b of boards.filter(x => x.firstA)) {
      const k = `${b.first.r1.split(':')[0]}->${b.first.a.split(':')[0]}`;
      trans[k] = (trans[k] ?? 0) + 1;
    }
    P(`  2a first-row kind changes: ${Object.entries(trans).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    // Cost
    const ua = [...runs, ...evs].map(r => num(r.cost?.a?.u));
    const ub = [...runs, ...evs].map(r => num(r.cost?.b?.u));
    const perBoard = boards.map(b => b.rows.reduce((n, r) => n + num(r.cost?.a?.u ?? 0), 0));
    P(`- cost a row: 2a units mean ${f2(mean(ua))} p95 ${f2(q(ua, 0.95))} (evaluate ${f2(mean([...runs, ...evs].map(r => num(r.cost?.a?.e))))}, questions ${f2(mean([...runs, ...evs].map(r => num(r.cost?.a?.q))))}); 2b units mean ${f2(mean(ub))} p95 ${f2(q(ub, 0.95))}; 2a units a board mean ${f2(mean(perBoard))} p95 ${f2(q(perBoard, 0.95))}`);
  }
  // Money events
  const money = by('money');
  const cliffs = money.filter(m => {
    const a = m.at['0'];
    const b = m.at['1'];
    if (!a || !b || typeof a.ev !== 'number' || typeof b.ev !== 'number') return false;
    return (a.ev < a.gain && b.ev > b.gain) || a.ev - b.ev > 1;
  });
  P(`\n### money events at cost - 1, cost, cost + 1: ${money.length} read; cliffs ${cliffs.length}`);
  const absentAt0 = money.filter(m => m.at['0'] && m.at['0'].ev === 'absent');
  P(`- absent at cost (not offered): ${absentAt0.length}; ev(cost) below gain while ev(cost+1) above: ${money.filter(m => typeof m.at['0']?.ev === 'number' && typeof m.at['1']?.ev === 'number' && m.at['0'].ev < m.at['0'].gain && m.at['1'].ev > m.at['1'].gain).length}; ev(cost) - ev(cost+1) mean ${f3(mean(money.map(m => num(m.at['0']?.ev) - num(m.at['1']?.ev)).filter(Number.isFinite)))}`);
  for (const m of cliffs.slice(0, 5)) P(`  ${m.src} T${m.T} ${m.code} cost ${m.cost}: ${JSON.stringify(m.at)}`);
}

// ------------------------------------------------------------------------------------------------ C3
const people = by('people');
if (people.length) {
  P('\n## C3, the people\'s readings');
  for (const pool of ['people-r0', 'people-new', 'peopleHC']) {
    const ps = people.filter(p => p.pool === pool);
    if (!ps.length) continue;
    // first and second runs of a turn, in file order
    const seen = new Map();
    for (const p of ps) {
      if (p.pk !== 'run') continue;
      const k = `${p.src}|${p.T}`;
      const n = (seen.get(k) ?? 0) + 1;
      seen.set(k, n);
      p.runNo = n;
    }
    P(`\n### ${pool}: ${ps.length} boards, ${new Set(ps.map(p => p.src)).size} games`);
    const out4 = (sel, name) => {
      const xs = ps.filter(sel);
      P(`- coverage, ${name}: outside the top four ${pct(xs.filter(p => !p.inTop4).length, xs.length)}; ${rtxt(ratio(xs.map(p => ({ g: p.src, n: p.inTop4 ? 0 : 1, d: 1 }))))}`);
    };
    out4(p => p.pk === 'run' && p.runNo === 1, 'first runs');
    out4(p => p.pk === 'run' && p.runNo > 1, 'second and later runs');
    out4(p => p.pk === 'event' || p.pk === 'eventMoney', 'card plays');
    out4(p => p.pk === 'install', 'installs');
    const nr = ps.filter(p => p.pk !== 'run');
    P(`- the mirror: boards where the person did not run and the first row is a run: ${pct(nr.filter(p => p.topKind === 'run').length, nr.length)}; ${rtxt(ratio(nr.map(p => ({ g: p.src, n: p.topKind === 'run' ? 1 : 0, d: 1 }))))}`);
    P(`- M8, the pick the same move: ${pct(ps.filter(p => p.pickSame).length, ps.length)}; the pick's kind the person's: ${pct(ps.filter(p => p.pickKind === p.pk).length, ps.length)}`);
    const kinds = [...new Set(ps.map(p => p.pk))];
    const conf = {};
    for (const p of ps) conf[`${p.pk}>${p.pickKind}`] = (conf[`${p.pk}>${p.pickKind}`] ?? 0) + 1;
    for (const k of kinds) P(`  person ${k} (${ps.filter(p => p.pk === k).length}): ${Object.entries(conf).filter(([x]) => x.startsWith(`${k}>`)).sort((a, b) => b[1] - a[1]).map(([x, n]) => `${x.split('>')[1]} ${n}`).join(', ')}`);
    P(`- A2: the person's move in the reply Runner's top four: ${pct(ps.filter(p => p.replyTop4).length, ps.length)}`);
  }
  const a13 = by('a13');
  for (const pool of ['people-r0', 'people-new', 'peopleHC'])
    for (const deal of ['real', 'd0']) {
      const xs = a13.filter(a => a.pool === pool && a.deal === deal);
      if (!xs.length) continue;
      const outcome = xs.filter(a => a.stolen[0] === a.stolen[1] && a.breached[0] === a.breached[1] && Math.abs(a.credits[0] - a.credits[1]) <= 2);
      P(`- A1/A3 ${pool} ${deal}: ${xs.length} turns; first action same ${pct(xs.filter(a => a.first.same).length, xs.length)}, same kind ${pct(xs.filter(a => a.first.kind).length, xs.length)}; stolen same ${pct(xs.filter(a => a.stolen[0] === a.stolen[1]).length, xs.length)}; breached same ${pct(xs.filter(a => a.breached[0] === a.breached[1]).length, xs.length)}; all of A3 ${pct(outcome.length, xs.length)}; runs a turn reply ${f2(mean(xs.map(a => a.runs[0])))} vs person ${f2(mean(xs.map(a => a.runs[1])))}`);
    }
}
// Per-turn tallies (C3): runs a turn, HQ runs per held agenda-turn, money before a remote run
const turns = {};
for (const d of done) for (const [k, ts] of Object.entries(d.turns ?? {})) for (const t of ts) (turns[k] ??= []).push({ ...t, g: `${k}|${d.shard}|${t.T}` });
// a game id for the SE: the shard and the order of the turn list are not a game; group by the T reset
for (const [k, ts] of Object.entries(turns)) {
  let g = 0;
  let lastT = Infinity;
  for (const t of ts) {
    if (t.T <= lastT) g++;
    lastT = t.T;
    t.game = `${k}#${g}`;
  }
}
if (Object.keys(turns).length) {
  P('\n## C3, per Runner turn');
  for (const [k, ts] of Object.entries(turns)) {
    const held = ts.filter(t => t.hqAgenda);
    const remote = ts.flatMap(t => t.moneyBefore.map(m => ({ g: t.game, n: m ? 1 : 0, d: 1 })));
    P(`- ${k}: ${ts.length} turns; runs a turn ${rtxt(ratio(ts.map(t => ({ g: t.game, n: t.runs.length, d: 1 }))))}; HQ runs per held agenda-turn ${rtxt(ratio(held.map(t => ({ g: t.game, n: t.runs.filter(r => r === 'hq').length, d: 1 }))))}; money before a remote run ${rtxt(ratio(remote))}`);
  }
  const rt = by('replyTurn');
  for (const pool of [...new Set(rt.map(r => r.pool))]) {
    const xs = rt.filter(r => r.pool === pool);
    const held = xs.filter(r => r.hqAgenda);
    P(`- reply (deal 0) ${pool}: ${xs.length} turns; runs a turn ${rtxt(ratio(xs.map(r => ({ g: r.src, n: r.runs.length, d: 1 }))))}; HQ runs per held agenda-turn ${rtxt(ratio(held.map(r => ({ g: r.src, n: r.runs.filter(s => s === 'hq').length, d: 1 }))))}`);
  }
}

// ------------------------------------------------------------------------------------------------ C5
if (starts[0]?.run === 'log') {
  P('\n## C5');
  const self = deals.filter(d => d.inRun);
  P(`- R-149 deep: ${self.reduce((n, d) => n + d.inRun.deep, 0)} fires in ${self.length} self-play games (asked ${self.reduce((n, d) => n + d.inRun.asked, 0)}, refused ${self.reduce((n, d) => n + d.inRun.refused, 0)}, gaps ${self.reduce((n, d) => n + d.inRun.gaps, 0)})`);
  const r157 = {};
  for (const d of done) for (const [k, n] of Object.entries(d.r157 ?? {})) r157[k] = (r157[k] ?? 0) + n;
  P(`- R-157 accessCredits with no purse, by stack (eval tree's asks):`);
  for (const [k, n] of Object.entries(r157).sort((a, b) => b[1] - a[1]).slice(0, 12)) P(`  ${n} ${k}`);
  const r77 = by('r77');
  P(`- R-77: ${r77.length} off-turn rankings with an ability; carried fields differ from fresh ${pct(r77.filter(x => x.fieldsDiffer).length, r77.length)}; the off-turn pick differs ${pct(r77.filter(x => x.differs).length, r77.length)}`);
  const hq = by('hq');
  for (const [name, sel] of [
    ['self-play (playing Runner)', h => h.who === 'play'],
    ['people-r0', h => h.pool === 'people-r0'],
    ['people-new', h => h.pool === 'people-new'],
    ['ours on a person', h => h.who === 'aiOnHuman'],
  ]) {
    const xs = hq.filter(sel).filter(h => h.un > 0);
    if (!xs.length) continue;
    const g = h => h.src;
    const tr = ratio(xs.map(h => ({ g: g(h), n: h.unAg, d: h.un })));
    const pl = ratio(xs.filter(h => h.pool > 0).map(h => ({ g: g(h), n: h.poolAg, d: h.pool })));
    P(`- R-41/R-178 ${name}: ${xs.length} boards; HQ unseen agenda share (true) ${rtxt(tr)}; unseen pool's share (true) ${rtxt(pl)}; model agendaOdds mean ${f3(mean(xs.map(h => num(h.odds))))}; hqAgendaOdds mean ${f3(mean(xs.map(h => num(h.hqOdds))))}`);
  }
}

// ------------------------------------------------------------------------------------------------ C2, C4
const arms = by('arms');
const armsReply = by('armsReply');
if (arms.length || armsReply.length) {
  const FAM = {
    bigHand: ['bigHandDraw', 'nudge.bigHand'],
    dig: ['digDraw', 'digValue'],
    saving: ['savingGain', 'savingSpend'],
    tag: ['tagRemovalResource', 'tagRemovalNoResource', 'nudge.cleanTags'],
    nudge: ['nudge.trashEcon', 'nudge.denial', 'nudge.hq'],
    sourdough: ['shareHostPick', 'methuselahFeed'], // R-C2 Part 3 F3 (fires at prompts: part3-step0-sum.mjs reads them)
    chain: [],
  };
  const games = new Set([...arms, ...armsReply].map(a => a.src));
  P(`\n## C2, the terms by family (${arms.length} playing boards, ${armsReply.length} reply boards, ${games.size} games)`);
  for (const [pool, sel] of [
    ['self-play', a => !a.src.startsWith('human:')],
    ['people\'s boards', a => a.src.startsWith('human:')],
  ]) {
    const pa = arms.filter(sel);
    const pr = armsReply.filter(sel);
    const ng = new Set([...pa, ...pr].map(a => a.src)).size;
    if (!ng) continue;
    P(`\n### ${pool}: ${ng} games`);
    for (const [fam, terms] of Object.entries(FAM)) {
      const fired = a => terms.some(t => a.terms?.[t]);
      const fp = pa.filter(fired).length;
      const fr = pr.filter(fired).length;
      const pick = pa.filter(a => a.res[fam] && a.res[fam].pick !== a.res.base.pick).length;
      const top = pa.filter(a => a.res[fam] && a.res[fam].top !== a.res.base.top).length;
      const rtop = pr.filter(a => a.res[fam] && a.res[fam] !== a.res.base).length;
      P(`- ${fam}: fires a game playing ${f2(fp / ng)}, reply ${f2(fr / ng)}; changed a game: playing pick ${f2(pick / ng)} (${pick}), playing top row ${f2(top / ng)}, reply top row ${f2(rtop / ng)} (${rtop}) -> ${pick / ng < 0.5 && rtop / ng < 0.5 ? 'quiet by this count' : 'loud'}`);
      const sib = {};
      for (const a of [...pa, ...pr].filter(fired)) {
        const on = terms.filter(t => a.terms?.[t]);
        sib[on.join('+')] = (sib[on.join('+')] ?? 0) + 1;
      }
      if (Object.keys(sib).length) P(`  terms firing together: ${Object.entries(sib).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);
    }
    const other = {};
    for (const a of [...pa, ...pr]) for (const k of Object.keys(a.terms ?? {})) if (!Object.values(FAM).flat().includes(k)) other[k] = (other[k] ?? 0) + 1;
    P(`  other terms seen: ${Object.entries(other).map(([k, n]) => `${k} ${n}`).join(', ') || 'none'}`);
    // C4
    const planned = pa.filter(a => a.planned);
    const seeds = planned.filter(a => a.seeds);
    let diff = 0;
    let n = 0;
    let any = 0;
    for (const a of seeds) {
      const d = a.seeds.slice(1).filter(x => x !== a.seeds[0]).length;
      diff += d;
      n += a.seeds.length - 1;
      any += d ? 1 : 0;
    }
    P(`- C4 seed noise: flip ${pct(diff, n)} of seed asks; ${any} of ${seeds.length} planned boards change at some seed`);
    P(`- C4 run-event break after a run: ${planned.reduce((k, a) => k + a.breaks, 0)} lines on ${planned.length} planned boards (${pct(planned.filter(a => a.breaks > 0).length, planned.length)} of boards with one); with clicks left ${planned.reduce((k, a) => k + a.breaksLeft, 0)}`);
    const domPick = pa.filter(a => a.res.domOff && a.res.domOff.pick !== a.res.base.pick).length;
    P(`- C4 dominated: fires ${pa.reduce((k, a) => k + a.dom, 0)} (${f2(pa.reduce((k, a) => k + a.dom, 0) / ng)} a game); boards with a dominated credit in the first five ${pct(pa.filter(a => a.domIn).length, pa.length)}; picks changed with the Runner's read off ${domPick} (${f2(domPick / ng)} a game) -> ${domPick / ng < 0.2 ? 'quiet' : 'loud'}`);
  }
  const chainDecks = deals.filter(d => d.chain).length;
  P(`\nChain Reaction (36001) in the Runner's deck: ${chainDecks} of ${deals.filter(d => 'chain' in d).length} self-play deals`);
}
const times = by('time').map(t => t.s);
P(`\ntime a source: mean ${f2(mean(times))} s, p95 ${q(times, 0.95)} s, max ${Math.max(0, ...times)} s`);
