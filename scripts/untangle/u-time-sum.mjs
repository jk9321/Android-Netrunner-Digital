// Untangle U0: u-time.ts's records read for counts 1, 2, 5 (census), 6 (F138's first half, P3(a)) and count 3's value gap.
// The deal is the unit of every SE (a deal's decisions are one game's).
//   node scripts/untangle/u-time-sum.mjs <dir of shard .txt files> [--top 20] [--pool batch]
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const TOP = process.argv.includes('--top') ? Number(process.argv[process.argv.indexOf('--top') + 1]) : 20;
const ONLY = process.argv.includes('--pool') ? process.argv[process.argv.indexOf('--pool') + 1] : null;
const decs = [];
const deals = [];
const errors = [];
const cuts = [];
let done = 0;
const calib = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (ONLY && x.pool && x.pool !== ONLY) continue;
    if (x.kind === 'dec') decs.push(x);
    else if (x.kind === 'deal') deals.push(x);
    else if (x.kind === 'error') errors.push(x);
    else if (x.kind === 'cut') cuts.push(x);
    else if (x.kind === 'calib') calib.push(x.usPerCall);
    else if (x.kind === 'done') done++;
  }
}
// A retried shard can repeat a deal: keep the first copy of each (pool, seed)
const seen = new Set();
const dealKey = x => `${x.pool}:${x.seed}`;
const okDeals = deals.filter(d => !seen.has(dealKey(d)) && seen.add(dealKey(d)));
const okSet = new Set(okDeals.map(dealKey));
const decSeen = new Set();
const D = decs.filter(x => okSet.has(dealKey(x)) && !decSeen.has(`${dealKey(x)}:${x.step}`) && decSeen.add(`${dealKey(x)}:${x.step}`));
console.log(`shards done ${done}, deals ${okDeals.length} (${deals.length - okDeals.length} repeats), errors ${errors.length}, cut ${cuts.length}, Corp main decisions ${D.length}; timer cost ${calib.length ? (calib.reduce((a, b) => a + b, 0) / calib.length).toFixed(3) : '?'} µs a call`);
{
  const c = okDeals.filter(d => d.swallowed !== undefined);
  const sum = k => c.reduce((a, d) => a + (d[k] ?? 0), 0);
  console.log(`swallowed throws (counted on ${c.length} of ${okDeals.length} deals): AI catches ${sum('swallowed')}, deal tripwire ${sum('tripwire')}, hook errors ${sum('hookErr')}`);
  for (const d of c.filter(d => d.swallowedFirst || d.hookErrFirst).slice(0, 5)) console.log(`  ${d.pool} ${d.seed}: ${d.swallowedFirst ?? ''} ${d.hookErrFirst ?? ''}`);
}
for (const e of errors.slice(0, 5)) console.log(`  error ${e.pool} ${e.seed}: ${e.error.split('\n')[0]}`);

// ------------------------------------------------------------------------------------------------ helpers
const byDeal = list => {
  const m = new Map();
  for (const x of list) {
    const k = dealKey(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
};
/** A ratio over deals (sum x / sum n) with its SE by deal (the delta method on per-deal totals). */
function ratio(rows) {
  const X = rows.reduce((a, r) => a + r.x, 0), N = rows.reduce((a, r) => a + r.n, 0);
  if (!N) return { m: NaN, se: NaN, N };
  const m = X / N, k = rows.length;
  const v = k > 1 ? (rows.reduce((a, r) => a + (r.x - m * r.n) ** 2, 0) / (k - 1)) * k / N ** 2 : NaN;
  return { m, se: Math.sqrt(v), N };
}
const pct = (r, d = 1) => `${(r.m * 100).toFixed(d)}% ± ${(r.se * 100).toFixed(d)}`;
const num = (r, d = 1) => `${r.m.toFixed(d)} ± ${r.se.toFixed(d)}`;
const per = (list, f, g = () => 1) => ratio([...byDeal(list).values()].map(ds => ({ x: ds.reduce((a, x) => a + f(x), 0), n: ds.reduce((a, x) => a + g(x), 0) })));
const q = (arr, p) => {
  if (!arr.length) return NaN;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};
const f0 = x => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : '-');
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : '-');

