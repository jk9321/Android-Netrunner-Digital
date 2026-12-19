import { readFileSync, readdirSync, existsSync } from 'node:fs';
const games = JSON.parse(readFileSync('/tmp/win1216/fixtures.json', 'utf8')).filter(g => g.winner);
for (const d of ['sp', 'std']) if (existsSync('/tmp/win1216/' + d)) for (const f of readdirSync('/tmp/win1216/' + d)) games.push(JSON.parse(readFileSync(`/tmp/win1216/${d}/${f}`, 'utf8')));
const by = {};
for (const g of games) {
  if (!g.econ) continue;
  const S = (by[g.source] ??= { n: 0, gain: 0, run: 0, other: 0, runs: 0, cc: 0, g: 0 });
  S.g++;
  for (const [t, e] of Object.entries(g.econ)) if (t >= 4 && t <= 14) { S.n++; S.gain += e.gain; S.run += e.run; S.other += e.other; S.runs += e.runs; S.cc += e.creditClicks; }
}
for (const [k, S] of Object.entries(by)) console.log(`${k} (${S.g} games, ${S.n} Runner turns T4-14): gained ${(S.gain / S.n).toFixed(1)}, spent in runs ${(S.run / S.n).toFixed(1)}, spent elsewhere ${(S.other / S.n).toFixed(1)}, runs ${(S.runs / S.n).toFixed(2)}, credit clicks ${(S.cc / S.n).toFixed(2)}`);
// Runner credits at Corp turn start by turn, per source
const lvl = {};
for (const g of games) for (const r of g.recs ?? []) { const t = r.snap.turn; if (t > 14) continue; const L = ((lvl[g.source] ??= {})[t] ??= []); L.push(r.snap.runner.credits); }
for (const [k, L] of Object.entries(lvl)) console.log(k.padEnd(26), Object.entries(L).map(([t, xs]) => `T${t}:${(xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1)}`).join(' '));
const early = {};
for (const g of games) { if (!g.econ) continue; const S = (early[g.source] ??= { n: 0, gain: 0, run: 0, other: 0 }); for (const [t, e] of Object.entries(g.econ)) if (t <= 3) { S.n++; S.gain += e.gain; S.run += e.run; S.other += e.other; } }
for (const [k, S] of Object.entries(early)) console.log(`${k} T1-3: gained ${(S.gain / S.n).toFixed(1)}, runs ${(S.run / S.n).toFixed(1)}, else ${(S.other / S.n).toFixed(1)}`);
