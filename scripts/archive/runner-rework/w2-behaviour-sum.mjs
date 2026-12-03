// R-C1 W2 bar 9: sums w2-behaviour.ts's lines per pool and tree, base beside branch, with the rates bar-w2.md reads.
//   node scripts/archive/runner-rework/w2-behaviour-sum.mjs <dir of shard .txt files>
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const sums = {};
const errors = [];
let done = 0;
for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
  for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue;
    const x = JSON.parse(line);
    if (x.kind === 'error') errors.push(x);
    if (x.kind === 'done') done++;
    if (x.kind !== 'deal') continue;
    const s = ((sums[x.pool] ??= {})[x.tree] ??= { games: 0 });
    s.games++;
    for (const [k, v] of Object.entries(x.n)) s[k] = (s[k] ?? 0) + v;
  }
}
const get = (s, k) => s[k] ?? 0;
const pre = (s, p) => Object.keys(s).filter(k => k.startsWith(p)).reduce((n, k) => n + s[k], 0);
const pct = (a, b) => (b ? `${((100 * a) / b).toFixed(1)}%` : '-');
const rows = s => {
  const runs = pre(s, 'runs:');
  const r = {
    games: s.games,
    'Corp wins': pct(get(s, 'winner:corp'), s.games),
    'runs a turn': (runs / Math.max(1, get(s, 'turns'))).toFixed(2),
  };
  for (const c of ['hq', 'rd', 'archives', 'remote']) r[`runs ${c}`] = `${get(s, `runs:${c}`)} (${pct(get(s, `runs:${c}`), runs)})`;
  for (const e of ['success', 'jackOut', 'prompt', 'ice', 'corp', 'flatline', 'other']) r[`ended ${e}`] = `${get(s, `end:${e}`)} (${pct(get(s, `end:${e}`), runs)})`;
  for (const f of ['ice', 'access', 'otherRun', 'noRun']) r[`flatline own turn, ${f}`] = get(s, `flat:${f}`);
  r['R-147: run worth <= 0 ranked first'] = `${get(s, 'firstRunNoGain')} of ${get(s, 'rankings')} rankings (${pct(get(s, 'firstRunNoGain'), get(s, 'rankings'))})`;
  r['bioroid runs / clicks / got in'] = `${get(s, 'bioroid:runs')} / ${get(s, 'bioroid:clicks')} / ${get(s, 'bioroid:in')} (${pct(get(s, 'bioroid:in'), get(s, 'bioroid:runs'))})`;
  r['returns / got in'] = `${get(s, 'returns:n')} / ${get(s, 'returns:in')} (${pct(get(s, 'returns:in'), get(s, 'returns:n'))})`;
  r['returns after a fail / got in'] = `${get(s, 'returns:afterFail')} / ${get(s, 'returns:afterFailIn')} (${pct(get(s, 'returns:afterFailIn'), get(s, 'returns:afterFail'))})`;
  r['run events played a game (V7)'] = `${get(s, 'v7:events')} (${(get(s, 'v7:events') / Math.max(1, s.games)).toFixed(3)})`;
  for (const k of Object.keys(s).filter(k => k.startsWith('v7:card:')).sort()) r[`  run event ${k.slice(8)}`] = s[k];
  r['Clean Getaway decks / held / plays'] = `${get(s, 'cg:decks')} / ${get(s, 'cg:held')} / ${get(s, 'cg:plays')} (${(get(s, 'cg:plays') / Math.max(1, get(s, 'cg:held'))).toFixed(2)} a game held)`;
  for (const c of ['hq', 'rd', 'archives', 'remote']) r[`steals / trashes ${c}`] = `${get(s, `steals:${c}`)} / ${get(s, `trashes:${c}`)}`;
  for (const c of ['hq', 'rd', 'archives', 'remote']) r[`nothing ${c} (in / out)`] = `${get(s, `nothing:${c}:in`)} / ${get(s, `nothing:${c}:out`)} (${pct(get(s, `nothing:${c}:in`) + get(s, `nothing:${c}:out`), get(s, `runs:${c}`))} of its runs)`;
  return r;
};
console.log(`shards done ${done}, errors ${errors.length}`);
for (const e of errors.slice(0, 5)) console.log(`  error ${e.pool} ${e.seed} ${e.tree}: ${e.error.split('\n')[0]}`);
for (const [pool, trees] of Object.entries(sums)) {
  console.log(`\n${pool}`);
  const b = rows(trees.base ?? { games: 0 });
  const w = rows(trees.branch ?? { games: 0 });
  for (const k of [...new Set([...Object.keys(b), ...Object.keys(w)])]) console.log(`  ${k.padEnd(34)} ${String(b[k]).padEnd(28)} ${w[k]}`);
}