// Keys: the planner runs inside lineAsk's choose; its keys are read as the planner's
const norm = k => k.replace(/^lineAsk>planTurn/, 'planTurn').replace(/^lineAsk\/planTurn$/, 'planTurn');
for (const x of D) {
  const t = {};
  for (const [k, v] of Object.entries(x.t)) {
    const n = norm(k);
    const r = (t[n] ??= [0, 0, 0]);
    r[0] += v[0];
    r[1] += v[1];
    r[2] += v[2];
  }
  x.T_ = t;
  const c = {};
  for (const [k, v] of Object.entries(x.c ?? {})) c[norm(k)] = (c[norm(k)] ?? 0) + v;
  x.C_ = c;
}
const inc = (x, k) => x.T_[k]?.[0] ?? 0;
const calls = (x, k) => x.T_[k]?.[2] ?? 0;
const sumKeys = (x, test, i = 0) => Object.entries(x.T_).reduce((a, [k, v]) => a + (test(k) ? v[i] : 0), 0);
const evals = x => sumKeys(x, k => k === 'evaluate' || k.endsWith('/evaluate'), 2);
const walkN = x => Object.entries(x.C_).reduce((a, [k, v]) => a + (k.endsWith('walkN') ? v : 0), 0);
const walkQ = x => Object.entries(x.C_).reduce((a, [k, v]) => a + (k.endsWith('walkQ') ? v : 0), 0);

/** The stages of one decision (count 1), each inclusive ms of its outermost calls; `other` is the decision less the named stages. */
function stages(x) {
  const planner = inc(x, 'planTurn');
  // Untangle U1d: a planner line is playLine, its reply replySampled (asked by replyRounds' closures, inside planTurn) (before U1d: playout holding runnerReply,
  // then contenders); both trees' keys are read, so a run on either side of U1d sums the same stages
  const playout = inc(x, 'planTurn/playout') + inc(x, 'planTurn/playLine');
  const replyFirst = inc(x, 'planTurn>playout/runnerReply') + inc(x, 'planTurn/replySampled');
  const contend = inc(x, 'planTurn/contenders');
  const leaf = sumKeys(x, k => k.startsWith('planTurn') && k.endsWith('/leafValue'));
  const s = {
    'Q1 winNow': inc(x, 'winNowAction'),
    'Q3 scoreNow': inc(x, 'scoreNowPlan'),
    'ladder (rank)': inc(x, 'rank'),
    'lineAsk (own)': inc(x, 'lineAsk') - inc(x, 'lineAsk/moneyPick') - (x.t['lineAsk/planTurn']?.[0] ?? 0),
    'moneyPick': inc(x, 'lineAsk/moneyPick') + inc(x, 'moneyPick'),
    "playouts' Corp steps": playout - inc(x, 'planTurn>playout/runnerReply') - inc(x, 'planTurn>playout/leafValue') - inc(x, 'planTurn>playLine/leafValue'),
    'reply, first samples (less leaf)': replyFirst - sumKeys(x, k => (k.startsWith('planTurn>playout>runnerReply') || k.startsWith('planTurn>replySampled')) && k.endsWith('/leafValue')),
    'contenders (extra samples, less leaf)': contend - sumKeys(x, k => k.startsWith('planTurn>contenders') && k.endsWith('/leafValue')),
    'leaf (all planner leaves)': leaf,
    'planner other': planner - playout - inc(x, 'planTurn/replySampled') - contend,
  };
  s.other = x.ms - Object.values(s).reduce((a, b) => a + b, 0);
  return s;
}

