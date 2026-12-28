// PACE's rows (src/ai/effectValues.ts) from the odds-recount shards: the value in the code, the pool's count, each Runner list's.
//   node scripts/odds-recount/pace.mjs <dir or file> ...
import { read } from './read.mjs';
const { files, pace, all, byRunner } = read(process.argv.slice(2));
const cell = (c, t, k) => c[t]?.[k] ?? { n: 0, hit: 0 };
const rate = (c, t, k) => { const x = cell(c, t, k); return x.n ? x.hit / x.n : NaN; };
const runs = c => cell(c, 'runs', 'runs per turn').hit;
const share = id => c => cell(c, 'runs', `share ${id}`).n / runs(c);
const rows = [
  ['runs', 'runs a turn', c => runs(c) / c.runnerTurns],
  ['hqShare', 'share HQ', share('hq')], ['rdShare', 'share R&D', share('rd')], ['archivesShare', 'share Archives', share('archives')], ['remoteShare', 'share remote', share('remote')],
  ['success', 'success', c => ['hq', 'rd', 'archives', 'remote'].reduce((n, k) => n + cell(c, 'runs', `success ${k}`).hit, 0) / runs(c)],
  ...['hq', 'rd', 'archives', 'remote'].map(k => ['', `success ${k}`, c => rate(c, 'runs', `success ${k}`)]),
  ['facedownBreach', 'facedownBreach', c => rate(c, 'facedownBreach', 'facedown turns')],
  ...['cards 1', 'cards 2', 'cards 3', 'cards 4', 'cards 5-6', 'cards 7+', 'an agenda among them', 'no agenda among them', 'open', 'iced', 'no facedown card'].map(k => ['', `  ${k}`, c => rate(c, 'facedownBreach', k)]),
  ...['stealOrTrash', 'paidTrashes', 'programInstalls'].map(k => [k, k, c => rate(c, 'perTurn', k)]),
  ['agendaEvents', 'agendaEvents', c => rate(c, 'events', 'agendaEvents')], ['rezzes', 'rezzes', c => rate(c, 'events', 'rezzes')],
  ['', 'draws, a turn it draws', c => { const x = cell(c, 'perTurn', 'drawTurns (clicks on a draw turn)'); return x.hit / x.n; }],
];
const num = x => (Number.isFinite(x) ? x.toFixed(3) : '-').padStart(7);
const ids = Object.keys(byRunner).sort();
console.log(`shards ${files}, games ${all.games}, Runner turns ${all.runnerTurns}, crashed ${all.crashed}`);
console.log(`${''.padEnd(24)}${'code'.padStart(7)}${'pool'.padStart(7)}${ids.map((_, i) => `[${i + 1}]`.padStart(7)).join('')}`);
for (const [key, label, f] of rows) console.log(`${label.padEnd(24)}${key ? num(pace[key]) : ''.padStart(7)}${num(f(all))}${ids.map(id => num(f(byRunner[id]))).join('')}`);
console.log(ids.map((id, i) => `[${i + 1}] ${id} (${byRunner[id].games} games, ${byRunner[id].runnerTurns} turns)`).join('\n'));
