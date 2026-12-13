// R-308 step 0: calibration of the priced HQ / R&D agenda counts against the truth, from trace.ts lines.
import { readFileSync } from 'node:fs';
const files = process.argv.slice(2).filter(a => !a.startsWith('--'));
const groupBy = (process.argv.find(a => a.startsWith('--by=')) ?? '--by=ai').slice(5);
const rows = files.flatMap(f => readFileSync(f, 'utf8').split('\n').filter(l => l.startsWith('B ')).map(l => JSON.parse(l.slice(2))));
const bucket = r => groupBy === 'turn' ? (r.turn <= 4 ? 'T1-4' : r.turn <= 8 ? 'T5-8' : r.turn <= 12 ? 'T9-12' : 'T13+') : groupBy === 'hq2' ? (r.hqTrueAg >= 2 ? 'hq2+' : 'hq<2') : groupBy === 'size' ? `hq${Math.min(r.hq, 6)}` : `${r.src}:${r.ai ?? 'ai'}`;
const g = {};
for (const r of rows) {
  if (r.hqUnseen === 0) continue;
  const k = bucket(r);
  const x = (g[k] ??= { n: 0, truth: 0, today: 0, count: 0, aeT: 0, aeC: 0, rdN: 0, rdTruth: 0, rdToday: 0, rdCount: 0, hqCards: 0 });
  const truth = r.hqTrueAg - Math.min(r.sureAg, r.hqTrueAg);
  const today = r.hqUnseen * r.pooled;
  x.n++; x.truth += truth; x.today += today; x.count += r.eHq; x.aeT += Math.abs(today - truth); x.aeC += Math.abs(r.eHq - truth); x.hqCards += r.hqUnseen;
  if (r.rd > 0) { x.rdN++; x.rdTruth += r.rdTrue; x.rdToday += r.rdToday; x.rdCount += r.rdCount; }
}
console.log('group            boards  unseenHQ/board  trueAg  todayAg  countAg   MAE today  MAE count | R&D density true today count');
for (const [k, x] of Object.entries(g).sort()) {
  const f = v => (v / x.n).toFixed(2);
  console.log(`${k.padEnd(16)} ${String(x.n).padStart(6)}  ${f(x.hqCards).padStart(14)}  ${f(x.truth).padStart(6)}  ${f(x.today).padStart(7)}  ${f(x.count).padStart(7)}   ${f(x.aeT).padStart(9)}  ${f(x.aeC).padStart(9)} | ${(x.rdTruth / x.rdN).toFixed(3)} ${(x.rdToday / x.rdN).toFixed(3)} ${(x.rdCount / x.rdN).toFixed(3)}`);
}