// ------------------------------------------------------------------------------------------------ count 1: time by stage
for (const pool of ['all', ...new Set(D.map(x => x.pool))]) {
  const L = pool === 'all' ? D : D.filter(x => x.pool === pool);
  const dl = pool === 'all' ? okDeals : okDeals.filter(d => d.pool === pool);
  if (!L.length) continue;
  const tot = L.reduce((a, x) => a + x.ms, 0);
  const tots = dl.reduce((a, d) => { for (const [k, v] of Object.entries(d.totals)) a[k] = (a[k] ?? 0) + v; return a; }, {});
  console.log(`\n## ${pool}: ${dl.length} deals, ${L.length} Corp main decisions, ${f0(tot / 1000)} s (${f0(tot / L.length)} ms a decision); per game: ${Object.entries(tots).map(([k, v]) => `${k} ${(v / 1000 / dl.length).toFixed(1)} s`).join(', ')}`);
  console.log('### Count 1: time by stage (share of Corp main time, SE by deal; ms a decision)');
  const names = Object.keys(stages(L[0]));
  for (const n of names) {
    const r = per(L, x => stages(x)[n], x => x.ms);
    console.log(`  ${n.padEnd(40)} ${pct(r)}   ${(L.reduce((a, x) => a + stages(x)[n], 0) / L.length).toFixed(1)} ms`);
  }
  // The ladder: place and twoTurn per decision (the decision's own ranking: per click) and their time
  const lad = (k, i) => L.reduce((a, x) => a + (x.T_[k]?.[i] ?? 0), 0) / L.length;
  console.log(`  ladder per decision: place ${lad('rank/place', 2).toFixed(1)} calls ${lad('rank/place', 0).toFixed(1)} ms; twoTurn ${lad('rank/twoTurn', 2).toFixed(1)} calls ${lad('rank/twoTurn', 0).toFixed(1)} ms; serverHold ${lad('rank/serverHold', 2).toFixed(1)} calls ${lad('rank/serverHold', 0).toFixed(1)} ms`);
  console.log(`  rollouts' ladder per planner decision: rank ${(L.reduce((a, x) => a + calls(x, 'planTurn>playout/rank'), 0) / Math.max(1, L.filter(x => x.plan === 'ran').length)).toFixed(1)} calls, ${(L.reduce((a, x) => a + inc(x, 'planTurn>playout/rank'), 0) / Math.max(1, L.filter(x => x.plan === 'ran').length)).toFixed(1)} ms; place ${(L.reduce((a, x) => a + calls(x, 'planTurn>playout>rank/place'), 0) / Math.max(1, L.filter(x => x.plan === 'ran').length)).toFixed(1)} calls`);
  // Reply per sample
  const rs = L.filter(x => x.rs?.n);
  const ns = rs.reduce((a, x) => a + x.rs.n, 0);
  const sum = k => rs.reduce((a, x) => a + x.rs[k], 0);
  console.log(`  reply samples ${f0(ns)} (${(ns / Math.max(1, L.filter(x => x.plan === 'ran').length)).toFixed(1)} a planner decision): ${(sum('ms') / ns).toFixed(1)} ms a sample; Runner decisions ${(sum('dec') / ns).toFixed(1)} a sample, in-run ${(sum('inRun') / ns).toFixed(1)}; walk asks in a run (walkRunAction, R2.2's held-line row) ${(sum('walkRun') / ns).toFixed(2)} a sample runLine ${(sum('runLine') / ns).toFixed(1)} a sample`);
  console.log(`    in-run walk asks per sample, SE by deal: ${num(per(rs, x => x.rs.walkRun, x => x.rs.n), 2)}; their time share of reply time: ${pct(per(rs, x => sumKeys(x, k => k.includes('runnerReply') && k.endsWith('/walkRunAction')), x => x.rs.ms))}`);
  // Look-ahead decided or not
  const path = x => (x.top?.kind === 'winNow' ? 'Q1 winNow' : x.top?.kind === 'scoreNow' ? 'Q3 scoreNow' : x.two?.later ? 'Q4 held line, later turn' : x.ch?.lineFirst ? 'Q5 held line step' : x.ch?.turnStart ? 'turn start (Q2 window)' : x.plan === 'memHit' ? 'plan memory hit' : x.plan === 'few' ? 'one candidate / no clicks' : x.plan === 'ran' ? 'look-ahead ran' : 'other (no planner call)');
  const paths = {};
  for (const x of L) paths[path(x)] = (paths[path(x)] ?? 0) + 1;
  console.log('  decision path (share of decisions):');
  for (const [k, n] of Object.entries(paths).sort((a, b) => b[1] - a[1])) console.log(`    ${k.padEnd(30)} ${pct(per(L, x => (path(x) === k ? 1 : 0)))}  (${n})`);
  const ran = L.filter(x => x.plan === 'ran' || x.plan === 'memHit');
  const over = x => {
    if (!x.ch?.planned) return null;
    const final = x.a;
    if (final === x.ch.planned) return null;
    if (x.two?.changed && !x.two.later && !x.two.lineFirst) return x.two.lineKind === 'asset' ? 'assetFromPick' : 'veto';
    if (x.ch.tf && x.ch.chosen === final) return 'tagFirst';
    if (x.ch.money && x.ch.chosen === x.ch.money) return 'moneyPick';
    return 'other';
  };
  console.log(`  look-ahead pick overwritten (of ${ran.length} decisions where it picked; plan memory hits included):`);
  for (const k of ['moneyPick', 'tagFirst', 'veto', 'assetFromPick', 'other']) console.log(`    ${k.padEnd(14)} ${pct(per(ran, x => (over(x) === k ? 1 : 0)), 2)}  (${ran.filter(x => over(x) === k).length})`);
  const planCalls = L.filter(x => x.plan);
  console.log(`  plan memory hit rate: ${pct(per(planCalls, x => (x.plan === 'memHit' ? 1 : 0)))} of ${planCalls.length} planner calls (memHit ${planCalls.filter(x => x.plan === 'memHit').length}, ran ${planCalls.filter(x => x.plan === 'ran').length}, few ${planCalls.filter(x => x.plan === 'few').length})`);
}

