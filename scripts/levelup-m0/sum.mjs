// Level-up step 1 milestone 0: sums scripts/levelup-m0/profile.ts's shards into the report's tables (markdown on stdout).
//   node scripts/levelup-m0/sum.mjs <dir with out/*.txt, or one .txt file> [--json <file>]
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const arg = process.argv[2];
const files = statSync(arg).isDirectory() ? readdirSync(join(arg, 'out')).filter(f => f.endsWith('.txt')).map(f => join(arg, 'out', f)) : [arg];
const deals = [];
const control = new Map();
const errors = [];
for (const f of files)
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    let o;
    try {
      o = JSON.parse(line);
    } catch {
      continue;
    }
    if (o.kind === 'error') errors.push(o);
    if (o.kind !== 'deal') continue;
    if (o.arm === 'control') control.set(`${o.pool}:${o.seed}`, o);
    else deals.push(o);
  }

const sum = xs => xs.reduce((a, b) => a + b, 0);
const mean = xs => (xs.length ? sum(xs) / xs.length : NaN);
const pct = (xs, p) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};
const sd = xs => {
  const m = mean(xs);
  return Math.sqrt(sum(xs.map(x => (x - m) ** 2)) / Math.max(1, xs.length - 1));
};
const f1 = x => (Number.isFinite(x) ? x.toFixed(1) : '-');
const f0 = x => (Number.isFinite(x) ? Math.round(x).toLocaleString('en-US') : '-');
const P = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '-');
const md = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map(r => `| ${r.join(' | ')} |`)].join('\n');
const add = (o, k, v) => (o[k] = (o[k] ?? 0) + v);
const lines = [];
const say = s => lines.push(s);

const sideOf = k => k.split(':')[0];
const decMs = d => sum(Object.values(d.kinds).map(k => k.ms));
const sideMs = (d, side) => sum(Object.entries(d.kinds).filter(([k]) => sideOf(k) === side).map(([, k]) => k.ms));
const inclOf = (d, name, side) => sum(Object.entries(d.incl).filter(([k]) => !side || sideOf(k) === side).map(([, v]) => v[name]?.[0] ?? 0));

say(`# Milestone 0 profile: ${deals.length} measured deals, ${control.size} control deals, ${errors.length} errors`);
say(`Pools: ${[...new Set(deals.map(d => d.pool))].join(', ')}. Crashed games: ${deals.filter(d => d.error).length}. Games hitting MAX_STEPS: ${deals.filter(d => !d.winner && !d.error).length}.`);

// ---------------------------------------------------------------- 0. the instrumentation's cost and the identical-game check
{
  const pairs = deals.map(d => [d, control.get(`${d.pool}:${d.seed}`)]).filter(([, c]) => c);
  const same = pairs.filter(([d, c]) => d.steps === c.steps && d.T === c.T && d.winner === c.winner && JSON.stringify(d.score) === JSON.stringify(c.score)).length;
  const ratios = pairs.map(([d, c]) => decMs(d) / decMs(c));
  say(`\n## 0. Control arm\n${pairs.length} deals played in both trees: ${same} identical games (steps, turns, winner, score). Decision time m0 / control: mean ${f1(mean(ratios) * 100)}% (SE ${f1((sd(ratios) / Math.sqrt(ratios.length)) * 100)}), pooled ${P(sum(pairs.map(([d]) => decMs(d))), sum(pairs.map(([, c]) => decMs(c))))}.`);
}

