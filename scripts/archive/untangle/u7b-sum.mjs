// Untangle U7b step 0: sums u7b-step0.ts output. node scripts/archive/untangle/u7b-sum.mjs <dir or files...> [--pins out.jsonl]
// Per pool: the in-play approach-ice windows, the picks today (old) against the walk's (w2, the bar's; w1, the Runner's
// view only), the gains' signs; the judge (the engine-played rest of the run, rez against pass, evaluate Corp view) on the
// disagreeing windows (which reading it backs, binomial SE) and on all windows; the walk's predicted access against the
// judge's; F155 (paid-bypass windows: the judge's cost of the bypass); the reply's windows and changes; time; pins.
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const pinsAt = args.indexOf('--pins');
const pinsOut = pinsAt >= 0 ? args.splice(pinsAt, 2)[1] : null;
const files = [];
const walk = p => (statSync(p).isDirectory() ? readdirSync(p).forEach(f => walk(join(p, f))) : /\.(txt|jsonl)$/.test(p) && files.push(p));
args.forEach(walk);
const W = [];
const S = [];
const E = [];
for (const f of files)
  for (const l of readFileSync(f, 'utf8').split('\n')) {
    if (!l.startsWith('{')) continue;
    let r;
    try {
      r = JSON.parse(l);
    } catch {
      continue;
    }
    if (r.k === 'w') W.push(r);
    else if (r.k === 'src') S.push(r);
    else if (r.k === 'err') E.push(r);
  }