// ------------------------------------------------------------------------------------------------ count 2: the work counter
console.log('\n### Count 2: the work counter (Corp main decisions; steps per decision)');
{
  const rows = D.map(x => ({ x, ms: x.ms, ev: evals(x), wn: walkN(x), wq: walkQ(x) }));
  const rank = arr => {
    const idx = arr.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
    const r = new Array(arr.length);
    for (let i = 0; i < idx.length; ) {
      let j = i;
      while (j + 1 < idx.length && idx[j + 1][0] === idx[i][0]) j++;
      for (let k = i; k <= j; k++) r[idx[k][1]] = (i + j) / 2;
      i = j + 1;
    }
    return r;
  };
  const spearman = (a, b) => {
    const ra = rank(a), rb = rank(b), n = a.length;
    const ma = ra.reduce((s, v) => s + v, 0) / n, mb = rb.reduce((s, v) => s + v, 0) / n;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n; i++) {
      num += (ra[i] - ma) * (rb[i] - mb);
      da += (ra[i] - ma) ** 2;
      db += (rb[i] - mb) ** 2;
    }
    return num / Math.sqrt(da * db);
  };
  const pearsonLog = (a, b) => {
    const la = a.map(v => Math.log1p(v)), lb = b.map(v => Math.log1p(v)), n = a.length;
    const ma = la.reduce((s, v) => s + v, 0) / n, mb = lb.reduce((s, v) => s + v, 0) / n;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < n; i++) {
      num += (la[i] - ma) * (lb[i] - mb);
      da += (la[i] - ma) ** 2;
      db += (lb[i] - mb) ** 2;
    }
    return num / Math.sqrt(da * db);
  };
  for (const [label, sel] of [['all main', () => true], ['look-ahead ran', r => r.x.plan === 'ran'], ['no look-ahead', r => r.x.plan !== 'ran']]) {
    const R = rows.filter(sel);
    if (!R.length) continue;
    console.log(`  ${label}: ${R.length} decisions`);
    // a combined unit: evaluations plus walk nodes weighted by their ms ratio (the median ms per walk node over the median ms per evaluation, fitted on decisions that have both)
    for (const [name, f] of [['ms', r => r.ms], ['evaluate calls', r => r.ev], ['walk nodes', r => r.wn], ['walk questions', r => r.wq]]) {
      const v = R.map(f);
      console.log(`    ${name.padEnd(16)} p50 ${f0(q(v, 0.5))}  p90 ${f0(q(v, 0.9))}  p99 ${f0(q(v, 0.99))}  max ${f0(Math.max(...v))}  mean ${f0(v.reduce((a, b) => a + b, 0) / v.length)}`);
    }
    const ms = R.map(r => r.ms);
    for (const [name, f] of [['evaluate calls', r => r.ev], ['walk nodes', r => r.wn], ['evals + walk nodes / 20', r => r.ev + r.wn / 20], ['evals + walk nodes / 50', r => r.ev + r.wn / 50]]) {
      const v = R.map(f);
      const ratioMs = R.filter(r => f(r) > 0).map(r => r.ms / f(r));
      console.log(`    ${name.padEnd(24)} Spearman with ms ${spearman(v, ms).toFixed(3)}, Pearson of logs ${pearsonLog(v, ms).toFixed(3)}; ms per step p50 ${q(ratioMs, 0.5).toFixed(4)}, p99 ${q(ratioMs, 0.99).toFixed(4)}`);
    }
    // ms per step at the decisions near ms's p50 and p99
    const sorted = [...R].sort((a, b) => a.ms - b.ms);
    const near = p => sorted.slice(Math.max(0, Math.floor(p * sorted.length) - 25), Math.floor(p * sorted.length) + 25);
    for (const p of [0.5, 0.99]) {
      const b = near(p);
      const ms_ = b.reduce((a, r) => a + r.ms, 0), ev = b.reduce((a, r) => a + r.ev, 0), wn = b.reduce((a, r) => a + r.wn, 0);
      console.log(`    near ms p${p * 100} (${b.length} decisions, ${f0(ms_ / b.length)} ms): ${(ms_ / Math.max(1, ev)).toFixed(4)} ms per evaluation, ${(ms_ / Math.max(1, wn)).toFixed(5)} ms per walk node`);
    }
  }
  // The tail: top TOP by ms, with the stage that holds the time and the repeat signals
  console.log(`\n  Top ${TOP} decisions by ms (stage keys: region path / name; self ms):`);
  for (const r of [...rows].sort((a, b) => b.ms - a.ms).slice(0, TOP)) {
    const x = r.x;
    const st = stages(x);
    const topStage = Object.entries(st).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${f0(v)}`).join('; ');
    const selfTop = Object.entries(x.T_).sort((a, b) => b[1][1] - a[1][1]).slice(0, 4).map(([k, v]) => `${k} ${f0(v[1])} (${v[2]})`).join('; ');
    console.log(`  - ${x.pool} ${x.seed} T${x.T} step ${x.step} (${x.kindA}, path ${x.plan ?? '-'}): ${f0(x.ms)} ms; evals ${f0(r.ev)}, walk nodes ${f0(r.wn)}, walk questions ${f0(r.wq)}; samples ${x.rs?.n ?? 0} (max ${x.rsMax} ms), in-run walk asks ${x.rs?.walkRun ?? 0}, Runner decisions ${x.rs?.dec ?? 0}`);
    console.log(`      stages: ${topStage}`);
    console.log(`      self: ${selfTop}`);
  }
}

// ------------------------------------------------------------------------------------------------ count 5: the census
console.log('\n### Count 5: the authority census (who takes the click, per game)');
{
  const src = x => {
    if (x.top?.kind === 'winNow') return 'Q1 winNow';
    if (x.top?.kind === 'scoreNow') return x.top.kept ? 'Q3 scoreNow (the pick kept)' : 'Q3 scoreNow (its line)';
    if (x.two?.later) return 'Q4 held line step (later turn)';
    if (x.ch?.lineFirst) return 'Q5 held line step (now)';
    if (x.two?.changed) return x.two.lineKind === 'asset' ? 'asset line begun from the pick' : 'Q5 veto (a credit)';
    if (x.ch?.tf && x.ch.chosen === x.a) return 'tagFirst';
    if (x.ch?.money && x.ch.chosen === x.ch.money && x.a === x.ch.money) return 'moneyPick';
    if (x.ch?.planned && x.a === x.ch.planned) return x.pass ? "F136's pass" : x.plan === 'memHit' ? `planner (memory), line ${x.ch.line ?? '?'}` : `planner, line ${x.ch.line ?? '?'}`;
    if (x.ch) return `order's first, line ${x.ch.line ?? '?'}`;
    return 'unclassed';
  };
  const games = okDeals.length;
  const cnt = {};
  for (const x of D) cnt[src(x)] = (cnt[src(x)] ?? 0) + 1;
  const dealsBy = byDeal(D);
  for (const [k, n] of Object.entries(cnt).sort((a, b) => b[1] - a[1])) {
    const r = ratio([...dealsBy.values()].map(ds => ({ x: ds.filter(x => src(x) === k).length, n: 1 })));
    console.log(`  ${k.padEnd(36)} ${(n / games).toFixed(2)} a game ± ${r.se.toFixed(2)}  (${n}, ${((n / D.length) * 100).toFixed(1)}% of decisions)`);
  }
  // Soft sources: the look-ahead's own pick, and the value gap (the look-ahead's value of its pick minus its value of the override's, if a candidate)
  console.log('  soft sources where the look-ahead ran (gap = look-ahead value of its own pick minus of the source\'s pick, when the source\'s pick was a candidate):');
  for (const k of ['moneyPick', 'tagFirst', 'Q5 veto (a credit)', "F136's pass"]) {
    const L = D.filter(x => src(x) === k && x.la);
    const ov = L.filter(x => x.ch?.planned && x.a !== x.ch.planned);
    const gaps = ov.map(x => {
      const v = a => x.la.cands.find(c => c.a === a)?.v;
      const p = v(x.ch.planned), o = v(x.a);
      return p != null && o != null ? p - o : null;
    });
    const g = gaps.filter(v => v != null);
    console.log(`    ${k.padEnd(20)} took the click ${D.filter(x => src(x) === k).length}; with a look-ahead pick ${L.length}; differing from it ${ov.length}; its pick a candidate ${g.length}: gap mean ${f2(g.reduce((a, b) => a + b, 0) / g.length)}, median ${f2(q(g, 0.5))}, p90 ${f2(q(g, 0.9))}`);
  }
}