// ---------------------------------------------------------------- 1. the whole-game split
{
  const all = sum(deals.map(decMs));
  const kinds = {};
  for (const d of deals) for (const [k, v] of Object.entries(d.kinds)) {
    const x = (kinds[k] ??= { n: 0, ms: 0, la: 0 });
    x.n += v.n;
    x.ms += v.ms;
    x.la += v.laMs;
  }
  const reply = sum(deals.map(d => inclOf(d, 'replySampled', 'corp')));
  const evalAll = sum(deals.map(d => inclOf(d, 'evaluate')));
  say(`\n## 1. Whole-game time split (all decision time ${f0(all / 1000)} s over ${deals.length} games, ${f1(all / deals.length / 1000)} s a game)`);
  say(md(['kind', 'decisions', 's', 'share of all', 'ms a decision', 'in look-ahead'], Object.entries(kinds).sort((a, b) => b[1].ms - a[1].ms).map(([k, v]) => [k, f0(v.n), f0(v.ms / 1000), P(v.ms, all), f1(v.ms / v.n), P(v.la, v.ms)])));
  for (const side of ['corp', 'runner']) {
    const ms = sum(deals.map(d => sideMs(d, side)));
    const la = sum(deals.map(d => inclOf(d, 'planTurn', side)));
    say(`- ${side}: ${P(ms, all)} of all time; look-ahead ${P(la, ms)} of the side's time (${P(la, all)} of all).`);
  }
  say(`- The Corp's Runner reply (replySampled inside the Corp's decisions): ${P(reply, all)} of all time. evaluate (inclusive, outermost, everywhere): ${P(evalAll, all)} of all time.`);
}

// ---------------------------------------------------------------- 1b. look-ahead work per game, followed share
{
  say(`\n## 1b. Look-ahead work per game and the followed share`);
  const rows = [];
  for (const side of ['corp', 'runner']) {
    const per = deals.map(d => sum(d.works.filter(w => w.side === side).map(w => w.work)));
    const each = deals.flatMap(d => d.works.filter(w => w.side === side).map(w => w.work));
    const capped = deals.flatMap(d => d.works.filter(w => w.side === side && w.capped)).length;
    const c = {};
    for (const d of deals) for (const [k, v] of Object.entries(d.laCount[side] ?? {})) add(c, k, v);
    const n = sum(Object.values(c));
    const laMs = deals.map(d => inclOf(d, 'planTurn', side));
    rows.push([side, f0(mean(per)), f0(pct(per, 50)), f0(pct(per, 99)), f0(mean(each)), f0(pct(each, 99)), f0(capped), P(c.followed ?? 0, n), P(c.trivial ?? 0, n), P(c.searched ?? 0, n), f1((1000 * sum(laMs)) / sum(per))]);
  }
  say(md(['side', 'work a game, mean', 'median', 'p99', 'work a searched decision, mean', 'p99', 'capped', 'followed', 'one candidate / no clicks', 'searched', 'us a work unit (look-ahead, incl.)'], rows));
}

// ---------------------------------------------------------------- 2. where the time goes (self time by region)
{
  const all = sum(deals.map(decMs));
  const byName = {};
  const byRegion = {};
  for (const d of deals)
    for (const [kind, v] of Object.entries(d.self))
      for (const [k, ms] of Object.entries(v)) {
        const [region, name] = k.split('|');
        add(byName, `${sideOf(kind)} ${name}`, ms);
        add(byRegion, `${sideOf(kind)} ${region || '(top)'} | ${name}`, ms);
      }
  say(`\n## 2. Self time by function (the time spent in a function's own body, its timed callees left out), share of all decision time`);
  say(md(['side function', 's', 'share'], Object.entries(byName).sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, v]) => [k, f0(v / 1000), P(v, all)])));
  say(`\n### Self time by region (top 40)`);
  say(md(['side region | function', 's', 'share'], Object.entries(byRegion).sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => [k, f0(v / 1000), P(v, all)])));
  // Engine work split: copies, legality trials thrown away, the rest of executeAction
  const incl = {};
  const calls = {};
  for (const d of deals) for (const v of Object.values(d.incl)) for (const [n, x] of Object.entries(v)) {
    add(incl, n, x[0]);
    add(calls, n, x[2]);
  }
  say(`\n### Board copies and engine steps (inclusive, outermost; share of all decision time)`);
  const names = Object.keys(incl).filter(n => n.startsWith('clone:') || ['engineCopy', 'executeAction', 'isLegalAction', 'trialRun', 'builtBoard', 'getLegalActions', 'evaluate', 'serverHold', 'replySampled'].includes(n));
  say(md(['name', 'calls', 's', 'share', 'us a call'], names.sort((a, b) => incl[b] - incl[a]).map(n => [n, f0(calls[n]), f0(incl[n] / 1000), P(incl[n], all), f1((1000 * incl[n]) / calls[n])])));
}