const POOLS = ['batch', 'nrdb', 'human'];
const pool = r => r.src.split(':')[0];
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(2)}%` : '-');
const f2 = x => (Number.isFinite(x) ? x.toFixed(2) : String(x));
const sign = g => (typeof g === 'number' ? g > 0 : g === 'inf');
const log = (...a) => console.log(...a);

log(`U7b step 0 sum: ${files.length} files, ${S.length} sources (${POOLS.map(p => `${p} ${S.filter(s => pool(s) === p).length}`).join(', ')}), ${E.length} errors`);
for (const e of E.slice(0, 10)) log('  err', e.src, e.T ?? '', String(e.e).split('\n')[0].slice(0, 160));

const play = W.filter(w => w.scope === 'play');
const judged = w => w.judge && ['access', 'stopped', 'jacked'].includes(w.judge.rez.did) && ['access', 'stopped', 'jacked'].includes(w.judge.pass.did) && Number.isFinite(w.judge.rez.value) && Number.isFinite(w.judge.pass.value);
const jd = w => w.judge.rez.value - w.judge.pass.value;

// ------------------------------------------------------------------------------------------------ in play: disagreements
log('\n## In play: approach-ice windows and disagreements (pick = the decideRez answer; gain = modelRezGain\'s sign)');
log('| pool | windows | with unrezzed ice further in | judged | pick w2!=old (pass->rez / rez->pass) | % | pick w1!=old | % | gain sign w2!=old | walk fallback w2 |');
log('|---|---|---|---|---|---|---|---|---|---|');
const all = [...POOLS, 'all'];
for (const p of all) {
  const ws = play.filter(w => p === 'all' || pool(w) === p);
  const d2 = ws.filter(w => w.pick.w2 !== w.pick.old);
  const d1 = ws.filter(w => w.pick.w1 !== w.pick.old);
  const g2 = ws.filter(w => sign(w.gain.w2) !== sign(w.gain.old));
  const fb = ws.filter(w => !w.w2 || !Number.isFinite(Number(w.w2.rez.value)) || !Number.isFinite(Number(w.w2.pass.value)));
  log(`| ${p} | ${ws.length} | ${ws.filter(w => w.ice.inner > 0).length} | ${ws.filter(judged).length} | ${d2.length} (${d2.filter(w => w.pick.w2).length} / ${d2.filter(w => !w.pick.w2).length}) | ${pct(d2.length, ws.length)} | ${d1.length} | ${pct(d1.length, ws.length)} | ${g2.length} | ${fb.length} |`);
}

// ------------------------------------------------------------------------------------------------ fidelity
const fid = (ws, f, by) => {
  // by 'pick': the decision; 'gain': the reading's sign. The judge backs rez when rez's end board is worth more (Corp view)
  const val = (w, r) => (by === 'pick' ? w.pick[r] : sign(w.gain[r]));
  const dis = ws.filter(judged).filter(w => val(w, f) !== val(w, 'old') && jd(w) !== 0);
  const k = dis.filter(w => val(w, f) === jd(w) > 0).length;
  const n = dis.length;
  const ph = n ? k / n : NaN;
  const z = n ? (2 * k - n) / Math.sqrt(n) : NaN;
  return { n, k, ph, se: n ? Math.sqrt((ph * (1 - ph)) / n) : NaN, z };
};
log('\n## Fidelity on the disagreeing in-play windows (the judge backs the side whose end board is worth more; ties out)');
log('Walk right k of n; z = (walk right - today right) / sqrt(n), the binomial test of 50/50 (bar (b): z >= 2).');
log('| pool | form | by | n | walk right | today right | walk share ± SE | z |');
log('|---|---|---|---|---|---|---|---|');
for (const p of all)
  for (const f of ['w2', 'w1'])
    for (const by of ['pick', 'gain']) {
      const ws = play.filter(w => p === 'all' || pool(w) === p);
      const r = fid(ws, f, by);
      log(`| ${p} | ${f} | ${by} | ${r.n} | ${r.k} | ${r.n - r.k} | ${f2(r.ph)} ± ${f2(r.se)} | ${f2(r.z)} |`);
    }

log('\n## Fidelity on all judged in-play windows (each reading\'s decision against the judge)');
log('| pool | judged | judge backs rez | old pick right | w2 pick right | w1 pick right | old gain right | w2 gain right | w1 gain right |');
log('|---|---|---|---|---|---|---|---|---|');
for (const p of all) {
  const ws = play.filter(w => (p === 'all' || pool(w) === p) && judged(w) && jd(w) !== 0);
  const right = (f, by) => ws.filter(w => (by === 'pick' ? w.pick[f] : sign(w.gain[f])) === jd(w) > 0).length;
  log(`| ${p} | ${ws.length} | ${ws.filter(w => jd(w) > 0).length} | ${right('old', 'pick')} | ${right('w2', 'pick')} | ${right('w1', 'pick')} | ${right('old', 'gain')} | ${right('w2', 'gain')} | ${right('w1', 'gain')} |`);
}

// Gain error: each reading's gain against the judge's difference (the same evaluate scale)
log('\n## Gain error against the judge (mean |reading gain - judge difference|, in-play judged windows with a finite gain each way)');
log('| pool | n | old | w2 | w1 |');
log('|---|---|---|---|---|');
for (const p of all) {
  const ws = play.filter(w => (p === 'all' || pool(w) === p) && judged(w) && ['old', 'w2', 'w1'].every(f => typeof w.gain[f] === 'number'));
  const e = f => ws.reduce((n, w) => n + Math.abs(w.gain[f] - jd(w)), 0) / Math.max(1, ws.length);
  log(`| ${p} | ${ws.length} | ${f2(e('old'))} | ${f2(e('w2'))} | ${f2(e('w1'))} |`);
}

// ------------------------------------------------------------------------------------------------ outcomes
log('\n## The walk\'s predicted run end against the judge\'s (in play, judged; w2). Access = breach (or straight in)');
log('| branch | pool | n | walk access & judge access | walk access, judge not | walk not, judge access | neither |');
log('|---|---|---|---|---|---|---|');
for (const br of ['rez', 'pass'])
  for (const p of all) {
    const ws = play.filter(w => (p === 'all' || pool(w) === p) && judged(w) && w.w2 && ['breach', 'past', 'out', 'jack'].includes(w.w2[br].end));
    const wa = w => ['breach', 'past'].includes(w.w2[br].end);
    const ja = w => w.judge[br].did === 'access';
    log(`| ${br} | ${p} | ${ws.length} | ${ws.filter(w => wa(w) && ja(w)).length} | ${ws.filter(w => wa(w) && !ja(w)).length} | ${ws.filter(w => !wa(w) && ja(w)).length} | ${ws.filter(w => !wa(w) && !ja(w)).length} |`);
  }
log('\nRunner credits spent, walk (w2) against judge, rez branch, both reaching access (mean walk / mean judge / mean |diff|):');
for (const p of all) {
  const ws = play.filter(w => (p === 'all' || pool(w) === p) && judged(w) && w.w2 && ['breach', 'past'].includes(w.w2.rez.end) && w.judge.rez.did === 'access');
  const m = g => ws.reduce((n, w) => n + g(w), 0) / Math.max(1, ws.length);
  log(`  ${p}: n ${ws.length}, ${f2(m(w => w.w2.rez.spent))} / ${f2(m(w => w.judge.rez.credits))} / ${f2(m(w => Math.abs(w.w2.rez.spent - w.judge.rez.credits)))}`);
}

// ------------------------------------------------------------------------------------------------ F155
log('\n## F155: paid-bypass windows in play (the walk\'s line, w2, bypasses this ice for a price), the judge\'s cost of the bypass');
for (const p of all) {
  const ws = play.filter(w => (p === 'all' || pool(w) === p) && w.w2?.bypass === 'paid');
  const by = ws.filter(w => w.judge?.rez?.bypass);
  const cc = by.filter(w => w.judge.rez.bypass.credits >= 1 || w.judge.rez.bypass.clicks >= 1);
  const m = g => by.reduce((n, w) => n + g(w), 0) / Math.max(1, by.length);
  log(`  ${p}: paid ${ws.length} (free ${play.filter(w => (p === 'all' || pool(w) === p) && w.w2?.bypass === 'free').length}); judge bypassed ${by.length}; >= 1 credit or click ${cc.length}; mean credits ${f2(m(w => w.judge.rez.bypass.credits))}, clicks ${f2(m(w => w.judge.rez.bypass.clicks))}, counters ${f2(m(w => w.judge.rez.bypass.counters))}, rig cards ${f2(m(w => w.judge.rez.bypass.cards))}`);
}
const byCard = {};
for (const w of play.filter(w => w.w2?.bypass === 'paid')) {
  const k = `${w.w2.by} @ ${w.ice.title}`;
  const b = w.judge?.rez?.bypass;
  const e = (byCard[k] ??= { n: 0, bypassed: 0, cr: 0, clk: 0, cnt: 0, cards: 0, pick: 0 });
  e.n++;
  if (w.pick.w2 !== w.pick.old) e.pick++;
  if (b) {
    e.bypassed++;
    e.cr += b.credits;
    e.clk += b.clicks;
    e.cnt += b.counters;
    e.cards += b.cards;
  }
}
log('  by bypass and ice (n, judge bypassed, sum credits / clicks / counters / rig cards, picks changed):');
for (const [k, e] of Object.entries(byCard).sort((a, b) => b[1].n - a[1].n)) log(`    ${k}: ${e.n}, ${e.bypassed}, ${e.cr} / ${e.clk} / ${e.cnt} / ${e.cards}, ${e.pick}`);

// ------------------------------------------------------------------------------------------------ reply
log('\n## In the reply (the Corp\'s main-phase look-ahead, the reply\'s Corp): approach-ice windows and changes');
log('| pool | main asks | windows | with ice further in | pick w2!=old (pass->rez / rez->pass) | % | pick w1!=old | % | gain sign w2!=old | fallback w2 |');
log('|---|---|---|---|---|---|---|---|---|---|');
for (const p of all) {
  const ss = S.filter(s => p === 'all' || pool(s) === p);
  const g = k => ss.reduce((n, s) => n + (s.stats?.[k] ?? 0), 0);
  const win = g('reply:windows');
  const p2 = g('reply:pick:w2:passToRez') + g('reply:pick:w2:rezToPass');
  const p1 = g('reply:pick:w1:passToRez') + g('reply:pick:w1:rezToPass');
  log(`| ${p} | ${g('mainAsks')} | ${win} | ${win - g('reply:inner0')} | ${p2} (${g('reply:pick:w2:passToRez')} / ${g('reply:pick:w2:rezToPass')}) | ${pct(p2, win)} | ${p1} | ${pct(p1, win)} | ${g('reply:gainSign:w2')} | ${g('reply:fallback:w2') + g('reply:noReading:w2')} |`);
}

// ------------------------------------------------------------------------------------------------ time
log('\n## Time per window (ms): today\'s modelRezParts against the walk\'s reading (both branches, the boards played)');
for (const p of all) {
  const ws = play.filter(w => p === 'all' || pool(w) === p);
  const m = f => ws.reduce((n, w) => n + w.ms[f], 0) / Math.max(1, ws.length);
  const ss = S.filter(s => p === 'all' || pool(s) === p);
  const g = k => ss.reduce((n, s) => n + (s.stats?.[k] ?? 0), 0);
  const win = Math.max(1, g('reply:windows'));
  log(`  ${p}: play old ${f2(m('old'))}, w2 ${f2(m('w2'))}, w1 ${f2(m('w1'))} (n ${ws.length}); reply old ${f2(g('reply:ms:old') / win)}, w2 ${f2(g('reply:ms:w2') / win)}, w1 ${f2(g('reply:ms:w1') / win)} (n ${g('reply:windows')}); reply total s: old ${f2(g('reply:ms:old') / 1000)}, w2 ${f2(g('reply:ms:w2') / 1000)}`);
}
log(`  source time: ${f2(S.reduce((n, s) => n + s.ms, 0) / 60000)} min over ${S.length} sources`);

// ------------------------------------------------------------------------------------------------ disagreements by ice, pins
log('\n## In-play disagreements (w2 pick != old), by ice: n, walk right, today right, judge unjudged');
const byIce = {};
for (const w of play.filter(w => w.pick.w2 !== w.pick.old)) {
  const e = (byIce[w.ice.title] ??= { n: 0, walk: 0, old: 0, un: 0 });
  e.n++;
  if (!judged(w) || jd(w) === 0) e.un++;
  else if (w.pick.w2 === jd(w) > 0) e.walk++;
  else e.old++;
}
for (const [k, e] of Object.entries(byIce).sort((a, b) => b[1].n - a[1].n)) log(`  ${k}: ${e.n}, ${e.walk}, ${e.old}, ${e.un}`);

const pins = play
  .filter(w => w.pick.w2 !== w.pick.old && judged(w) && Math.abs(jd(w)) >= 3)
  .map(w => ({ src: w.src, T: w.T, server: w.server, ice: w.ice.title, pos: w.ice.pos, inner: w.ice.inner, judge: f2(jd(w)), backs: (w.pick.w2 === jd(w) > 0) ? 'walk' : 'today', old: { pick: w.pick.old, gain: w.gain.old, counted: w.counted.old }, w2: { pick: w.pick.w2, gain: w.gain.w2, counted: w.counted.w2, rez: w.w2?.rez.end, pass: w.w2?.pass.end, bypass: w.w2?.bypass }, judgeRez: w.judge.rez.did, judgePass: w.judge.pass.did }))
  .sort((a, b) => Math.abs(b.judge) - Math.abs(a.judge));
log(`\n## Pin candidates: disagreeing in-play windows where the judge clearly backs one side (|difference| >= 3), ${pins.length}`);
for (const p of pins.slice(0, 20)) log('  ', JSON.stringify(p));
if (pinsOut) writeFileSync(pinsOut, pins.map(p => JSON.stringify(p)).join('\n') + '\n');