// ------------------------------------------------------------------------------------------------ count 3 (value gap half)
console.log("\n### Count 3 (half): the top two lines' value gap against the samples' spread (look-ahead decisions, credits)");
{
  for (const kind of ['installed', 'hq', 'neither', 'all']) {
    const L = D.filter(x => x.plan === 'ran' && x.la && (kind === 'all' || x.kindA === kind));
    const rows = [];
    for (const x of L) {
      const c = x.la.cands.filter(c => c.v != null).sort((a, b) => b.v - a.v);
      if (c.length < 2) continue;
      const sv = c.slice(0, 2).flatMap(cc => {
        const m = cc.sv.filter(v => v != null);
        const mean = m.reduce((a, b) => a + b, 0) / Math.max(1, m.length);
        return m.map(v => v - mean);
      });
      const n2 = c.slice(0, 2).map(cc => cc.sv.filter(v => v != null).length);
      const sd = sv.length > 2 ? Math.sqrt(sv.reduce((a, b) => a + b * b, 0) / Math.max(1, sv.length - 2)) : NaN;
      const seGap = sd * Math.sqrt(1 / Math.max(1, n2[0]) + 1 / Math.max(1, n2[1]));
      rows.push({ gap: c[0].v - c[1].v, sd, z: (c[0].v - c[1].v) / seGap });
    }
    const z = rows.map(r => r.z).filter(Number.isFinite);
    console.log(`  ${kind.padEnd(9)} ${rows.length} decisions: gap p50 ${f2(q(rows.map(r => r.gap), 0.5))}, p90 ${f2(q(rows.map(r => r.gap), 0.9))}; one sample's SD p50 ${f2(q(rows.map(r => r.sd).filter(Number.isFinite), 0.5))}; gap under 1 SE of itself ${((z.filter(v => v < 1).length / Math.max(1, z.length)) * 100).toFixed(1)}%, under 2 SE ${((z.filter(v => v < 2).length / Math.max(1, z.length)) * 100).toFixed(1)}%`);
  }
}