// ---------------------------------------------------------------- 3. probes: a Runner-side Corp reply against the Corp's Runner reply
{
  const pr = { corp: { n: 0, ms: 0, work: 0, steps: 0 }, runner: { n: 0, ms: 0, work: 0, steps: 0, corpMs: 0 } };
  for (const d of deals) for (const [s, p] of Object.entries(d.probes ?? {})) for (const k of Object.keys(p)) add(pr[s], k, p[k]);
  const runnerLa = deals.flatMap(d => d.la.filter(r => r[0] === 'runner'));
  const corpLa = deals.flatMap(d => d.la.filter(r => r[0] === 'corp'));
  const samples = sum(deals.map(d => d.cnt.samples ?? 0));
  const replyMs = sum(deals.map(d => inclOf(d, 'replySampled', 'corp')));
  say(`\n## 3. What a Runner-side Corp reply would cost (probes on the plain tree)`);
  say(md(['probe', 'n', 'ms each', 'work each', 'engine steps each'], [
    ['one rule-Corp turn from a Runner line end', pr.runner.n, f1(pr.runner.ms / pr.runner.n), f0(pr.runner.work / pr.runner.n), f1(pr.runner.steps / pr.runner.n)],
    ['one Runner reply sample from a Corp line end (same probe tree)', pr.corp.n, f1(pr.corp.ms / pr.corp.n), f0(pr.corp.work / pr.corp.n), f1(pr.corp.steps / pr.corp.n)],
  ]));
  const rlMs = mean(runnerLa.map(r => r[1]));
  const ratio = pr.runner.ms / pr.runner.n / (pr.corp.ms / pr.corp.n);
  const inPlay = replyMs / samples;
  const corpTurnInPlay = ratio * inPlay;
  const lines = mean(runnerLa.map(r => r[3]));
  const runnerSearched = runnerLa.length;
  const all = sum(deals.map(decMs));
  const added = runnerSearched * lines * corpTurnInPlay;
  say(`- In play a Corp reply sample costs ${f1(inPlay)} ms (${f0(samples)} samples, ${f0(replyMs / 1000)} s). A rule-Corp turn costs ${f1(ratio)} times a Runner reply sample on the same probe tree, so about ${f1(corpTurnInPlay)} ms in play.`);
  say(`- A searched Runner look-ahead decision takes ${f1(rlMs)} ms today (${runnerSearched} of them, ${f1(lines)} lines each). One Corp reply sample a line adds about ${f1(lines * corpTurnInPlay)} ms each: ${f1((lines * corpTurnInPlay) / rlMs)} times today's Runner look-ahead, and ${P(added, all)} of today's game time (two samples a line: twice that). Corp searched decisions: ${corpLa.length}, ${f1(mean(corpLa.map(r => r[1])))} ms each.`);
}

// ---------------------------------------------------------------- 4. which question decided the click
{
  say(`\n## 4. Which question decided each main-phase click`);
  for (const side of ['corp', 'runner']) {
    const q = {};
    for (const d of deals) for (const [k, v] of Object.entries(d.q)) if (sideOf(k) === side) add(q, k.slice(side.length + 1), v);
    const n = sum(Object.values(q));
    say(`- ${side} (${f0(n)} clicks): ${Object.entries(q).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${P(v, n)}`).join(', ')}`);
  }
  // Tree search stage 0 (counted questions): the Corp's split by games the Corp won and lost
  for (const won of [true, false]) {
    const q = {};
    const games = deals.filter(d => (d.winner === 'corp') === won && d.winner);
    for (const d of games) for (const [k, v] of Object.entries(d.q)) if (sideOf(k) === 'corp') add(q, k.slice(5), v);
    const n = sum(Object.values(q));
    say(`- corp, games the Corp ${won ? 'won' : 'lost'} (${games.length} games, ${f0(n)} clicks): ${Object.entries(q).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${P(v, n)}`).join(', ')}`);
  }
}

