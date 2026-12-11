// Sums scripts/levelup-sweep/counts.ts output: node scripts/levelup-sweep/sum.mjs <jsonl...>
// Groups: muse (Runner decks with Muse), other, all. Shares are of all decision time (hashing removed), and of the reply.
import { readFileSync } from 'node:fs';

const MUSE = new Set(['std-the-emerald-tablet', 'std-khusyum', 'std-umbrella-supremacy']);
const rows = process.argv.slice(2).flatMap(f => readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)));
const sw = rows.filter(r => r.kind === 'deal' && r.arm === 'sw');
const plain = rows.filter(r => r.kind === 'deal' && r.arm === 'plain');
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(2) + '%' : '-');
const fmt = n => Math.round(n).toLocaleString('en-US');

console.log(`deals: ${sw.length} measured; control games ${plain.length}, identical ${plain.filter(p => p.same).length}`);
for (const r of sw) {
  const dec = Object.values(r.dec).reduce((n, v) => n + v.ms, 0);
  console.log(`  ${r.seed} ${r.corp} v ${r.runner}: T${r.T} ${r.winner} ${r.score.join('-')}, decisions ${fmt(dec / 1000)} s, reply ${pct(r.replyMs, dec)}, samples ${r.samples}, rankings ${r.ranks}${r.error ? ' ERROR ' + r.error : ''}`);
}

for (const [group, list] of [['all', sw], ['other', sw.filter(r => !MUSE.has(r.runner))], ['muse', sw.filter(r => MUSE.has(r.runner))]]) {
  if (!list.length) continue;
  const dec = list.reduce((n, r) => n + Object.values(r.dec).reduce((m, v) => m + v.ms, 0), 0);
  const reply = list.reduce((n, r) => n + r.replyMs, 0);
  console.log(`\n## ${group}: ${list.length} deals, decision ${fmt(dec / 1000)} s, reply ${pct(reply, dec)}`);
  const F = {};
  for (const r of list)
    for (const [n, v] of Object.entries(r.F)) {
      const f = (F[n] ??= { calls: 0, ms: 0, proj: {} });
      f.calls += v.calls;
      f.ms += v.ms;
      for (const [p, x] of Object.entries(v.proj)) {
        const q = (f.proj[p] ??= {});
        for (const [k, y] of Object.entries(x)) q[k] = (q[k] ?? 0) + y;
      }
    }
  console.log('| function | calls in reply | ms (share of all) | projection | repeats (% of calls) | repeat time (share of all) | unsafe repeats | unsafe time | repeats inside one ranking |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const [n, f] of Object.entries(F).sort((a, b) => b[1].ms - a[1].ms))
    for (const [p, x] of Object.entries(f.proj))
      console.log(`| ${n} | ${fmt(f.calls)} | ${fmt(f.ms)} (${pct(f.ms, dec)}) | ${p} | ${fmt(x.rep)} (${pct(x.rep, f.calls)}) | ${pct(x.repMs, dec)} | ${fmt(x.unsafe)} | ${pct(x.unsafeMs, dec)} | ${fmt(x.repSameRank)} (${pct(x.repSameRankMs, dec)}) |`);
  const P = {};
  for (const r of list)
    for (const [k, v] of Object.entries(r.prompts)) {
      const [side, kind, card, where] = k.split('|');
      const key = `${side}|${kind}|${card}|${where}`;
      const p = (P[key] ??= { n: 0, ms: 0 });
      p.n += v.n;
      p.ms += v.ms;
    }
  console.log(`\nPrompt answers in the reply (top 15 by time):\n| side | kind | card | where | n | ms each | share of all |\n|---|---|---|---|---|---|---|`);
  for (const [k, v] of Object.entries(P).sort((a, b) => b[1].ms - a[1].ms).slice(0, 15)) console.log(`| ${k.split('|').join(' | ')} | ${fmt(v.n)} | ${(v.ms / v.n).toFixed(1)} | ${pct(v.ms, dec)} |`);
  const diffs = list.filter(r => r.diffs).reduce((o, r) => (Object.entries(r.diffs).forEach(([k, v]) => (o[k] = (o[k] ?? 0) + v)), o), {});
  if (Object.keys(diffs).length) console.log('\nDIFF fields:', JSON.stringify(diffs));
}