// ------------------------------------------------------------------------------------------------ count 6: F138 and P3(a)
console.log('\n### Count 6: F138 (first half) and P3(a) (rev 0a key)');
{
  const L = D.filter(x => x.plan === 'ran' && x.la);
  const drew = x => x.la.cands.some(c => c.drawn > 0);
  const drewHq = x => x.la.cands.some(c => c.drawn > 0 && c.hq > 0);
  const drewHqDrawn = x => x.la.cands.some(c => c.drawn > 0 && c.hqDrawn > 0);
  console.log(`  F138: look-ahead decisions ${L.length}; with a line that draws ${pct(per(L, x => (drew(x) ? 1 : 0)))}; ... and a reply sample that breaches HQ on it ${pct(per(L, x => (drewHq(x) ? 1 : 0)))}; ... and accesses a drawn card ${pct(per(L, x => (drewHqDrawn(x) ? 1 : 0)))}`);
  const lines = L.flatMap(x => x.la.cands);
  console.log(`    lines: ${lines.length}; drawing ${lines.filter(c => c.drawn > 0).length}; drawing with an HQ breach in a sample ${lines.filter(c => c.drawn > 0 && c.hq > 0).length}; with a drawn card accessed ${lines.filter(c => c.hqDrawn > 0).length}`);
  const R = D.filter(x => x.rs?.n);
  const n = R.reduce((a, x) => a + x.rs.n, 0), rep = R.reduce((a, x) => a + (x.rs.rep ?? 0), 0);
  const repMs = R.reduce((a, x) => a + (x.rs.repMs ?? 0), 0), rsMs = R.reduce((a, x) => a + x.rs.ms, 0), mainMs = D.reduce((a, x) => a + x.ms, 0);
  console.log(`  P3(a): reply samples ${f0(n)}, repeats ${f0(rep)}: hit rate per sample ${pct(per(R, x => x.rs.rep ?? 0, x => x.rs.n), 2)}; reply time they would save ${pct(per(R, x => x.rs.repMs ?? 0, x => x.rs.ms), 2)} of reply time (${f0(repMs / 1000)} s of ${f0(rsMs / 1000)} s), ${((repMs / mainMs) * 100).toFixed(2)}% of Corp main time; decisions with a repeat ${R.filter(x => x.rs.rep).length} of ${R.length}`);
  const nd = D.reduce((a, x) => a + (x.p3notDeep ?? 0), 0), pe = D.filter(x => x.p3err).length;
  console.log(`    key matches not deep-equal ${nd}; key errors ${pe}`);
}