// ---------------------------------------------------------------- 5. caches
{
  const c = {};
  for (const d of deals) for (const [k, v] of Object.entries(d.cnt)) add(c, k, v);
  say(`\n## 5. Cache hit rates`);
  const rows = [];
  for (const k of ['legal', 'memo', 'corpView', 'runnerView']) rows.push([k, f0(c[`${k}.hit`] ?? 0), f0(c[`${k}.miss`] ?? 0), P(c[`${k}.hit`] ?? 0, (c[`${k}.hit`] ?? 0) + (c[`${k}.miss`] ?? 0))]);
  say(md(['cache', 'hits', 'misses', 'hit rate'], rows));
  say(`(builtBoard: misses are counted per look-ahead decision in section 6; its hits are not split by decision.)`);
}

// ---------------------------------------------------------------- 6. the meter's fit to ms, per deck
{
  // la rows: [side, ms, replyMs, cands, work, ev, q, w, exec, built, clones, legalMiss, samples, kind]
  const rows = deals.flatMap(d => d.la.map(r => ({ deck: r[0] === 'corp' ? d.corp : d.runner, side: r[0], ms: r[1], work: r[4], x: [r[5], r[6], r[7], r[8], r[11], r[12]] })));
  const fit = (rs, cols) => {
    // least squares through the origin: ms = sum b_i x_i
    const k = cols;
    const A = Array.from({ length: k }, () => new Array(k).fill(0));
    const y = new Array(k).fill(0);
    for (const r of rs) for (let i = 0; i < k; i++) {
      y[i] += r.x[i] * r.ms;
      for (let j = 0; j < k; j++) A[i][j] += r.x[i] * r.x[j];
    }
    for (let i = 0; i < k; i++) A[i][i] += 1e-6;
    // Gauss
    const M = A.map((row, i) => [...row, y[i]]);
    for (let i = 0; i < k; i++) {
      let p = i;
      for (let j = i + 1; j < k; j++) if (Math.abs(M[j][i]) > Math.abs(M[p][i])) p = j;
      [M[i], M[p]] = [M[p], M[i]];
      for (let j = 0; j < k; j++) if (j !== i) {
        const f = M[j][i] / M[i][i];
        for (let c = i; c <= k; c++) M[j][c] -= f * M[i][c];
      }
    }
    const b = M.map((row, i) => row[k] / row[i]);
    const pred = r => sum(r.x.slice(0, k).map((x, i) => x * b[i]));
    return { b, r2: r2(rs, pred) };
  };
  const r2 = (rs, pred) => {
    const m = mean(rs.map(r => r.ms));
    return 1 - sum(rs.map(r => (r.ms - pred(r)) ** 2)) / sum(rs.map(r => (r.ms - m) ** 2));
  };
  say(`\n## 6. The work meter against ms (searched look-ahead decisions)`);
  say(`Meter alone: ms = k x work. Full: ms = a evaluate + b questions + c worths + d engine steps + e legality misses + f reply samples (least squares through 0).`);
  const out = [];
  for (const side of ['corp', 'runner']) {
    const rs = rows.filter(r => r.side === side && r.work !== null);
    const k = sum(rs.map(r => r.ms * r.work)) / sum(rs.map(r => r.work * r.work));
    const full = fit(rs, 6);
    out.push([`${side} (all decks)`, rs.length, f1(1000 * k), f1(r2(rs, r => k * r.work)), f1(full.r2), full.b.map(x => f1(1000 * x)).join(' / ')]);
    const decks = [...new Set(rs.map(r => r.deck))];
    const perDeck = decks.map(deck => {
      const ds = rs.filter(r => r.deck === deck);
      const kd = sum(ds.map(r => r.ms * r.work)) / sum(ds.map(r => r.work * r.work));
      return { deck, n: ds.length, kd, r2: r2(ds, r => k * r.work), ms: sum(ds.map(r => r.ms)) };
    });
    perDeck.sort((a, b) => b.kd - a.kd);
    for (const p of perDeck) out.push([`  ${p.deck}`, p.n, f1(1000 * p.kd), f1(r2(rows.filter(r => r.side === side && r.deck === p.deck), r => k * r.work)), '', `ms per unit ${P(p.kd, k).replace('%', '% of the side mean')}`]);
  }
  say(md(['side / deck', 'decisions', 'us per work unit', 'R2 (meter, side k)', 'R2 (full)', 'full fit, us per: eval / question / worth / step / legal miss / sample'], out));
}

// ---------------------------------------------------------------- 6b. per deck game time
{
  say(`\n## 6b. Per deck: mean decision seconds a game of the deck's own side, and look-ahead share`);
  const by = {};
  for (const d of deals)
    for (const side of ['corp', 'runner']) {
      const deck = side === 'corp' ? d.corp : d.runner;
      const x = (by[`${side} ${deck}`] ??= { n: 0, ms: 0, la: 0, game: 0, max: 0 });
      x.n++;
      x.ms += sideMs(d, side);
      x.la += inclOf(d, 'planTurn', side);
      x.game += decMs(d);
      x.max = Math.max(x.max, decMs(d));
    }
  say(md(['side deck', 'games', 'own s a game', 'look-ahead share', 'whole game s (mean)', 'slowest game s'], Object.entries(by).sort((a, b) => b[1].game / b[1].n - a[1].game / a[1].n).map(([k, v]) => [k, v.n, f1(v.ms / v.n / 1000), P(v.la, v.ms), f1(v.game / v.n / 1000), f1(v.max / 1000)])));
}

// ---------------------------------------------------------------- 7. the slowest decisions
{
  const slow = deals.flatMap(d => d.slow.map(s => ({ ...s, seed: d.seed, corp: d.corp, runner: d.runner })));
  slow.sort((a, b) => b.ms - a.ms);
  say(`\n## 7. The 20 slowest decisions (inclusive ms of the named parts)`);
  say(md(['ms', 'kind', 'question', 'deal', 'turn', 'largest parts'], slow.slice(0, 20).map(s => [f0(s.ms), s.kind, s.q, `${s.seed} ${s.corp} v ${s.runner}`, s.turn, s.top.slice(0, 6).map(([n, v]) => `${n} ${f0(v)}`).join(', ')])));
  const over = {};
  for (const d of deals) for (const [k, v] of Object.entries(d.kinds)) add(over, k, v.max > 5000 ? 1 : 0);
  say(`Decisions over 5 s are listed per deal only as the 8 slowest; games with a decision over 5 s, by kind: ${JSON.stringify(over)}`);
}

// ---------------------------------------------------------------- 9. spread of values across lines
{
  say(`\n## 9. Spread of values across a decision's lines (leaf scale)`);
  for (const side of ['corp', 'runner']) {
    const sds = deals.flatMap(d => (d.cands ?? []).map(v => v.filter(x => x !== null && Number.isFinite(x)))).filter(v => v.length > 1);
    void side;
    const s = sds.map(sd);
    say(`- candidate values across lines (both sides pooled; the hook does not mark the side): ${s.length} decisions, SD median ${f1(pct(s, 50))}, mean ${f1(mean(s))}, p90 ${f1(pct(s, 90))}`);
    break;
  }
  const within = [];
  const across = [];
  for (const d of deals)
    for (const dec of d.samples ?? []) {
      for (const l of dec) if (l.length > 1) within.push(sd(l));
      const means = dec.filter(l => l.length).map(l => mean(l));
      if (means.length > 1) across.push(sd(means));
    }
  say(`- Corp reply samples: SD within a line ${f1(pct(within, 50))} (median, ${within.length} lines), SD of line means across a decision ${f1(pct(across, 50))} (median, ${across.length} decisions).`);
}

if (errors.length) say(`\n## Errors\n${errors.slice(0, 5).map(e => `- ${e.arm} ${e.seed}: ${String(e.error).split('\n')[0]}`).join('\n')}`);
console.log(lines.join('\n'));
const j = process.argv.indexOf('--json');
if (j > 0) writeFileSync(process.argv[j + 1], JSON.stringify({ deals: deals.length }));
